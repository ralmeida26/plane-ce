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
      return { status: answer.status, body: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
    },
    { how: method, where: path, what: body }
  );
}

/**
 * Members read, and change a work item's status (apps/api/plane/teamos/member_guard.py,
 * apps/web/teamos/components/permissions/, ADR 0021). The companies keep Plane's rights for the other scenarios
 * (member_access "plane"); the super user switches this workspace to the default for this scenario and back.
 * An admin makes a project with a member in it and one work item. The member is refused a new work item, a change
 * to its priority, a cycle and a dashboard, each with the reason; changes its status; sees no Settings in the
 * project's menu and "not authorized" on its settings page; and the dashboards page offers them no New dashboard.
 */
test("Members read projects and work items and change a work item's status", async ({ scenario, signedIn }) => {
  const root = scenario.people.find((p) => p.plane_role === "admin" && p.instance_admin);
  const member = scenario.people.find((p) => p.plane_role === "member");
  if (!root || !member) throw new Error(`${scenario.company.id} needs a super user and a member.`);
  const code = `M${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const settings = `/api/teamos/workspaces/${scenario.slug}/settings/`;
  const admin = await signedIn(root.key);
  await admin.goto(`/${scenario.slug}/teamos/`);
  const page = await signedIn(member.key);
  await page.goto(`/${scenario.slug}/teamos/`);
  let projectId = "";

  expect((await call(admin, "PATCH", settings, { member_access: "status_only" })).status).toBe(200);
  try {
    const project = await call(admin, "POST", `/api/workspaces/${scenario.slug}/projects/`, {
      name: `Read ${code}`,
      identifier: code,
      network: 0,
    });
    expect(project.status).toBe(201);
    projectId = project.body.id as string;
    const base = `/api/workspaces/${scenario.slug}/projects/${projectId}`;
    const me = await call(page, "GET", "/api/users/me/");
    const joined = await call(admin, "POST", `${base}/members/`, { members: [{ member_id: me.body.id, role: 15 }] });
    expect(joined.status).toBe(201);
    const made = await call(admin, "POST", `${base}/issues/`, { name: `Check ${code}` });
    expect(made.status).toBe(201);
    const issueId = made.body.id as string;
    const states = (await call(admin, "GET", `${base}/states/`)).body as unknown as { id: string; group: string }[];
    const started = states.find((state) => state.group === "started");
    if (!started) throw new Error("The project has no started state.");

    // The server: no new work item, nothing but the status, no cycle, no dashboard.
    const access = await call(page, "GET", `/api/teamos/workspaces/${scenario.slug}/me/`);
    expect(access.body.reads_only).toBe(true);
    const refused = await call(page, "POST", `${base}/issues/`, { name: "Not mine to add" });
    expect(refused.status).toBe(403);
    expect(refused.body.error).toBe("Work item not created: only an admin of the workspace creates work items.");
    const priority = await call(page, "PATCH", `${base}/issues/${issueId}/`, { priority: "high" });
    expect(priority.status).toBe(403);
    const cycle = await call(page, "POST", `${base}/cycles/`, { name: `Week ${code}` });
    expect(cycle.body.error).toBe(
      "You may not add or change cycles: only an admin of the workspace does. You read them."
    );
    const dashboard = await call(page, "POST", `/api/teamos/workspaces/${scenario.slug}/dashboards/`, { name: code });
    expect(dashboard.status).toBe(403);
    const status = await call(page, "PATCH", `${base}/issues/${issueId}/`, { state_id: started.id });
    expect(status.status).toBe(204);

    // The pages: no Settings for the project, its settings not authorized, no New dashboard.
    await page.goto(`/${scenario.slug}/settings/projects/${projectId}/`);
    await expect(page.getByText(/not authorized/i).first()).toBeVisible();
    await page.goto(`/${scenario.slug}/teamos/dashboards/`);
    await expect(page.getByText("Only an admin of the workspace adds dashboards.")).toBeVisible();
    await expect(page.getByRole("button", { name: "New dashboard" })).toHaveCount(0);
  } finally {
    if (projectId) await call(admin, "POST", `/api/workspaces/${scenario.slug}/projects/${projectId}/archive/`);
    await call(admin, "PATCH", settings, { member_access: "plane" });
  }
});
