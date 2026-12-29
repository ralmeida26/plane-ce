/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR, { useSWRConfig } from "swr";
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";
import { SelectField } from "@makeplane/propel/components/select-field";
import { TextAreaField } from "@makeplane/propel/components/text-area-field";
import { ChevronRightOutline } from "@makeplane/propel/icons";
import { setToast } from "@plane/blocks/toast";
import { day, plural } from "@/teamos/components/format";
import { RowActions, StructureDialog, StructureTable, cell } from "@/teamos/components/structure/common";
import { toTeamosError } from "@/teamos/services/api.service";
import { goalsKey, kpisKey, kpisService } from "@/teamos/services/kpis.service";
import type { TTeamosGoal, TTeamosGoalStatus, TTeamosKpiLibrary } from "@/teamos/types";
import { GOAL_STATUS_WORDS, GoalProgress, GoalRoles, GoalStatusBadge, Marks, RowMenu, attempt } from "./common";
import { GoalTable, goalRows } from "./tree";

type TDialog = { kind: "edit"; goal?: TTeamosGoal } | { kind: "status"; goal: TTeamosGoal } | null;
const NEW_GOAL = { name: "", description: "", target: "" };
const STATUSES: TTeamosGoalStatus[] = ["open", "achieved", "missed"];

/** How a role took part: its people were assigned the work items, created them, or both. */
const partOf = (role: { assignee: boolean; creator: boolean }) =>
  role.assignee && role.creator ? "Assigned and created" : role.assignee ? "Assigned" : "Created";

/** The dialogs of a company goal: its name, description and target date; and whether it was achieved, with a note. */
function GoalDialogs({
  workspaceSlug,
  dialog,
  onClose,
  onChanged,
}: {
  workspaceSlug: string;
  dialog: TDialog;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const [form, setForm] = useState(NEW_GOAL);
  const [status, setStatus] = useState<TTeamosGoalStatus>("achieved");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (dialog?.kind === "edit") {
      const g = dialog.goal;
      setForm(g ? { name: g.name, description: g.description, target: g.target_date ?? "" } : NEW_GOAL);
    }
    if (dialog?.kind === "status") {
      setStatus(dialog.goal.status === "open" ? "achieved" : dialog.goal.status);
      setNote(dialog.goal.status_note);
    }
  }, [dialog]);

  return (
    <>
      <StructureDialog
        open={dialog?.kind === "edit"}
        title={
          dialog?.kind === "edit" && dialog.goal ? `Edit the company goal "${dialog.goal.name}"` : "Add a company goal"
        }
        submitLabel="Save"
        onClose={onClose}
        onSubmit={async () => {
          const data = { name: form.name, description: form.description, target_date: form.target || null };
          if (dialog?.kind === "edit" && dialog.goal) {
            await kpisService.change(workspaceSlug, "patch", `goals/${dialog.goal.id}/`, data);
          } else {
            await kpisService.change(workspaceSlug, "post", "goals/", data);
          }
          await onChanged();
        }}
      >
        <InputField
          size="lg"
          orientation="vertical"
          name="name"
          label="Company goal"
          required
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
        />
        <TextAreaField
          size="lg"
          label="What it means"
          name="description"
          rows={3}
          value={form.description}
          onChange={(event) => setForm({ ...form, description: event.target.value })}
        />
        <div className="w-48">
          <InputField
            size="lg"
            orientation="vertical"
            type="date"
            name="target_date"
            label="Target date"
            value={form.target}
            onChange={(event) => setForm({ ...form, target: event.target.value })}
          />
        </div>
      </StructureDialog>
      <StructureDialog
        open={dialog?.kind === "status"}
        title={dialog?.kind === "status" ? `Was "${dialog.goal.name}" achieved?` : ""}
        submitLabel="Save"
        onClose={onClose}
        onSubmit={async () => {
          if (dialog?.kind !== "status") return;
          await kpisService.setGoalStatus(workspaceSlug, dialog.goal.id, status, note);
          await onChanged();
        }}
      >
        {dialog?.kind === "status" && (
          <p className="text-body-sm-regular text-secondary">
            {dialog.goal.progress.percent == null
              ? "No work items are linked to this goal."
              : `${dialog.goal.progress.completed} of ${plural(dialog.goal.progress.total, "linked work item")} completed (${dialog.goal.progress.percent}%).`}{" "}
            The work items show how far it is; you say whether it was achieved.
          </p>
        )}
        <SelectField<TTeamosGoalStatus>
          label="Status"
          size="md"
          value={status}
          onValueChange={(value) => value && setStatus(value)}
          options={STATUSES.map((value) => ({ value, label: GOAL_STATUS_WORDS[value] }))}
        />
        <TextAreaField
          size="lg"
          label="Note"
          name="note"
          rows={3}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </StructureDialog>
    </>
  );
}

