/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

/** A call to Plane's or our API as the signed-in person: the status and the answer. */
async function call(page: Page, method: string, path: string, body?: object) {
  return page.evaluate(
    async ({ how, where, what }) => {
      const init: RequestInit = { method: how, credentials: "include" };
      if (what) {
        init.headers = { "Content-Type": "application/json" };
        init.body = JSON.stringify(what);
      }
      const answer = await fetch(where, init);
      const text = await answer.text();
      return { status: answer.status, body: (text ? JSON.parse(text) : {}) as unknown };
    },
    { how: method, where: path, what: body }
  );
}

type Field = { key: string; value: string | null };

/** The cell of a day of this month, between the 10th and the 20th: those numbers are on the page once. */
const day = (page: Page, number: number) =>
  page
    .locator("div")
    .filter({ has: page.getByText(String(number), { exact: true }) })
    .filter({ has: page.getByText("Add work item") })
    .last();

const toast = (page: Page, text: string | RegExp) =>
  page.getByRole("region", { name: "Notifications" }).getByText(text).first();

/** Shows the calendar by another date. */
const show = async (page: Page, now: string, next: string) => {
  await page.getByRole("button", { name: `Date shown: ${now}` }).click();
  await page.getByRole("menuitemradio", { name: next }).click();
  await expect(page.getByRole("button", { name: `Date shown: ${next}` })).toBeVisible();
};

/** Types a new work item's name on a day, as Plane's own quick add. */
const add = async (page: Page, number: number, name: string) => {
  await day(page, number).hover();
  await day(page, number).getByRole("button", { name: "Add work item" }).click();
  await page.getByRole("menuitem", { name: "Add work item" }).click();
  await page.getByPlaceholder("Work item title").fill(name);
  await page.keyboard.press("Enter");
};

/**
 * Plane's calendar by any date (apps/api/plane/teamos/calendar_days.py, ADR 0048;
 * apps/web/teamos/components/work-items/calendar-dates.tsx). An admin makes a project whose default template asks
 * for a date and time, "Visit day", and two work items: one visited on the 10th at 09:30, one only due on the
 * 12th. The calendar shows the second, and by Visit day the first. Dragged to the 14th, the visit keeps its time,
 * and a reload keeps the choice. A work item added on the 16th is visited that day; one the template refuses shows the
 * reason and leaves no card. By the day they were created, the work items are shown and none can be added. The
 * project is archived at the end.
 */
