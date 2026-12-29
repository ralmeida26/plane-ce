/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from "react";
import { Button } from "@makeplane/propel/components/button";
import { StructureDialog, StructureTable, cell } from "@/teamos/components/structure/common";
import { kpisService } from "@/teamos/services/kpis.service";
import type { TTeamosGoal, TTeamosGoals, TTeamosKpi, TTeamosKpiLibrary, TTeamosKpiRole } from "@/teamos/types";
import { HowTag, Marks, RowMenu, attempt } from "./common";
import { KpiDialog } from "./kpi-dialog";
import type { TKpiDialog } from "./kpi-dialog";

type TArchived = TTeamosKpiRole["archived"][number];
/** A goal for a role under a company goal, or one that was archived, with the role and department it is for. */
export type TGoalRow = { role: TTeamosKpiRole | null; department: string; kpi?: TTeamosKpi; archived?: TArchived };

const NO_DEPARTMENT = "No department";

/** The goals for roles of a company goal, by department and then by role, each role's archived goals after its
 * others. A goal made before goals had a role, that is on no role's form, comes last. */
export function goalRows(library: TTeamosKpiLibrary, goalId: string): TGoalRow[] {
  const kpis = library.kpis.filter((k) => k.goal_id === goalId);
  const rows: TGoalRow[] = [];
  for (const role of library.roles) {
    const department = role.department ?? NO_DEPARTMENT;
    // A person's own goal is listed with the role they hold.
    for (const kpi of kpis)
      if ((kpi.person ? kpi.person.role_id : kpi.role_id) === role.id) rows.push({ role, department, kpi });
    for (const archived of role.archived) if (archived.goal_id === goalId) rows.push({ role, department, archived });
  }
  rows.sort((a, b) => a.department.localeCompare(b.department));
  for (const kpi of kpis) {
    if (!library.roles.some((role) => role.id === (kpi.person?.role_id ?? kpi.role_id))) {
      rows.push({ role: null, department: "", kpi });
    }
  }
  return rows;
}

/** Under a company goal: one table of its goals for roles, a row a goal with its role, the role's department, how
 * it is marked and this quarter's marks. A goal is edited, archived (it keeps its marks and can be restored) or
 * deleted for good from its row's menu. department: only the rows of that department. */
export function GoalTable({
  workspaceSlug,
  library,
  goal,
  rows,
  marked,
  onChanged,
}: {
  workspaceSlug: string;
  library: TTeamosKpiLibrary;
  goal: TTeamosGoal;
  rows: TGoalRow[];
  marked: TTeamosGoals["marked"];
  onChanged: (next: TTeamosKpiLibrary) => void;
}) {
  const [dialog, setDialog] = useState<TKpiDialog>(null);
  const [doomed, setDoomed] = useState<{ id: string; name: string } | null>(null);
  const mayAdd = library.can_edit && library.roles.some((role) => role.can_edit);

  const send = async (method: "post" | "delete", path: string, done: string) => {
    const answer = await attempt(() => kpisService.change(workspaceSlug, method, path), done);
    if (answer) onChanged(answer);
  };

  return (
    <div className="flex flex-col gap-3">
      <StructureTable
        head={["Goal", "Role", "Department", "Marked", "Marks", ""]}
        empty="No goals for a role under this company goal yet."
      >
        {rows.map(({ role, department, kpi, archived }) => {
          const canEdit = library.can_edit && (role ? role.can_edit : true);
          const another = role
            ? [{ label: `Add a goal for ${role.name}`, onClick: () => setDialog({ goalId: goal.id, roleId: role.id }) }]
            : [];
          if (kpi) {
            return (
              <tr key={kpi.id}>
                <td className={cell}>
                  {kpi.name}
                  {kpi.person && (
                    <span className="ml-2 text-body-xs-regular text-tertiary">Only {kpi.person.full_name}</span>
                  )}
                </td>
                <td className={cell}>{role?.name ?? "No role yet"}</td>
                <td className={`${cell} text-secondary`}>{department || "—"}</td>
                <td className={cell}>
                  <HowTag measured={kpi.measure != null} how={kpi.how} />
                </td>
                <td className={cell}>
                  <Marks counts={marked.kpis[kpi.id]} words={marked.marks} />
                </td>
                <td className={`${cell} w-10`}>
                  {canEdit && (
                    <RowMenu
                      label={`Actions for the goal ${kpi.name}`}
                      items={[
                        { label: "Edit", onClick: () => setDialog({ kpi }) },
                        ...another,
                        {
                          label: "Archive",
                          onClick: () =>
                            void send("post", `items/${kpi.id}/archive/`, `Archived the goal "${kpi.name}".`),
                        },
                        { label: "Delete", danger: true, onClick: () => setDoomed(kpi) },
                      ]}
                    />
                  )}
                </td>
              </tr>
            );
          }
          if (!archived) return null;
          return (
            <tr key={archived.id} className="text-tertiary">
              <td className={cell}>
                {archived.name}
                {archived.person && <span className="ml-2 text-body-xs-regular">Only {archived.person}</span>}
              </td>
              <td className={cell}>{role?.name}</td>
              <td className={cell}>{department}</td>
              <td className={cell}>
                <span className="rounded-sm bg-layer-1 px-1.5 py-0.5 text-body-xs-regular">Archived</span>
              </td>
              <td className={cell} />
              <td className={`${cell} w-10`}>
                {canEdit && (
                  <RowMenu
                    label={`Actions for the archived goal ${archived.name}`}
                    items={[
                      {
                        label: "Restore",
                        onClick: () =>
                          void send("post", `items/${archived.id}/restore/`, `Restored the goal "${archived.name}".`),
                      },
                      { label: "Delete", danger: true, onClick: () => setDoomed(archived) },
                    ]}
                  />
                )}
              </td>
            </tr>
          );
        })}
      </StructureTable>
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
