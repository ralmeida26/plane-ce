/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from "react";
import { Button } from "@makeplane/propel/components/button";
import { ChevronRightOutline } from "@makeplane/propel/icons";
import { StructureDialog } from "@/teamos/components/structure/common";
import { kpisService } from "@/teamos/services/kpis.service";
import type { TTeamosGoal, TTeamosGoals, TTeamosKpi, TTeamosKpiLibrary, TTeamosKpiRole } from "@/teamos/types";
import { HowTag, MARK_KEYS, RowMenu, attempt } from "./common";
import { KpiDialog } from "./kpi-dialog";
import type { TKpiDialog } from "./kpi-dialog";

type TArchived = TTeamosKpiRole["archived"][number];
type TRoleGoals = { role: TTeamosKpiRole | null; kpis: TTeamosKpi[]; archived: TArchived[] };
type TDepartment = { name: string; roles: TRoleGoals[] };

const NO_DEPARTMENT = "No department";

/** "1 exceeded · 2 met" of the people who have an individual goal on their form this quarter; nothing with no
 * marks, and a mark nobody has is left out. */
function Marked({ counts, words }: { counts?: Record<string, number>; words: Record<string, string> }) {
  const total = counts ? MARK_KEYS.reduce((sum, key) => sum + (counts[key] ?? 0), 0) : 0;
  if (!counts || total === 0) return null;
  return (
    <span className="whitespace-nowrap tabular-nums">
      {(["exceeded", "met", "not_met"] as const)
        .filter((key) => (counts[key] ?? 0) > 0)
        .map((key) => `${counts[key]} ${words[key].toLowerCase()}`)
        .join(" · ")}
    </span>
  );
}

