/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { sortBy } from "lodash-es";
import Link from "next/link";
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { setToast } from "@plane/blocks/toast";
import { ChartCanvas, useCanvasTree } from "@/teamos/components/chart/chart-canvas";
import type { TCanvasNode } from "@/teamos/components/chart/chart-canvas";
import { useTeamosStructure } from "@/teamos/hooks/use-teamos";
import type { TTeamosRole, TTeamosStructure } from "@/teamos/types";
import { StructureDialog } from "./common";

const NONE = "none";

type TMove = { role: TTeamosRole; to: TTeamosRole | null };

/**
 * Structure › Roles as reporting lines: the role map as a chart (chart-canvas.tsx), each role under the role it
 * reports to; the tops, and each role's roles, by level and then by name. The instance admin, who alone edits the
 * structure, moves a role under another by dragging it there, or from the side panel; a confirmation says what
 * changes before the server checks and saves it (structure.py, RoleDetail).
 */
export function RoleChart({ workspaceSlug, structure }: { workspaceSlug: string; structure: TTeamosStructure }) {
  const { change } = useTeamosStructure();
  const editor = structure.can_edit;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [move, setMove] = useState<TMove | null>(null);

  const rank = useMemo(() => new Map(structure.levels.map((level) => [level.id, level.rank])), [structure.levels]);
  const rankOf = useCallback((role: TTeamosRole) => rank.get(role.level_id) ?? Number.POSITIVE_INFINITY, [rank]);
  const nodes = useMemo<TCanvasNode<TTeamosRole>[]>(
    () =>
      sortBy(structure.roles, [rankOf, (role) => role.name.toLowerCase()]).map((role) => ({
        id: role.id,
        parentId: role.reports_to_role_id,
        item: role,
      })),
    [structure.roles, rankOf]
  );
  const tree = useCanvasTree(nodes);
  const departmentName = (id: string) => structure.departments.find((d) => d.id === id)?.name ?? "";
  const levelName = (id: string) => structure.levels.find((l) => l.id === id)?.name ?? "";
  const selectedRole = selected ? tree.byId.get(selected)?.item : undefined;
  const underCount = (id: string) => tree.under(id).length;

  /** May `role` report to `target`: a role on a higher level, active, and neither itself nor one under it. */
  const mayReportTo = (role: TTeamosRole, target: TTeamosRole) =>
    target.id !== role.id &&
    target.is_active &&
    rankOf(target) < rankOf(role) &&
    !tree.under(role.id).some((n) => n.id === target.id);

  const save = async () => {
    if (!move) return;
    await change(workspaceSlug, "patch", `roles/${move.role.id}/`, { reports_to_role_id: move.to?.id ?? null });
    // Its new branch stays open, so the role is seen where it went.
    if (move.to) setCollapsed((now) => new Set([...now].filter((id) => id !== move.to?.id)));
    setSelected(move.role.id);
    setToast({
      type: "success",
      title: `Moved "${move.role.name}"`,
      message: move.to ? `It now reports to "${move.to.name}".` : "It now reports to no one.",
    });
  };

  if (!structure.roles.length) return <p className="text-body-sm-regular text-tertiary">No roles yet.</p>;

  return (
    <div className="flex flex-col gap-2">
      <ChartCanvas
        label="Reporting lines"
        tree={tree}
        boxWidth={232}
        boxHeight={84}
        labelOf={(role) => `${role.name}, ${departmentName(role.department_id)}, ${levelName(role.level_id)}`}
        nameOf={(role) => role.name}
        boxClass={(role) => !role.is_active && "opacity-60"}
        box={(role) => (
          <div className="flex flex-col gap-0.5 px-3 py-2">
            <span className="flex items-center gap-2 truncate text-body-sm-medium text-primary">
              <span className="truncate">{role.name}</span>
              {role.is_lead && <Badge variant="brand" size="sm" label="Lead role" />}
            </span>
            <span className="truncate text-body-xs-regular text-secondary">
              {[departmentName(role.department_id), levelName(role.level_id)].filter(Boolean).join(" · ")}
            </span>
            {role.acting_person && (
              <span className="truncate text-body-xs-regular text-tertiary">
                Acting: {role.acting_person.full_name}
              </span>
            )}
            {!role.is_active && <span className="text-body-xs-regular text-tertiary">Deactivated</span>}
          </div>
        )}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        selected={selected}
        onSelect={setSelected}
        draggable={editor}
        mayDrop={mayReportTo}
        onDrop={(role, to) => setMove({ role, to })}
        side={
          selectedRole && (
            <RolePanel
              workspaceSlug={workspaceSlug}
              role={selectedRole}
              structure={structure}
              editor={editor}
              candidates={structure.roles.filter((r) => mayReportTo(selectedRole, r))}
              under={underCount(selectedRole.id)}
              onMove={(to) => setMove({ role: selectedRole, to })}
              onClose={() => setSelected(null)}
            />
          )
        }
      />
      <p className="text-body-xs-regular text-tertiary">
        Each box is a role, under the role it reports to. Drag the background to move around; Ctrl or ⌘ with the wheel
        zooms.
        {editor && " Drag a role onto another to change who it reports to, or click it and use the side panel."}
      </p>
      {move && (
        <StructureDialog open title="Move this role?" submitLabel="Move" onClose={() => setMove(null)} onSubmit={save}>
          <MoveSummary move={move} byId={tree.byId} under={underCount(move.role.id)} />
        </StructureDialog>
      )}
    </div>
  );
}

