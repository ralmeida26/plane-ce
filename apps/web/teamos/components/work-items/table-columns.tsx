/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * The template fields as columns of a project's table of work items (Plane's spreadsheet layout), after Plane's own
 * columns. Each person ticks the ones they want in the table's column menu; the server keeps the choice. A column's
 * heading sorts the table by it, as Plane's own do: the server orders the work items (order_by teamos_field__<id>). Marked
 * lines in spreadsheet-header.tsx, issue-row.tsx and spreadsheet-columns-toggle.tsx render them. A table across
 * projects has none, since each project has its own fields.
 */

import { useParams } from "next/navigation";
import useSWR from "swr";
import { Icon } from "@makeplane/propel/components/icon";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@makeplane/propel/components/menu";
import {
  ChevronDownOutline,
  EraserOutline,
  SortAscendingOutline,
  SortDescendingOutline,
} from "@makeplane/propel/icons";
import { Row } from "@plane/blocks/layout";
import { setToast } from "@plane/blocks/toast";
import { useTranslation } from "@plane/i18n";
import type { IIssueDisplayFilterOptions, TIssueOrderByOptions } from "@plane/types";
import useLocalStorage from "@/hooks/use-local-storage";
import { toTeamosError } from "@/teamos/services/api.service";
import { TeamosWorkItemsService } from "@/teamos/services/work-items.service";
import type { TTeamosFieldColumn } from "@/teamos/types";

const service = new TeamosWorkItemsService();
const AT_ONCE = 100; // work items in one request, as the server takes them
const PREFIX = "teamos:";

export const cellKey = (workspaceSlug: string, projectId: string, issueId: string) =>
  `TEAMOS_CELLS_${workspaceSlug}_${projectId}_${issueId}`;

// ---- the rows' values, many in one request -----------------------------------------------------------------------
type TValues = Record<string, string>;
type TWaiting = { issueId: string; done: (values: TValues) => void; failed: (reason: unknown) => void };
const waiting = new Map<string, TWaiting[]>();

async function load(workspaceSlug: string, projectId: string, rows: TWaiting[]) {
  try {
    const ids = [...new Set(rows.map((row) => row.issueId))];
    const values = await service.columnValues(workspaceSlug, projectId, ids);
    rows.forEach((row) => row.done(values[row.issueId] ?? {}));
  } catch (failure) {
    rows.forEach((row) => row.failed(failure));
  }
}

/** One row's values. The rows that ask within a moment of each other (a screen of them) go in one request. */
function valuesOf(workspaceSlug: string, projectId: string, issueId: string): Promise<TValues> {
  return new Promise((done, failed) => {
    const key = `${workspaceSlug}/${projectId}`;
    const queue = waiting.get(key);
    if (queue) {
      queue.push({ issueId, done, failed });
      return;
    }
    waiting.set(key, [{ issueId, done, failed }]);
    setTimeout(() => {
      const rows = waiting.get(key) ?? [];
      waiting.delete(key);
      for (let at = 0; at < rows.length; at += AT_ONCE)
        void load(workspaceSlug, projectId, rows.slice(at, at + AT_ONCE));
    }, 30);
  });
}

// ---- the columns -------------------------------------------------------------------------------------------------
function useTableColumns() {
  const { workspaceSlug, projectId } = useParams();
  const slug = workspaceSlug?.toString() ?? "";
  const project = projectId?.toString() ?? "";
  const { data, mutate } = useSWR(
    slug && project ? `TEAMOS_TABLE_COLUMNS_${slug}_${project}` : null,
    () => service.columns(slug, project),
    { revalidateOnFocus: false }
  );
  const fields: TTeamosFieldColumn[] = data ?? [];
  return { slug, project, fields, shown: fields.filter((field) => field.shown), mutate };
}

/** The template fields in the table's column menu: what it offers, what is ticked, and a change of it. */
export function useTeamosColumnOptions() {
  const { slug, project, fields, shown, mutate } = useTableColumns();
  const keyOf = (field: TTeamosFieldColumn): `teamos:${string}` => `${PREFIX}${field.field_id}`;

  const change = async (nextKeys: string[]) => {
    const next = fields.map((field) => ({ ...field, shown: nextKeys.includes(keyOf(field)) }));
    if (next.every((field, at) => field.shown === fields[at].shown)) return;
    const ids = next.filter((field) => field.shown).map((field) => field.field_id);
    try {
      await mutate(service.showColumns(slug, project, ids), {
        optimisticData: next,
        rollbackOnError: true,
        revalidate: false,
      });
    } catch (failure) {
      setToast({ type: "error", title: "Columns not changed", message: toTeamosError(failure).message });
    }
  };

  return {
    options: fields.map((field) => ({ key: keyOf(field), label: field.label, icon: undefined })),
    selected: shown.map(keyOf),
    change: (nextKeys: string[]) => void change(nextKeys),
  };
}

