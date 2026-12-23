import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

type Answer = { status: number; body: Record<string, unknown> };

/** A call to Plane's or our API as the signed-in person: the status and the answer. */
async function call(page: Page, method: string, path: string, body?: object): Promise<Answer> {
  return page.evaluate(
    async ({ how, where, what }) => {
      const init: RequestInit = { method: how, credentials: "include" };
      if (what) {
        init.headers = { "Content-Type": "application/json" };
        init.body = JSON.stringify(what);
      }
      const answer = await fetch(where, init);
      return {
        status: answer.status,
        body: ((await answer.json().catch(() => null)) ?? {}) as Record<string, unknown>,
      };
    },
    { how: method, where: path, what: body }
  );
}

/**
 * "Import from Linear" in Plane's project settings (apps/web/teamos/components/linear/): an admin of the project
 * opens it from the menu and reads what comes; a key that is not one gets the reason, Linear's own or why Linear
 * could not be reached, and nothing is started. A member of the project sees no such line in the menu, and at its
 * address gets the reason. No real key is used: an import itself is covered by the API's tests, with Linear's
 * answers given to it.
 */
test("An admin opens Import from Linear in a project's settings, and a wrong key gets the reason", async ({
  scenario,
  signedIn,
}) => {
  const root = scenario.people.find((p) => p.plane_role === "admin");
  const member = scenario.people.findLast((p) => p.plane_role === "member");
  if (!root || !member) throw new Error(`${scenario.company.id} needs an admin and a member.`);
  const code = `L${Date.now().toString(36).slice(-5).toUpperCase()}`;
  const admin = await signedIn(root.key);
  await admin.goto(`/${scenario.slug}/teamos/`);
  let projectId = "";

  try {
    const made = await call(admin, "POST", `/api/workspaces/${scenario.slug}/projects/`, {
      name: `Linear import ${code}`,
      identifier: code,
      network: 2,
    });
    expect(made.status).toBe(201);
    projectId = made.body.id as string;
    const other = await signedIn(member.key);
    await other.goto(`/${scenario.slug}/teamos/`);
    const them = (await call(other, "GET", "/api/users/me/")).body as { id: string };
    const joined = await call(admin, "POST", `/api/workspaces/${scenario.slug}/projects/${projectId}/members/`, {
      members: [{ member_id: them.id, role: 15 }],
    });
    expect(joined.status).toBe(201);

    const settings = `/${scenario.slug}/settings/projects/${projectId}`;
    await admin.goto(`${settings}/hooks/`);
    await admin.getByRole("link", { name: "Import from Linear" }).click();
    await expect(admin.getByRole("heading", { name: "Import from Linear", exact: true })).toBeVisible();
    await expect(admin.getByText(`Bring a Linear team into the Linear import ${code} project (${code})`)).toBeVisible();
    const find = admin.getByRole("button", { name: "Find its teams" });
    await expect(find).toBeDisabled();
    await expect(admin.getByRole("button", { name: "Import", exact: true })).toHaveCount(0);

    await admin.getByLabel("Linear API key").fill("not-a-linear-key");
    await find.click();
    await expect(admin.getByRole("alert")).toContainText(
      /^Linear (refused the API key|refused the request|could not be read)/
    );
    await expect(admin.getByRole("button", { name: "Import", exact: true })).toHaveCount(0);
    const state = await call(admin, "GET", `/api/teamos/workspaces/${scenario.slug}/projects/${projectId}/linear/`);
    expect(state.body).toMatchObject({ team: null, active: null, runs: [] });

    // A member of the project: no line in the menu, and the reason at the address.
    await other.goto(`${settings}/templates/`);
    await expect(other.getByRole("link", { name: "Templates" })).toBeVisible();
    await expect(other.getByRole("link", { name: "Import from Linear" })).toHaveCount(0);
    await other.goto(`${settings}/linear/`);
    await expect(
      other.getByText(
        `Only an admin of the Linear import ${code} project, or of the workspace, imports into it from Linear.`
      )
    ).toBeVisible();
  } finally {
    if (projectId) await call(admin, "POST", `/api/workspaces/${scenario.slug}/projects/${projectId}/archive/`);
  }
});