const quoted = (role: TTeamosRole | null | undefined) => (role ? `"${role.name}"` : "no one");

/** What a move changes, said before it is saved. */
function MoveSummary({
  move,
  byId,
  under,
}: {
  move: TMove;
  byId: Map<string, TCanvasNode<TTeamosRole>>;
  under: number;
}) {
  const from = move.role.reports_to_role_id ? byId.get(move.role.reports_to_role_id)?.item : undefined;
  return (
    <div className="flex flex-col gap-2 text-body-sm-regular text-primary">
      <p>
        &quot;{move.role.name}&quot; will report to {quoted(move.to)} instead of {quoted(from)}.
      </p>
      {under > 0 && <p>{under === 1 ? "The role under it moves" : `The ${under} roles under it move`} with it.</p>}
      <p className="text-secondary">
        The people in {under > 0 ? "these roles" : "it"} follow the new reporting line, unless they report to a role or
        a manager of their own.
      </p>
    </div>
  );
}

/** The side panel of a role: its facts, and for the instance admin, who it reports to. */
function RolePanel({
  workspaceSlug,
  role,
  structure,
  editor,
  candidates,
  under,
  onMove,
  onClose,
}: {
  workspaceSlug: string;
  role: TTeamosRole;
  structure: TTeamosStructure;
  editor: boolean;
  candidates: TTeamosRole[];
  under: number;
  onMove: (to: TTeamosRole | null) => void;
  onClose: () => void;
}) {
  const current = role.reports_to_role_id ?? NONE;
  const [choice, setChoice] = useState(current);
  useEffect(() => setChoice(current), [role.id, current]);
  const departmentName = (id: string) => structure.departments.find((d) => d.id === id)?.name ?? "";
  const levelName = (id: string) => structure.levels.find((l) => l.id === id)?.name ?? "";
  const reportsTo = structure.roles.find((r) => r.id === role.reports_to_role_id);
  const facts: [string, string][] = [
    ["Department", departmentName(role.department_id)],
    ["Level", levelName(role.level_id)],
    ["Reports to", reportsTo?.name ?? "No one"],
    ["People in it", String(role.member_count)],
    ["Roles under it", String(under)],
  ];
  return (
    <aside
      aria-label={`The role ${role.name}`}
      className="flex w-80 shrink-0 flex-col gap-3 rounded-md border border-subtle bg-layer-1 p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h3 className="text-body-md-medium text-primary">{role.name}</h3>
          {role.is_lead && <Badge variant="brand" size="sm" label="Lead role" />}
        </div>
        <Button variant="secondary" size="sm" stretch="auto" label="Close" onClick={onClose} />
      </div>
      {role.description && <p className="text-body-sm-regular text-secondary">{role.description}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-body-sm-regular">
        {facts.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-tertiary">{label}</dt>
            <dd className="text-primary">{value}</dd>
          </div>
        ))}
        {role.acting_person && (
          <div className="contents">
            <dt className="text-tertiary">Acting</dt>
            <dd>
              <Link href={`/${workspaceSlug}/teamos/people/${role.acting_person.id}/`} className="hover:underline">
                {role.acting_person.full_name}
              </Link>
            </dd>
          </div>
        )}
      </dl>
      {editor && (
        <div className="flex flex-col gap-2 border-t border-subtle pt-3">
          <SelectField<string>
            label="Move under"
            hint="Only active roles on a higher level, and none under this one."
            size="md"
            value={choice}
            onValueChange={(value) => setChoice(value ?? NONE)}
            options={[
              { value: NONE, label: "No one (a top of the chart)" },
              ...candidates.map((r) => ({ value: r.id, label: `${r.name} · ${departmentName(r.department_id)}` })),
            ]}
          />
          <Button
            variant="primary"
            size="sm"
            stretch="auto"
            label="Move…"
            disabled={choice === current}
            onClick={() => onMove(choice === NONE ? null : (structure.roles.find((r) => r.id === choice) ?? null))}
          />
        </div>
      )}
    </aside>
  );
}
