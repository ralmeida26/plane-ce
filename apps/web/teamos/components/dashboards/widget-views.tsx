/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from "react";
import Link from "next/link";
import { BarChart } from "@plane/blocks/charts/bar-chart";
import { LineChart } from "@plane/blocks/charts/line-chart";
import { CHART_COLOR_PALETTES, STATE_GROUPS } from "@plane/constants";
import { renderFormattedDate } from "@plane/utils";
import { PRIORITY_LABELS, plural } from "@/teamos/components/format";
import type { TTeamosGroupCounts, TTeamosMeasure, TTeamosModuleShare, TTeamosWidgetData } from "@/teamos/types";

/** How each kind of widget draws its figures (widgets.py computes them, for the person looking). A chart can be
 * turned into the table of its figures, which is also what a screen reader is offered. */

type TData<K extends TTeamosWidgetData["kind"]> = Extract<TTeamosWidgetData, { kind: K }>;

const numbers = new Intl.NumberFormat();
const fmt = (n: number) => numbers.format(n);
/** Plane's chart palette, in an order where neighbouring series differ most: blue, green, pink, amber, teal, violet. */
const PALETTE = [0, 3, 2, 4, 5, 1, 6, 7, 8, 9].map((k) => CHART_COLOR_PALETTES[0].light[k]);
const PRIORITY_COLORS: Record<string, string> = {
  urgent: "#991b1b",
  high: "#ef4444",
  medium: "#f59e0b",
  low: "#16a34a",
  none: "#a3a3a3",
};
const groupColor = (group: string) => STATE_GROUPS[group as keyof TTeamosGroupCounts]?.color ?? PALETTE[0];
const BY_WORDS = { state_group: "State", priority: "Priority", assignee: "Assignee", project: "Project" };
const UNIT_WORDS = { day: "Day", week: "Week", month: "Month" };
const LEGEND = { align: "center", verticalAlign: "bottom", layout: "horizontal" } as const;
const MARGIN = { top: 8, right: 8, bottom: 4, left: -16 };

/** The value axis from 0 to the largest count (at least 1), in whole numbers: at most 5 ticks. */
function valueAxis(values: number[]) {
  const top = Math.max(1, ...values);
  return { domain: [0, top] as [number, number], ticks: Math.min(top, 4) + 1 };
}

const small = "text-body-xs-regular text-tertiary";

/** "45m", "1h 05m": a time in whole minutes. */
export const duration = (minutes: number) =>
  minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
const TIMES = new Set(["average_time", "total_time"]);
/** A figure in words: a time as a duration, a count as a number, nothing as a dash. */
const figure = (value: number | null | undefined, id: string) =>
  value == null ? "—" : TIMES.has(id) ? duration(value) : fmt(value);
export const MEASURE_WORDS: Record<TTeamosMeasure, string> = {
  items: "Work items",
  completed: "Completed",
  average_time: "Average time in progress",
  total_time: "Total time in progress",
};
const th = "border-b border-subtle px-2 py-1 text-left text-body-xs-medium text-secondary";
const td = "border-b border-subtle px-2 py-1 text-body-xs-regular text-primary";

function Notes({ lines }: { lines: (string | false | null | undefined)[] }) {
  const shown = lines.filter((line): line is string => Boolean(line));
  if (!shown.length) return null;
  return (
    <div className="flex flex-col">
      {shown.map((line) => (
        <p key={line} className={small}>
          {line}
        </p>
      ))}
    </div>
  );
}

/** "Show the figures" / "Show the chart". */
function Toggle({ table, onToggle }: { table: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={table}
      onClick={onToggle}
      className="self-start text-body-xs-medium text-accent-primary hover:underline"
    >
      {table ? "Show the chart" : "Show the figures"}
    </button>
  );
}