/** The individual goals of a company goal, by department and then by role, with those that were archived. */
function departmentsOf(library: TTeamosKpiLibrary, goalId: string): TDepartment[] {
  const kpis = library.kpis.filter((k) => k.goal_id === goalId);
  const rows: TRoleGoals[] = library.roles
    .map((role) => ({
      role,
      // A person's own goal is listed with the role they hold.
      kpis: kpis.filter((k) => (k.person ? k.person.role_id : k.role_id) === role.id),
      archived: role.archived.filter((old) => old.goal_id === goalId),
    }))
    .filter((row) => row.kpis.length + row.archived.length > 0);
  const out: TDepartment[] = [];
  for (const row of rows) {
    const name = row.role?.department ?? NO_DEPARTMENT;
    const department = out.find((d) => d.name === name);
    if (department) department.roles.push(row);
    else out.push({ name, roles: [row] });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  // A goal made before goals had a role, that was on no role's form.
  const loose = kpis.filter((k) => !library.roles.some((role) => role.id === (k.person?.role_id ?? k.role_id)));
  if (loose.length) out.push({ name: "No role yet", roles: [{ role: null, kpis: loose, archived: [] }] });
  return out;
}

/** Under a company goal: each department that has a part in it, the roles of that department, and each role's
 * individual goals. An individual goal is edited, archived (it keeps its marks and can be restored) or deleted
 * for good here. */
export function GoalTree({
  workspaceSlug,
  library,
  goal,
  marked,
  onChanged,
}: {
  workspaceSlug: string;
  library: TTeamosKpiLibrary;
  goal: TTeamosGoal;
  marked: TTeamosGoals["marked"];
  onChanged: (next: TTeamosKpiLibrary) => void;
}) {
  const [dialog, setDialog] = useState<TKpiDialog>(null);
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const departments = departmentsOf(library, goal.id);
  // One department shows its roles at once; with more, each opens when it is asked for.
  const isOpen = (name: string) => opened[name] ?? departments.length === 1;
  const mayAdd = library.can_edit && library.roles.some((role) => role.can_edit);

  const send = async (method: "post" | "delete", path: string, done: string) => {
    const answer = await attempt(() => kpisService.change(workspaceSlug, method, path), done);
    if (answer) onChanged(answer);
  };

  return (
    <div className="flex flex-col gap-4">
      {departments.length === 0 && (
        <p className="text-body-sm-regular text-tertiary">No goals for a role under this company goal yet.</p>
      )}
      {departments.map((department) => {
        const open = isOpen(department.name);
        return (
          <section key={department.name} aria-label={department.name} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <h3 className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-expanded={open}
                  className="flex w-full items-center gap-2 text-left text-body-sm-medium text-primary"
                  onClick={() => setOpened({ ...opened, [department.name]: !open })}
                >
                  <ChevronRightOutline
                    className={`size-3.5 flex-shrink-0 text-tertiary transition-transform ${open ? "rotate-90" : ""}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{department.name}</span>
                </button>
              </h3>
            </div>
            {open &&
              department.roles.map(({ role, kpis, archived }) => {
                const canEdit = library.can_edit && (role ? role.can_edit : true);
                return (
                  <section
                    key={role?.id ?? "none"}
                    aria-label={role?.name ?? "No role yet"}
                    className="ml-5 flex flex-col rounded-md border border-subtle"
                  >
                    {role && (
                      <div className="flex items-center gap-2 border-b border-subtle bg-layer-1 px-3 py-1.5">
                        <h4 className="min-w-0 flex-1 truncate text-body-sm-medium text-secondary">{role.name}</h4>
                        {canEdit && (
                          <Button
                            variant="ghost"
                            size="sm"
                            stretch="auto"
                            label="+ Goal"
                            aria-label={`Add a goal for ${role.name} under ${goal.name}`}
                            onClick={() => setDialog({ goalId: goal.id, roleId: role.id })}
                          />
                        )}
                      </div>
                    )}
                    <ul className="flex flex-col divide-y divide-subtle px-3">
                      {kpis.map((k) => (
                        <li key={k.id} className="flex items-center gap-3 py-1.5">
                          <span className="min-w-0 flex-1 text-body-sm-regular text-primary">
                            {k.name}
                            {k.person && (
                              <span className="ml-2 text-body-xs-regular text-tertiary">Only {k.person.full_name}</span>
                            )}
                          </span>
                          <span className="text-body-xs-regular text-secondary">
                            <Marked counts={marked.kpis[k.id]} words={marked.marks} />
                          </span>
                          <HowTag measured={k.measure != null} how={k.how} />
                          {canEdit && (
                            <RowMenu
                              label={`Actions for the goal ${k.name}`}
                              items={[
                                { label: "Edit", onClick: () => setDialog({ kpi: k }) },
                                {
                                  label: "Archive",
                                  onClick: () =>
                                    void send("post", `items/${k.id}/archive/`, `Archived the goal "${k.name}".`),
                                },
                                { label: "Delete", danger: true, onClick: () => setDoomed(k) },
                              ]}
                            />
                          )}
                        </li>
                      ))}
                      {archived.map((old) => (
                        <li key={old.id} className="flex items-center gap-3 py-1.5">
                          <span className="min-w-0 flex-1 text-body-sm-regular text-tertiary">
                            {old.name}
                            {old.person && <span className="ml-2 text-body-xs-regular">Only {old.person}</span>}
                          </span>
                          <span className="rounded-sm bg-layer-1 px-1.5 py-0.5 text-body-xs-regular text-tertiary">
                            Archived
                          </span>
                          {canEdit && (
                            <RowMenu
                              label={`Actions for the archived goal ${old.name}`}
                              items={[
                                {
                                  label: "Restore",
                                  onClick: () =>
                                    void send("post", `items/${old.id}/restore/`, `Restored the goal "${old.name}".`),
                                },
                                { label: "Delete", danger: true, onClick: () => setDoomed(old) },
                              ]}
                            />
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })}
          </section>
        );
      })}
      {mayAdd && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            stretch="auto"
            label="+ Goal for a role"
            aria-label={`Add a goal for a role under ${goal.name}`}
            onClick={() => setDialog({ goalId: goal.id })}
          />
        </div>
      )}

      <StructureDialog
        open={doomed != null}
        title={`Delete the goal "${doomed?.name ?? ""}"?`}
        submitLabel="Delete"
        danger
        onClose={() => setDoomed(null)}
        onSubmit={async () => {
          if (!doomed) return;
          onChanged(await kpisService.change(workspaceSlug, "delete", `items/${doomed.id}/`));
        }}
      >
        <p className="text-body-sm-regular text-secondary">
          It is deleted for good, with the marks given for it in every quarter, and it leaves its role&apos;s form. To
          keep the marks and be able to bring it back, archive it instead.
        </p>
      </StructureDialog>
      <KpiDialog
        workspaceSlug={workspaceSlug}
        library={library}
        dialog={dialog}
        onClose={() => setDialog(null)}
        onSaved={(next) => onChanged(next)}
      />
    </div>
  );
}