test("The calendar shows the work items by the date chosen, and moves and adds them by it", async ({
  scenario,
  signedIn,
}) => {
  test.slow(); // many steps, each a page or a change
  const root = scenario.people.find((p) => p.plane_role === "admin");
  if (!root) throw new Error(`${scenario.company.id} needs an admin.`);
  const code = `C${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const page = await signedIn(root.key);
  await page.setViewportSize({ width: 1400, height: 1100 });
  await page.goto(`/${scenario.slug}/teamos/`);
  const now = new Date();
  const on = (number: number) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${number}`;
  let plane = "";

  try {
    const made = await call(page, "POST", `/api/workspaces/${scenario.slug}/projects/`, {
      name: `Rounds ${code}`,
      identifier: code,
      network: 0,
    });
    expect(made.status).toBe(201);
    const projectId = (made.body as { id: string }).id;
    plane = `/api/workspaces/${scenario.slug}/projects/${projectId}`;
    const ours = `/api/teamos/workspaces/${scenario.slug}/projects/${projectId}`;
    const template = await call(page, "POST", `${ours}/templates/`, {
      name: "Visit",
      is_default: true,
      fields: [{ label: "Visit day", type: "datetime" }],
    });
    expect(template.status).toBe(201);
    const { id: templateId, fields } = template.body as { id: string; fields: Field[] };
    const key = fields[0].key;
    const visited = await call(page, "POST", `${plane}/issues/`, {
      name: "Harbour Motors",
      teamos: { template_id: templateId, values: { [key]: `${on(10)}T09:30` } },
    });
    const due = await call(page, "POST", `${plane}/issues/`, { name: "Quay Garage", target_date: on(12) });
    expect([visited.status, due.status]).toEqual([201, 201]);
    const valueOf = async (id: string) => {
      const answer = await call(page, "GET", `${ours}/work-items/${id}/fields/`);
      return (answer.body as { fields: Field[] }).fields.find((field) => field.key === key)?.value;
    };

    // The due date, as Plane has it, then the template's date; the choice is kept.
    const layout = { layout: "calendar", calendar: { layout: "month", show_weekends: true } };
    const saved = await call(page, "PATCH", `${plane}/user-properties/`, { display_filters: layout });
    expect(saved.status).toBeLessThan(300);
    await page.goto(`/${scenario.slug}/projects/${projectId}/issues/`);
    await expect(day(page, 12).getByText("Quay Garage")).toBeVisible();
    await expect(page.getByText("Harbour Motors")).toHaveCount(0);
    await show(page, "Due date", "Visit day");
    await expect(day(page, 10).getByText("Harbour Motors")).toBeVisible();
    await expect(page.getByText("Quay Garage")).toHaveCount(0);

    // Dragged to another day, the visit keeps its time and gets no due date.
    await day(page, 10).getByText("Harbour Motors").dragTo(day(page, 14));
    await expect(day(page, 14).getByText("Harbour Motors")).toBeVisible();
    await expect(day(page, 10).getByText("Harbour Motors")).toHaveCount(0);
    await expect.poll(() => valueOf((visited.body as { id: string }).id)).toMatch(new RegExp(`^${on(14)}T09:30`));

    const moved = await call(page, "GET", `${plane}/issues/${(visited.body as { id: string }).id}/`);
    expect((moved.body as { target_date: string | null }).target_date).toBeNull();
    await page.reload();
    await expect(page.getByRole("button", { name: "Date shown: Visit day" })).toBeVisible();
    await expect(day(page, 14).getByText("Harbour Motors")).toBeVisible();

    // Added on a day, it is visited that day.
    await add(page, 16, "Creek Autos");
    await expect(toast(page, "Work item created successfully")).toBeVisible();
    await expect(day(page, 16).getByText("Creek Autos")).toHaveCount(1);
    const listed = await call(page, "GET", `${plane}/issues/`);
    const items = (listed.body as { results: { id: string; name: string; target_date: string | null }[] }).results;
    const added = items.find((item) => item.name === "Creek Autos");
    expect(added?.target_date).toBeNull();
    expect(await valueOf(added?.id ?? "")).toMatch(new RegExp(`^${on(16)}T00:00`));

    // An existing work item without the date is offered, and put on the day.
    await page.keyboard.press("Escape");
    await day(page, 18).hover();
    await day(page, 18).getByRole("button", { name: "Add work item" }).click();
    await page.getByRole("menuitem", { name: "Add existing work item" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Harbour Motors")).toHaveCount(0);
    await dialog.getByText("Quay Garage").click();
    await dialog.getByRole("button", { name: "Add selected work items" }).click();
    await expect(day(page, 18).getByText("Quay Garage")).toBeVisible();
    expect(await valueOf((due.body as { id: string }).id)).toMatch(new RegExp(`^${on(18)}T00:00`));

    // One the template refuses: the server's reason, and no card is left.
    const rule = await call(page, "PATCH", `${ours}/templates/${templateId}/`, {
      fields: [
        { key, label: "Visit day", type: "datetime" },
        { label: "Workshop name", type: "text", required: true },
      ],
    });
    expect(rule.status).toBe(200);
    await add(page, 11, "No workshop");
    await expect(toast(page, /requires "Workshop name"/)).toBeVisible();
    await expect(day(page, 11).getByText("No workshop")).toHaveCount(0);

    // When they were created is only shown.
    await page.keyboard.press("Escape");
    await show(page, "Visit day", "Created on");
    await expect(page.getByRole("link", { name: "Quay Garage" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Harbour Motors" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Add work item" })).toHaveCount(1); // the page's own
  } finally {
    if (plane) await call(page, "POST", `${plane}/archive/`);
  }
});

/**
 * The same choice where the calendar asks in other ways. Six visits on the 13th: the month shows four and "Load
 * more" the rest. A visit's day changed in its peek moves its card. In a cycle, whose choice is its own, the
 * calendar shows the due date and then the Visit day of the cycle's work items only. The project is archived at
 * the end.
 */
test("The calendar's date for more of one day, from a work item's peek and in a cycle", async ({
  scenario,
  signedIn,
}) => {
  test.slow(); // many steps, each a page or a change
  const root = scenario.people.find((p) => p.plane_role === "admin");
  if (!root) throw new Error(`${scenario.company.id} needs an admin.`);
  const code = `R${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const page = await signedIn(root.key);
  await page.setViewportSize({ width: 1400, height: 1100 });
  await page.goto(`/${scenario.slug}/teamos/`);
  const now = new Date();
  const on = (number: number) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${number}`;
  let plane = "";

  try {
    const made = await call(page, "POST", `/api/workspaces/${scenario.slug}/projects/`, {
      name: `Rounds ${code}`,
      identifier: code,
      network: 0,
      cycle_view: true,
    });
    expect(made.status).toBe(201);
    const projectId = (made.body as { id: string }).id;
    plane = `/api/workspaces/${scenario.slug}/projects/${projectId}`;
    const template = await call(
      page,
      "POST",
      `/api/teamos/workspaces/${scenario.slug}/projects/${projectId}/templates/`,
      { name: "Visit", is_default: true, fields: [{ label: "Visit day", type: "datetime" }] }
    );
    expect(template.status).toBe(201);
    const { id: templateId, fields } = template.body as { id: string; fields: Field[] };
    const visits = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((number) =>
        call(page, "POST", `${plane}/issues/`, {
          name: `Visit ${number}`,
          target_date: on(17),
          teamos: { template_id: templateId, values: { [fields[0].key]: `${on(13)}T1${number}:00` } },
        })
      )
    );
    expect(visits.map((visit) => visit.status)).toEqual([201, 201, 201, 201, 201, 201]);
    const cycle = await call(page, "POST", `${plane}/cycles/`, { name: `Sprint ${code}`, project_id: projectId });
    expect(cycle.status).toBe(201);
    const cycleId = (cycle.body as { id: string }).id;
    const inCycle = await call(page, "POST", `${plane}/cycles/${cycleId}/cycle-issues/`, {
      issues: visits.slice(0, 2).map((visit) => (visit.body as { id: string }).id),
    });
    expect(inCycle.status).toBe(201);
    const layout = { layout: "calendar", calendar: { layout: "month", show_weekends: true } };
    await call(page, "GET", `${plane}/cycles/${cycleId}/user-properties/`); // Plane makes them when first read
    const saved = await Promise.all(
      ["", `/cycles/${cycleId}`].map((place) =>
        call(page, "PATCH", `${plane}${place}/user-properties/`, { display_filters: layout })
      )
    );
    expect(Math.max(...saved.map((answer) => answer.status))).toBeLessThan(300);

    // Four of the six on the day, then the rest.
    await page.goto(`/${scenario.slug}/projects/${projectId}/issues/`);
    await show(page, "Due date", "Visit day");
    const cards = day(page, 13).getByRole("link", { name: /Visit \d/ });
    await expect(cards).toHaveCount(4);
    await day(page, 13).getByRole("button", { name: "Load More" }).click();
    await expect(cards).toHaveCount(6);

    // Its day changed in the peek.
    await day(page, 13).getByText("Visit 1").click();
    const visitDay = page.getByLabel("Visit day", { exact: true });
    await expect(visitDay).toHaveValue(`${on(13)}T11:00`);
    await visitDay.fill(`${on(15)}T16:00`);
    await visitDay.press("Enter");
    await expect(day(page, 15).getByText("Visit 1")).toHaveCount(1);
    await expect(cards).toHaveCount(5);

    // The cycle's own calendar, which starts on the due date.
    await page.goto(`/${scenario.slug}/projects/${projectId}/cycles/${cycleId}/`);
    await expect(day(page, 17).getByRole("link", { name: /Visit \d/ })).toHaveCount(2);
    await page.getByRole("button", { name: "Toggle sidebar" }).click(); // the cycle's details, over the buttons
    await show(page, "Due date", "Visit day");
    await expect(day(page, 15).getByText("Visit 1")).toBeVisible();
    await expect(day(page, 13).getByRole("link", { name: /Visit \d/ })).toHaveCount(1);
  } finally {
    if (plane) await call(page, "POST", `${plane}/archive/`);
  }
});