/** One company goal: what it means, how far it is, the roles involved and its work items. */
function GoalDetail({ workspaceSlug, goalId, onBack }: { workspaceSlug: string; goalId: string; onBack: () => void }) {
  const key = `TEAMOS_GOAL_${workspaceSlug}_${goalId}`;
  const { data, error, mutate } = useSWR(key, () => kpisService.goal(workspaceSlug, goalId));
  const { mutate: refresh } = useSWRConfig();
  const [dialog, setDialog] = useState<TDialog>(null);
  const changed = async () => {
    await mutate();
    await refresh(goalsKey(workspaceSlug));
    await refresh(kpisKey(workspaceSlug));
  };
  const unlink = async (item: { id: string; project_id: string; key: string }) => {
    try {
      await kpisService.setWorkItemGoal(workspaceSlug, item.project_id, item.id, null);
      setToast({ type: "success", title: `Took ${item.key} off the goal.` });
      await changed();
    } catch (failure) {
      setToast({ type: "error", title: `${item.key} not changed`, message: toTeamosError(failure).message });
    }
  };

  const retire = async (goal: TTeamosGoal) => {
    const answer = await attempt(
      () => kpisService.change(workspaceSlug, "delete", `goals/${goal.id}/`),
      `Removed the company goal "${goal.name}".`
    );
    if (!answer) return;
    await refresh(goalsKey(workspaceSlug));
    await refresh(kpisKey(workspaceSlug));
    onBack();
  };

  if (error) {
    return (
      <p role="alert" className="text-body-sm-regular text-danger-primary">
        The goal could not be read: {toTeamosError(error).message}
      </p>
    );
  }
  if (!data) return <p className="text-body-sm-regular text-tertiary">Reading the goal…</p>;
  const { goal } = data;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button variant="ghost" size="sm" stretch="auto" label="← All goals" onClick={onBack} />
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex max-w-2xl flex-col gap-2">
          <h2 className="flex flex-wrap items-center gap-2 text-body-md-medium text-primary">
            {goal.name}
            <GoalStatusBadge status={goal.status} />
          </h2>
          {goal.description && <p className="text-body-sm-regular text-secondary">{goal.description}</p>}
          <p className="text-body-sm-regular text-secondary">Target date: {day(goal.target_date)}</p>
          <GoalProgress progress={goal.progress} />
          {goal.status !== "open" && (
            <p className="text-body-sm-regular text-secondary">
              Marked {GOAL_STATUS_WORDS[goal.status].toLowerCase()}
              {goal.status_by ? ` by ${goal.status_by}` : ""}
              {goal.status_at ? ` on ${day(goal.status_at)}` : ""}
              {goal.status_note ? `: ${goal.status_note}` : "."}
            </p>
          )}
        </div>
        {data.can_edit && (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              stretch="auto"
              label="Edit"
              onClick={() => setDialog({ kind: "edit", goal })}
            />
            <Button
              variant="primary"
              size="sm"
              stretch="auto"
              label="Mark achieved or missed"
              onClick={() => setDialog({ kind: "status", goal })}
            />
            <Button
              variant="danger-outline"
              size="sm"
              stretch="auto"
              label="Remove"
              aria-label={`Remove the company goal ${goal.name}`}
              onClick={() => void retire(goal)}
            />
          </div>
        )}
      </div>

      <section aria-labelledby="goal-roles" className="flex flex-col gap-3">
        <h3 id="goal-roles" className="text-body-md-medium text-primary">
          Roles involved
        </h3>
        <StructureTable
          head={["Role", "Department", "People", "Work items", "Completed", "How"]}
          empty="No role is involved yet: link work items to this goal."
        >
          {goal.roles.map((role) => (
            <tr key={role.id ?? "none"}>
              <td className={cell}>{role.name}</td>
              <td className={cell}>{role.department ?? "—"}</td>
              <td className={cell} title={role.names.join(", ") || undefined}>
                {role.names.length ? role.names.join(", ") : role.people}
              </td>
              <td className={cell}>{role.work_items}</td>
              <td className={cell}>{role.completed}</td>
              <td className={cell}>{partOf(role)}</td>
            </tr>
          ))}
        </StructureTable>
      </section>

      <section aria-labelledby="goal-work" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h3 id="goal-work" className="text-body-md-medium text-primary">
            Work items
          </h3>
          <p className="text-body-sm-regular text-secondary">
            Link a work item from its own page: choose this goal under Goal in its properties.
            {goal.progress.hidden > 0 &&
              ` ${plural(goal.progress.hidden, "linked work item is", "linked work items are")} in projects you are not a member of, and not shown.`}
          </p>
        </div>
        <StructureTable head={["Work item", "State", "Assignees", ""]} empty="No work items are linked yet.">
          {data.work_items.map((item) => (
            <tr key={item.id}>
              <td className={cell}>
                <Link href={`/${workspaceSlug}/browse/${item.key}/`} className="text-accent-primary hover:underline">
                  {item.key}
                </Link>{" "}
                {item.name}
              </td>
              <td className={cell}>{item.state}</td>
              <td className={cell}>{item.assignees.join(", ") || "Unassigned"}</td>
              <td className={cell}>
                <RowActions>
                  <Button
                    variant="ghost"
                    size="sm"
                    stretch="auto"
                    label="Unlink"
                    aria-label={`Take ${item.key} off this goal`}
                    onClick={() => void unlink(item)}
                  />
                </RowActions>
              </td>
            </tr>
          ))}
        </StructureTable>
        {data.more > 0 && (
          <p className="text-body-xs-regular text-tertiary">{plural(data.more, "work item")} more not shown.</p>
        )}
      </section>

      <GoalDialogs workspaceSlug={workspaceSlug} dialog={dialog} onClose={() => setDialog(null)} onChanged={changed} />
    </div>
  );
}

