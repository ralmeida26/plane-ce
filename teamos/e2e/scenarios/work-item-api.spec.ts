/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { spawnSync } from "node:child_process";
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
 * "API" in Plane's project settings (apps/web/teamos/components/work-item-api/): the curl that makes a work item in
 * the project. Without a template it has Plane's own fields; with one it has an example for each field; and when the
 * template changes, so does the curl. Run in a shell with a key in place of YOUR_KEY, it makes the work item, though
 * the field's option has an apostrophe in it.
 */
test("The project's API page writes a curl from its templates, which makes a work item", async ({
  scenario,
  signedIn,
}) => {
  const root = scenario.people.find((p) => p.plane_role === "admin" && p.instance_admin);
  if (!root) throw new Error(`${scenario.company.id} needs a super user.`);
  const admin = await signedIn(root.key);
  await admin.goto(`/${scenario.slug}/teamos/`);
  const code = `C${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const project = await call(admin, "POST", `/api/workspaces/${scenario.slug}/projects/`, {
    name: `Curl ${code}`,
    identifier: code,
    network: 0,
  });
  expect(project.status).toBe(201);
  const projectId = project.body.id as string;
  const templates = `/api/teamos/workspaces/${scenario.slug}/projects/${projectId}/templates/`;

  await admin.goto(`/${scenario.slug}/settings/projects/${projectId}/templates/`);
  await admin.getByRole("link", { name: "API", exact: true }).click();
  await expect(admin.getByRole("heading", { name: "Create a work item with the API" })).toBeVisible();
  const request = admin.getByLabel("Request", { exact: true });
  await expect(request).toContainText(`/projects/${projectId}/work-items/`);
  await expect(request).not.toContainText('"values"');

  // A template added elsewhere shows without a reload.
  const cover = { label: "Cover", type: "choice", options: ["Owner's own", "Property"], required: true };
  const added = await call(admin, "POST", templates, {
    name: "Survey",
    is_default: true,
    title: "Survey for {Cover}",
    fields: [cover],
  });
  expect(added.status).toBe(201);
  await expect(request).toContainText('"cover"', { timeout: 30_000 });
  await expect(admin.getByText("One of: Owner's own, Property")).toBeVisible();

  // So does a field added to it.
  const fieldId = (added.body.fields as { field_id: string }[])[0].field_id;
  const changed = await call(admin, "PATCH", `${templates}${added.body.id as string}/`, {
    fields: [
      { field_id: fieldId, required: true },
      { label: "Visit date", type: "date", required: false },
    ],
  });
  expect(changed.status).toBe(200);
  await expect(request).toContainText('"visit_date"', { timeout: 30_000 });

  // The curl itself, as pasted into a shell.
  const token = await call(admin, "POST", "/api/users/api-tokens/", { label: code });
  expect(token.status).toBe(201);
  const curl = (await request.innerText()).replace("YOUR_KEY", token.body.token as string);
  const run = spawnSync("bash", ["-c", curl], { encoding: "utf8" });
  const made = JSON.parse(run.stdout) as { id?: string; name?: string; assignees?: string[] };
  await call(admin, "DELETE", `/api/users/api-tokens/${token.body.id as string}/`);
  expect(made.name).toBe("Survey for Owner's own");
  const me = await call(admin, "GET", "/api/users/me/");
  expect(made.assignees).toEqual([me.body.id]);
});