// ---- a column's heading, which sorts by it -----------------------------------------------------------------------
/** The two ends of a field's order, as its menu names them: "A → Z". */
const ENDS: Record<TTeamosFieldColumn["type"], [string, string]> = {
  text: ["A", "Z"],
  choice: ["A", "Z"],
  person: ["A", "Z"],
  number: ["Low", "High"],
  date: ["Old", "New"],
  datetime: ["Old", "New"],
  checkbox: ["No", "Yes"],
};
const NO_ORDER: TIssueOrderByOptions = "-created_at";

type THeaderProps = {
  displayFilters: IIssueDisplayFilterOptions;
  handleDisplayFilterUpdate: (data: Partial<IIssueDisplayFilterOptions>) => void;
};

function HeaderCell({
  field,
  displayFilters,
  handleDisplayFilterUpdate,
}: THeaderProps & { field: TTeamosFieldColumn }) {
  const { t } = useTranslation();
  // What Plane's own headings keep, so only one column at a time shows as the sorted one.
  const { setValue: setSelectedMenuItem } = useLocalStorage("spreadsheetViewSorting", "");
  const { setValue: setActiveSortingProperty } = useLocalStorage("spreadsheetViewActiveSortingProperty", "");
  const column = `${PREFIX}${field.field_id}`;
  // The server takes this as Plane's order_by (apps/api/plane/teamos/table_columns.py, order_by_field).
  const ascending = `teamos_field__${field.field_id}` as TIssueOrderByOptions;
  const descending = `-teamos_field__${field.field_id}` as TIssueOrderByOptions;
  const current = displayFilters.order_by;
  const [first, last] = ENDS[field.type];

  const orderBy = (order: TIssueOrderByOptions) => {
    handleDisplayFilterUpdate({ order_by: order });
    setSelectedMenuItem(`${order}_${column}`);
    setActiveSortingProperty(order === NO_ORDER ? "" : column);
  };

  return (
    <th
      className="h-11 min-w-36 items-center border-r-[0.5px] border-b-[0.5px] border-subtle bg-layer-1 py-1 text-body-xs-medium nth-last-2:border-r-0"
      tabIndex={0}
    >
      <Menu>
        <MenuTrigger
          render={
            <button type="button" tabIndex={-1} className="clickable w-full">
              <Row className="flex w-full cursor-pointer items-center justify-between gap-1.5 py-2 text-body-xs-regular text-secondary hover:text-primary">
                <span className="truncate">{field.label}</span>
                <div className="ml-3 flex items-center">
                  {current === ascending && <SortDescendingOutline className="h-3 w-3" />}
                  {current === descending && <SortAscendingOutline className="h-3 w-3" />}
                  <ChevronDownOutline className="h-3 w-3" aria-hidden="true" />
                </div>
              </Row>
            </button>
          }
        />
        <MenuContent side="bottom" align="start">
          <MenuItem
            icon={<Icon icon={SortDescendingOutline} />}
            label={`${first} → ${last}`}
            selected={current === ascending}
            onClick={() => orderBy(ascending)}
          />
          <MenuItem
            icon={<Icon icon={SortAscendingOutline} />}
            label={`${last} → ${first}`}
            selected={current === descending}
            onClick={() => orderBy(descending)}
          />
          {(current === ascending || current === descending) && (
            <MenuItem
              icon={<Icon icon={EraserOutline} />}
              label={t("common.actions.clear_sorting")}
              onClick={() => orderBy(NO_ORDER)}
            />
          )}
        </MenuContent>
      </Menu>
    </th>
  );
}

export function TeamosHeaderCells(props: THeaderProps) {
  const { shown } = useTableColumns();
  return (
    <>
      {shown.map((field) => (
        <HeaderCell key={field.field_id} field={field} {...props} />
      ))}
    </>
  );
}

export function TeamosFieldCells({ issueId }: { issueId: string }) {
  const { slug, project, shown } = useTableColumns();
  const { data } = useSWR(
    shown.length > 0 ? cellKey(slug, project, issueId) : null,
    () => valuesOf(slug, project, issueId),
    { revalidateOnFocus: false }
  );
  return (
    <>
      {shown.map((field) => {
        const text = data?.[field.field_id] ?? "";
        return (
          <td
            key={field.field_id}
            tabIndex={0}
            className="h-11 max-w-72 min-w-36 border-r-[0.5px] border-subtle text-body-xs-regular nth-last-2:border-r-0"
          >
            <Row className="flex h-11 w-full items-center border-b-[0.5px] border-subtle group-[.selected-issue-row]:bg-accent-primary/5 hover:bg-layer-transparent-hover group-[.selected-issue-row]:hover:bg-accent-primary/10">
              <span className="truncate" title={text || undefined}>
                {text}
              </span>
            </Row>
          </td>
        );
      })}
    </>
  );
}