/** The columns of a company goal's row, and of the headings above the rows. */
const COLUMNS = "grid grid-cols-[16px_minmax(0,1fr)_100px_210px_64px_190px] items-center gap-x-4";
const ALL = "";
const chip = (on: boolean) =>
  `rounded-full border px-3 py-1 text-body-xs-medium ${
    on ? "border-strong bg-layer-2 text-primary" : "border-subtle text-secondary hover:bg-layer-1"
  }`;

/** Goals › Goals: a row a company goal, with its target date, how far its linked work items are, how many goals
 * for roles it has and how many people have each mark this quarter. A row opens to one table of its goals for
 * roles (tree.tsx). Whoever does not see everyone's goals has only the company goals they have a goal under.
 * Department, above the rows, keeps only that department's goals, and the company goals it
 * has a part in. The actions of a row are in its menu. The instance admin or an admin of the workspace changes
 * them. */
export function KpiGoals({
  workspaceSlug,
  library,
  goalId,
  onOpen,
  onChanged,
}: {
  workspaceSlug: string;
  library: TTeamosKpiLibrary;
  goalId: string;
  onOpen: (goalId: string) => void;
  onChanged: (next: TTeamosKpiLibrary) => void;
}) {
  const { data, error, mutate } = useSWR(goalsKey(workspaceSlug), () => kpisService.goals(workspaceSlug));
  const { mutate: refresh } = useSWRConfig();
  const [dialog, setDialog] = useState<TDialog>(null);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [department, setDepartment] = useState(ALL);
  const changed = async () => {
    await mutate();
    await refresh(kpisKey(workspaceSlug));
  };

  if (goalId) return <GoalDetail workspaceSlug={workspaceSlug} goalId={goalId} onBack={() => onOpen("")} />;
  if (error) {
    return (
      <p role="alert" className="text-body-sm-regular text-danger-primary">
        The goals could not be read: {toTeamosError(error).message}
      </p>
    );
  }
  if (!data) return <p className="text-body-sm-regular text-tertiary">Reading the goals…</p>;
  const every = data.goals.map((goal) => ({ goal, rows: goalRows(library, goal.id) }));
  const departments = [...new Set(every.flatMap(({ rows }) => rows.map((row) => row.department)))].filter(Boolean);
  departments.sort((a, b) => a.localeCompare(b));
  // A department that no longer has a goal (the last was deleted) falls back to all of them.
  const only = departments.includes(department) ? department : ALL;
  const shown = every
    .map(({ goal, rows }) => ({ goal, rows: only ? rows.filter((row) => row.department === only) : rows }))
    // Whoever does not see everyone's goals has only the company goals they have a goal under.
    .filter(({ rows }) => (library.sees_everyone && !only) || rows.length > 0);
  // Only the first company goal is open, so the page starts short; the others open when they are asked for.
  const isOpen = (id: string, n: number) => opened[id] ?? n === 0;
  return (
    <section aria-label="Company goals" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {departments.length > 1 ? (
          <div role="group" aria-label="Department" className="flex flex-wrap gap-1.5">
            {[ALL, ...departments].map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={only === name}
                className={chip(only === name)}
                onClick={() => setDepartment(name)}
              >
                {name || "All"}
              </button>
            ))}
          </div>
        ) : (
          <span />
        )}
        {data.can_edit && (
          <Button
            variant="primary"
            size="sm"
            stretch="auto"
            label="Add company goal"
            onClick={() => setDialog({ kind: "edit" })}
          />
        )}
      </div>
      {shown.length === 0 && (
        <p className="text-body-sm-regular text-tertiary">
          {library.sees_everyone ? "No company goals yet." : "You have no goals this quarter."}
        </p>
      )}
      {shown.length > 0 && (
        <div className="overflow-x-auto">
          <div className="min-w-[920px] divide-y divide-subtle rounded-md border border-subtle">
            <div className="flex items-center gap-2 bg-layer-1 py-2 pr-2 pl-4 text-body-xs-medium text-tertiary">
              <div className={`${COLUMNS} min-w-0 flex-1`}>
                <span />
                <span>Company goal</span>
                <span>Target</span>
                <span>Linked work items</span>
                <span>For roles</span>
                <span>Marks in {data.marked.quarter}</span>
              </div>
              <span className="size-7 flex-shrink-0" />
            </div>
            {shown.map(({ goal, rows }, n) => {
              const open = isOpen(goal.id, n);
              const goals = rows.filter((row) => row.kpi);
              const counts: Record<string, number> = {};
              for (const row of goals) {
                for (const [mark, count] of Object.entries(data.marked.kpis[row.kpi?.id ?? ""] ?? {})) {
                  counts[mark] = (counts[mark] ?? 0) + count;
                }
              }
              return (
                <article key={goal.id} aria-label={goal.name}>
                  <div className="flex items-center gap-2 py-1 pr-2 pl-4 hover:bg-layer-1">
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={goal.name}
                      className={`${COLUMNS} min-h-12 min-w-0 flex-1 py-1.5 text-left text-body-sm-regular text-primary`}
                      onClick={() => setOpened({ ...opened, [goal.id]: !open })}
                    >
                      <ChevronRightOutline
                        className={`size-4 text-tertiary transition-transform ${open ? "rotate-90" : ""}`}
                        aria-hidden="true"
                      />
                      <span className="flex min-w-0 flex-col">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-body-md-medium">{goal.name}</span>
                          {goal.status !== "open" && <GoalStatusBadge status={goal.status} />}
                        </span>
                        {goal.description && (
                          <span className={`text-body-xs-regular text-secondary ${open ? "" : "truncate"}`}>
                            {goal.description}
                          </span>
                        )}
                      </span>
                      <span className={goal.target_date ? "tabular-nums" : "text-tertiary"}>
                        {goal.target_date ? day(goal.target_date) : "No date"}
                      </span>
                      <span className="min-w-0">
                        {goal.progress.percent == null && goal.progress.hidden === 0 ? (
                          <span className="text-tertiary">None linked</span>
                        ) : (
                          <GoalProgress progress={goal.progress} />
                        )}
                      </span>
                      <span className="tabular-nums">{plural(goals.length, "goal")}</span>
                      <Marks counts={counts} words={data.marked.marks} />
                    </button>
                    <RowMenu
                      label={`Actions for the company goal ${goal.name}`}
                      items={[
                        { label: "Work items and roles", onClick: () => onOpen(goal.id) },
                        ...(data.can_edit ? [{ label: "Edit", onClick: () => setDialog({ kind: "edit", goal }) }] : []),
                      ]}
                    />
                  </div>
                  {open && (
                    <div className="flex flex-col gap-3 pt-1 pr-11 pb-4 pl-12">
                      {goal.roles.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 text-body-xs-regular text-secondary">
                          <span>Work items by role</span>
                          <GoalRoles roles={goal.roles} />
                        </div>
                      )}
                      <GoalTable
                        workspaceSlug={workspaceSlug}
                        library={library}
                        goal={goal}
                        rows={rows}
                        marked={data.marked}
                        onChanged={(next) => {
                          onChanged(next);
                          void mutate();
                        }}
                      />
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </div>
      )}
      <GoalDialogs workspaceSlug={workspaceSlug} dialog={dialog} onClose={() => setDialog(null)} onChanged={changed} />
    </section>
  );
}
