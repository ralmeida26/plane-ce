/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import Link from "next/link";
import useSWR from "swr";
import { renderFormattedDate } from "@plane/utils";
import { dashboardsService } from "@/teamos/services/dashboards.service";
import { Detail } from "./goal-progress";

/** Which figure of a widget was clicked: a bar's id, or a point's place on a line; nothing for a number. */
export type TElement = { bar?: string; point?: string };
/** Opens the work items behind a figure, in a dialog with this title. */
export type TOpenItems = (element: TElement, title: string) => void;

const small = "text-body-xs-regular text-tertiary";

/** The dialog a click on a number, a bar or a point of a line opens: the work items that figure counts
 * (widget_items.py), for the person looking, each a link to the work item. */
export function WorkItemsBehind({
  workspaceSlug,
  dashboardId,
  widgetId,
  look,
  element,
  title,
  onClose,
}: {
  workspaceSlug: string;
  dashboardId: string;
  widgetId: string;
  look: Record<string, string>;
  element: TElement;
  title: string;
  onClose: () => void;
}) {
  const { data, error } = useSWR(
    `TEAMOS_WIDGET_ITEMS_${widgetId}_${JSON.stringify(look)}_${JSON.stringify(element)}`,
    () => dashboardsService.widgetItems(workspaceSlug, dashboardId, widgetId, { ...look, ...element })
  );
  return (
    <Detail title={title} onClose={onClose}>
      {error ? (
        <p role="alert" className="text-body-sm-regular text-danger-primary">
          The work items could not be listed: {(error as Error).message}
        </p>
      ) : !data ? (
        <p className="text-body-sm-regular text-tertiary">Listing…</p>
      ) : (
        data.groups.map((group) => (
          <section key={group.id} aria-label={group.label} className="flex flex-col">
            <h3 className="text-body-sm-semibold text-primary">
              {group.label} · {group.total}
            </h3>
            {group.total === 0 && <p className={small}>No work item.</p>}
            <ul className="flex flex-col">
              {group.work_items.map((item) => (
                <li key={item.id} className="border-b border-subtle py-1.5">
                  <Link
                    href={`/${workspaceSlug}/browse/${item.key}/`}
                    className="flex gap-2 text-body-sm-regular text-primary hover:underline"
                  >
                    <span className="shrink-0 text-tertiary">{item.key}</span>
                    <span className="truncate">{item.name}</span>
                  </Link>
                  <p className={small}>
                    {[
                      item.state,
                      item.assignees.length ? item.assignees.join(", ") : "Unassigned",
                      item.completed
                        ? `completed ${renderFormattedDate(item.completed) ?? item.completed}`
                        : `created ${renderFormattedDate(item.created) ?? item.created}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </li>
              ))}
            </ul>
            {group.more > 0 && (
              <p className={small}>{`The ${group.work_items.length} newest of ${group.total} are shown.`}</p>
            )}
          </section>
        ))
      )}
    </Detail>
  );
}
