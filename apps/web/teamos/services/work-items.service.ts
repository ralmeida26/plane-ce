/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { TTeamosFieldColumn, TTeamosWorkItemField } from "@/teamos/types";
import { TeamosAPIService } from "./api.service";

/** A work item's template fields (apps/api/plane/teamos/work_items.py). */
export class TeamosWorkItemsService extends TeamosAPIService {
  private url(workspaceSlug: string, projectId: string, issueId: string) {
    return `/api/teamos/workspaces/${workspaceSlug}/projects/${projectId}/work-items/${issueId}/fields/`;
  }

  async fields(workspaceSlug: string, projectId: string, issueId: string): Promise<TTeamosWorkItemField[]> {
    const answer = await this.read<{ fields: TTeamosWorkItemField[] }>(this.url(workspaceSlug, projectId, issueId));
    return answer.fields;
  }

  async change(
    workspaceSlug: string,
    projectId: string,
    issueId: string,
    values: Record<string, string | boolean | null>
  ): Promise<TTeamosWorkItemField[]> {
    const answer = await this.send<{ fields: TTeamosWorkItemField[] }>(
      "patch",
      this.url(workspaceSlug, projectId, issueId),
      { values }
    );
    return answer.fields;
  }

  // The template fields as columns of the table (apps/api/plane/teamos/table_columns.py).
  private columnsUrl(workspaceSlug: string, projectId: string) {
    return `/api/teamos/workspaces/${workspaceSlug}/projects/${projectId}/table-columns/`;
  }

  async columns(workspaceSlug: string, projectId: string): Promise<TTeamosFieldColumn[]> {
    const answer = await this.read<{ fields: TTeamosFieldColumn[] }>(this.columnsUrl(workspaceSlug, projectId));
    return answer.fields;
  }

  async showColumns(workspaceSlug: string, projectId: string, shown: string[]): Promise<TTeamosFieldColumn[]> {
    const answer = await this.send<{ fields: TTeamosFieldColumn[] }>("put", this.columnsUrl(workspaceSlug, projectId), {
      shown,
    });
    return answer.fields;
  }

  /** {work item id: {field id: text}}, for at most 100 work items. */
  async columnValues(
    workspaceSlug: string,
    projectId: string,
    issueIds: string[]
  ): Promise<Record<string, Record<string, string>>> {
    const answer = await this.read<{ values: Record<string, Record<string, string>> }>(
      `${this.columnsUrl(workspaceSlug, projectId)}values/`,
      { work_items: issueIds.join(",") }
    );
    return answer.values;
  }
}