function FiguresTable({ label, head, rows }: { label: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table aria-label={label} className="w-full border-collapse">
        <thead>
          <tr>
            {head.map((h, k) => (
              <th key={h} scope="col" className={`${th} ${k ? "text-right" : ""}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={String(row[0])}>
              {head.map((column, k) => (
                <td key={column} className={`${td} ${k ? "text-right tabular-nums" : ""}`}>
                  {typeof row[k] === "number" ? fmt(row[k] as number) : row[k]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** How a change reads in words, and whether going up is good (null: neither). */
function describeChange(measure: TData<"count">["measure"], change: number): { words: string; good: boolean | null } {
  const up = change > 0;
  const size = Math.abs(change);
  if (measure === "average_time") return { words: `${duration(size)} ${up ? "slower" : "faster"}`, good: !up };
  if (measure === "total_time") return { words: `${duration(size)} ${up ? "more" : "less"}`, good: null };
  return { words: `${fmt(size)} ${up ? "more" : "fewer"}`, good: up };
}

function toneFor(good: boolean | null): string {
  if (good == null) return "text-tertiary";
  return good ? "text-success-primary" : "text-danger-primary";
}

/** The change from the period before: a shorter average time is better, more completed is better. */
function Change({ data }: { data: TData<"count"> }) {
  const { value, before, measure } = data;
  if (value == null || before == null)
    return (
      <p className={small}>{value == null ? "Nothing to average in this period." : "None in the period before."}</p>
    );
  const change = value - before;
  if (change === 0) return <p className={small}>Same as the period before.</p>;
  const { words, good } = describeChange(measure, change);
  return (
    <p
      className={`text-body-xs-regular ${toneFor(good)}`}
    >{`${change > 0 ? "▲" : "▼"} ${words} than the period before`}</p>
  );
}

export function CountView({ title, data }: { title: string; data: TData<"count"> }) {
  const shown = figure(data.value, data.measure);
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-h3-semibold text-primary tabular-nums" aria-label={`${title}: ${shown}`}>
        {shown}
      </p>
      {data.compared && <Change data={data} />}
    </div>
  );
}

export function BarView({ title, data }: { title: string; data: TData<"bar"> }) {
  const [table, setTable] = useState(false);
  const fill =
    data.by === "state_group"
      ? (payload: { key: string }) => groupColor(payload.key)
      : data.by === "priority"
        ? (payload: { key: string }) => PRIORITY_COLORS[payload.key] ?? PALETTE[0]
        : PALETTE[0];
  const rows = data.bars.map((b) =>
    Object.assign({ key: b.id ?? "unassigned", name: b.label, total: b.total }, b.counts ?? {})
  );
  const bars = data.stack
    ? data.groups.map((g) => ({
        key: g.id,
        label: g.label,
        stackId: "groups",
        fill: groupColor(g.id),
        textClassName: "",
        showPercentage: false,
        showTopBorderRadius: () => false,
        showBottomBorderRadius: () => false,
      }))
    : [
        {
          key: "total",
          label: "Work items",
          stackId: "total",
          fill,
          textClassName: "",
          showPercentage: false,
          showTopBorderRadius: () => true,
          showBottomBorderRadius: () => true,
        },
      ];
  const axis = valueAxis(data.bars.map((b) => b.total));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <Toggle table={table} onToggle={() => setTable(!table)} />
      {table ? (
        <FiguresTable
          label={`${title}: the figures`}
          head={[BY_WORDS[data.by], ...data.groups.map((g) => g.label), "Work items"]}
          rows={data.bars.map((b) => [b.label, ...data.groups.map((g) => b.counts?.[g.id] ?? 0), b.total])}
        />
      ) : (
        <div className="min-h-40 flex-1" role="img" aria-label={`${title}, a bar chart: show the figures to read it.`}>
          {data.bars.length ? (
            <BarChart
              className="size-full"
              data={rows}
              bars={bars}
              barSize={24}
              margin={MARGIN}
              xAxis={{ key: "name" }}
              yAxis={{ key: "total", allowDecimals: false, domain: axis.domain }}
              tickCount={{ y: axis.ticks }}
              legend={data.stack ? LEGEND : undefined}
            />
          ) : (
            <p className={small}>No work item matches its filters.</p>
          )}
        </div>
      )}
      <Notes
        lines={[
          data.more > 0 &&
            `${data.by === "project" ? plural(data.more, "project") : plural(data.more, "person", "people")} more, with fewer work items, not shown.`,
          ...data.notes,
        ]}
      />
    </div>
  );
}

const day = (iso: string) => new Date(`${iso}T00:00:00`);
function pointLabel(iso: string, unit: TData<"line">["unit"]) {
  return unit === "month"
    ? day(iso).toLocaleDateString(undefined, { month: "short", year: "numeric" })
    : day(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
function pointWords(iso: string, unit: TData<"line">["unit"], last: boolean) {
  const words =
    unit === "month"
      ? day(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" })
      : unit === "week"
        ? `Week of ${day(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`
        : day(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  return last ? `${words} (so far)` : words;
}

export function LineView({ title, data }: { title: string; data: TData<"line"> }) {
  const [table, setTable] = useState(false);
  // A time is drawn in hours (to a tenth), and read in the figures as a duration.
  const drawn = (v: number) => (data.minutes ? Math.round(v / 6) / 10 : v);
  const rows = data.points.map((point, k) =>
    Object.assign(
      { key: point, name: pointLabel(point, data.unit) },
      Object.fromEntries(data.series.map((s) => [s.id, drawn(s.values[k])]))
    )
  );
  const axis = valueAxis(data.series.flatMap((s) => s.values.map(drawn)));
  const lines = data.series.map((s, k) => ({
    key: s.id,
    label: data.minutes ? `${s.label} (hours)` : s.label,
    stroke: PALETTE[k % PALETTE.length],
    fill: PALETTE[k % PALETTE.length],
    dashedLine: false,
    showDot: data.points.length <= 31,
    smoothCurves: false,
  }));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <Toggle table={table} onToggle={() => setTable(!table)} />
      {table ? (
        <FiguresTable
          label={`${title}: the figures`}
          head={[UNIT_WORDS[data.unit], ...data.series.map((s) => s.label)]}
          rows={data.points.map((point, k) => [
            pointWords(point, data.unit, k === data.points.length - 1),
            ...data.series.map((s) => (data.minutes ? duration(s.values[k]) : s.values[k])),
          ])}
        />
      ) : (
        <div className="min-h-40 flex-1" role="img" aria-label={`${title}, a line chart: show the figures to read it.`}>
          {data.series.length ? (
            <LineChart
              className="size-full"
              data={rows}
              lines={lines}
              margin={MARGIN}
              xAxis={{ key: "name" }}
              yAxis={{ key: data.series[0].id, allowDecimals: data.minutes, domain: axis.domain }}
              tickCount={{ y: axis.ticks }}
              legend={LEGEND}
            />
          ) : (
            <p className={small}>None of its projects has a work item to count.</p>
          )}
        </div>
      )}
      <Notes
        lines={[
          data.more > 0 &&
            `${plural(data.more, "project")} with the fewest completed ${data.more === 1 ? "is" : "are"} one line, "Other projects".`,
        ]}
      />
    </div>
  );
}

export function TableView({
  title,
  data,
  workspaceSlug,
}: {
  title: string;
  data: TData<"table">;
  workspaceSlug: string;
}) {
  const rowWord = data.rows_by === "project" ? "Project" : "Assignee";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="min-h-0 flex-1 overflow-auto">
        <table aria-label={title} className="w-full border-collapse">
          <thead>
            <tr>
              <th scope="col" className={th}>
                {rowWord}
              </th>
              {data.columns.map((c) => (
                <th key={c.id} scope="col" className={`${th} text-right`}>
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => (
              <tr key={row.id ?? "unassigned"} aria-label={row.label}>
                <th scope="row" className={`${td} font-normal text-left`}>
                  {data.rows_by === "project" && row.id ? (
                    <Link href={`/${workspaceSlug}/projects/${row.id}/issues/`} className="hover:underline">
                      {row.label}
                    </Link>
                  ) : (
                    row.label
                  )}
                  {row.identifier && <span className={`${small} ml-1`}>{row.identifier}</span>}
                </th>
                {data.columns.map((c) => (
                  <td
                    key={c.id}
                    className={`${td} text-right tabular-nums ${c.id === "overdue" && row.overdue ? "text-danger-primary" : ""}`}
                  >
                    {figure(row[c.id] ?? (TIMES.has(c.id) ? null : 0), c.id)}
                  </td>
                ))}
              </tr>
            ))}
            {!data.rows.length && (
              <tr>
                <td colSpan={data.columns.length + 1} className={td}>
                  {data.rows_by === "project"
                    ? "None of your projects is counted here."
                    : "No work item matches its filters."}
                </td>
              </tr>
            )}
          </tbody>
          {data.totals && (
            <tfoot>
              <tr aria-label="All">
                <th scope="row" className={`${td} text-left text-body-xs-medium`}>
                  {data.rows_by === "project" ? "All projects" : "All work items"}
                </th>
                {data.columns.map((c) => (
                  <td key={c.id} className={`${td} text-right text-body-xs-medium tabular-nums`}>
                    {figure(data.totals?.[c.id] ?? (TIMES.has(c.id) ? null : 0), c.id)}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <Notes
        lines={[data.more > 0 && `${plural(data.more, "row")} more, with less to show, are not shown.`, ...data.notes]}
      />
    </div>
  );
}

export function ListView({
  title,
  data,
  workspaceSlug,
}: {
  title: string;
  data: TData<"list">;
  workspaceSlug: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      {data.items.length ? (
        <ul aria-label={title} className="min-h-0 flex-1 overflow-auto">
          {data.items.map((item) => (
            <li key={item.id} aria-label={`${item.key} ${item.name}`} className="border-b border-subtle py-1.5">
              <Link
                href={`/${workspaceSlug}/browse/${item.key}/`}
                className="flex gap-2 text-body-sm-regular text-primary hover:underline"
              >
                <span className="shrink-0 text-tertiary">{item.key}</span>
                <span className="truncate">{item.name}</span>
              </Link>
              <p className={small}>
                {[
                  item.state?.name,
                  item.priority !== "none" && PRIORITY_LABELS[item.priority],
                  item.assignees.length ? item.assignees.join(", ") : "Unassigned",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                {item.target_date && (
                  <span className={item.overdue ? "text-danger-primary" : undefined}>
                    {` · ${item.overdue ? "Overdue, due" : "Due"} ${renderFormattedDate(item.target_date) ?? item.target_date}`}
                  </span>
                )}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className={small}>No work item matches its filters.</p>
      )}
      {data.total > data.items.length && (
        <p className={small}>{`${fmt(data.items.length)} of ${fmt(data.total)} shown.`}</p>
      )}
    </div>
  );
}

export function LeaderboardView({ title, data }: { title: string; data: TData<"leaderboard"> }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      {data.people.length ? (
        <ol aria-label={title} className="min-h-0 flex-1 overflow-auto">
          {data.people.map((person, k) => (
            <li
              key={person.id}
              aria-label={`${person.name}: ${figure(person.value, data.measure)}`}
              className="flex items-center gap-2 border-b border-subtle py-1.5 text-body-sm-regular"
            >
              <span className="w-5 shrink-0 text-tertiary">{k + 1}</span>
              <span className="flex-1 truncate text-primary">{person.name}</span>
              <span className="text-primary tabular-nums">{figure(person.value, data.measure)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className={small}>
          {data.measure === "average_time"
            ? "None of its members has a work item completed in the period."
            : "Its projects have no members to rank."}
        </p>
      )}
      <p className={small}>
        {`${data.measure === "items" ? "Work items assigned" : `${MEASURE_WORDS[data.measure]}, of their work items`}, ${data.order === "most" ? "the most" : "the fewest"} first, among ${plural(data.population, "member")} of its projects.`}
      </p>
    </div>
  );
}

/** How the viewer's mean time stands against the team's: faster is good. */
function againstTeam(mine: number | null, team: number | null): { words: string; tone: string } {
  if (mine == null) return { words: "None of yours completed", tone: "text-tertiary" };
  if (team == null) return { words: "—", tone: "text-tertiary" };
  if (mine === team) return { words: "Same as the team", tone: "text-tertiary" };
  const faster = mine < team;
  return {
    words: `${faster ? "▼" : "▲"} ${duration(Math.abs(mine - team))} ${faster ? "faster" : "slower"}`,
    tone: toneFor(faster),
  };
}

/** Me and the team: the viewer's average time in progress beside the team's, for each stretch of days. */
export function TeamView({ title, data }: { title: string; data: TData<"team"> }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="min-h-0 flex-1 overflow-auto">
        <table aria-label={`${title}: your average time in progress and the team's`} className="w-full border-collapse">
          <thead>
            <tr>
              {["Period", "You", "Team", "You against the team"].map((h, k) => (
                <th key={h} scope="col" className={`${th} ${k ? "text-right" : ""}`}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => {
              const against = againstTeam(row.mine, row.team);
              return (
                <tr key={row.days}>
                  <th scope="row" className={`${td} font-normal text-left`}>
                    {row.label}
                  </th>
                  <td className={`${td} text-right tabular-nums`} title={`Of ${plural(row.mine_count, "work item")}`}>
                    {figure(row.mine, "average_time")}
                  </td>
                  <td className={`${td} text-right tabular-nums`} title={`Of ${plural(row.team_count, "work item")}`}>
                    {figure(row.team, "average_time")}
                  </td>
                  {/* Not `td`: its text colour would win over the tone's. */}
                  <td className={`border-b border-subtle px-2 py-1 text-right text-body-xs-regular ${against.tone}`}>
                    {against.words}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={small}>
        Average time in progress of the work items completed in each period: yours are those assigned to you, the team's
        are everyone's, yours among them.
      </p>
    </div>
  );
}

/** A mean time against another, in a cell: "▼ 2m faster", "▲ 3m slower", "Same", or a dash with nothing to compare. */
function compared(mine: number | null, other: number | null): { words: string; tone: string } {
  if (mine == null || other == null) return { words: "—", tone: "text-tertiary" };
  if (mine === other) return { words: "Same", tone: "text-tertiary" };
  const faster = mine < other;
  return {
    words: `${faster ? "▼" : "▲"} ${duration(Math.abs(mine - other))} ${faster ? "faster" : "slower"}`,
    tone: toneFor(faster),
  };
}

const PEOPLE_COLUMNS = ["Average", "Against the team", "Against themselves"];

/** Each person and the team: a row a person, with their average time in progress in each stretch of days, against
 * the team's in it and against their own in the stretch just before. */
export function PeopleView({ title, data }: { title: string; data: TData<"people"> }) {
  const cellClass = "border-b border-subtle px-2 py-1 text-right text-body-xs-regular";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      {data.people.length === 0 ? (
        <p className={small}>Nobody has a work item completed in the last {data.periods.at(-1)?.days ?? 90} days.</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table
            aria-label={`${title}: each person's average time in progress, against the team and themselves`}
            className="w-full border-collapse"
          >
            <thead>
              <tr>
                <th scope="col" rowSpan={2} className={`${th} align-bottom`}>
                  Person
                </th>
                {data.periods.map((period) => (
                  <th
                    key={period.days}
                    scope="colgroup"
                    colSpan={PEOPLE_COLUMNS.length}
                    className={`${th} border-l text-center`}
                  >
                    {period.label} · team {figure(period.team, "average_time")}
                  </th>
                ))}
              </tr>
              <tr>
                {data.periods.flatMap((period) =>
                  PEOPLE_COLUMNS.map((column, k) => (
                    <th
                      key={`${period.days}-${column}`}
                      scope="col"
                      className={`${th} text-right ${k === 0 ? "border-l" : ""}`}
                    >
                      {column}
                    </th>
                  ))
                )}
              </tr>
            </thead>
            <tbody>
              {data.people.map((person) => (
                <tr key={person.id}>
                  <th scope="row" className={`${td} font-normal text-left whitespace-nowrap`}>
                    {person.name}
                  </th>
                  {person.periods.flatMap((cell, k) => {
                    const team = compared(cell.mine, data.periods[k]?.team ?? null);
                    const self = compared(cell.mine, cell.before);
                    return [
                      <td
                        key={`${cell.days}-mine`}
                        className={`${td} border-l text-right tabular-nums`}
                        title={`Of ${plural(cell.count, "work item")}`}
                      >
                        {figure(cell.mine, "average_time")}
                      </td>,
                      <td key={`${cell.days}-team`} className={`${cellClass} ${team.tone}`}>
                        {team.words}
                      </td>,
                      <td
                        key={`${cell.days}-self`}
                        className={`${cellClass} ${self.tone}`}
                        title={
                          cell.before == null
                            ? `None completed in the ${cell.days} days before`
                            : `${duration(cell.before)} in the ${cell.days} days before`
                        }
                      >
                        {self.words}
                      </td>,
                    ];
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Notes
        lines={[
          data.more > 0 && `${plural(data.more, "person", "people")} more not shown.`,
          "Average time in progress of the work items completed in each period and assigned to the person. Against themselves: their average in the same number of days just before.",
        ]}
      />
    </div>
  );
}

/** "7 of 10" beside a bar of the share completed and its percent; a dash with nothing to complete. */
function Completion({ share }: { share: TTeamosModuleShare }) {
  if (share.percent == null) return <div className="text-right text-tertiary">—</div>;
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-layer-2" aria-hidden="true">
        <div
          className="h-full rounded-full"
          style={{ width: `${share.percent}%`, backgroundColor: groupColor("completed") }}
        />
      </div>
      <span className="w-10 text-right tabular-nums">{share.percent}%</span>
    </div>
  );
}

/** Modules by assignee: a row a module with how far it is, and under it a row for each person its work items are
 * assigned to. */
export function ModulesView({ title, data }: { title: string; data: TData<"modules"> }) {
  const number = `${td} text-right tabular-nums`;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      {data.modules.length === 0 ? (
        <p className={small}>There are no modules to show.</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table aria-label={`${title}: each module's completion, by assignee`} className="w-full border-collapse">
            <thead>
              <tr>
                <th scope="col" className={th}>
                  Module and assignee
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Completed
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Work items
                </th>
                <th scope="col" className={`${th} text-right`}>
                  Completion
                </th>
              </tr>
            </thead>
            {data.modules.map((module) => (
              <tbody key={module.id}>
                <tr className="bg-layer-1">
                  <th scope="rowgroup" className={`${td} text-left font-medium`}>
                    {module.name}
                  </th>
                  <td className={`${number} font-medium`}>{fmt(module.completed)}</td>
                  <td className={`${number} font-medium`}>{fmt(module.total)}</td>
                  <td className={`${td} font-medium`}>
                    <Completion share={module} />
                  </td>
                </tr>
                {module.people.map((person) => (
                  <tr key={person.id ?? "nobody"}>
                    <th scope="row" className={`${td} font-normal pl-6 text-left ${person.id ? "" : "text-tertiary"}`}>
                      {person.name}
                    </th>
                    <td className={number}>{fmt(person.completed)}</td>
                    <td className={number}>{fmt(person.total)}</td>
                    <td className={td}>
                      <Completion share={person} />
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      <Notes lines={[data.more > 0 && `${plural(data.more, "module")} more not shown.`, ...data.notes]} />
    </div>
  );
}
