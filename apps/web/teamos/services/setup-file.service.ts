/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { TTeamosSetupFile, TTeamosSetupResult } from "@/teamos/types";
import { TeamosAPIService } from "./api.service";

/** A page's Export and Import (apps/api/plane/teamos/setup_file.py): what the page shows as a JSON file, and
 * such a file added back. */
export class TeamosSetupFileService extends TeamosAPIService {
  private base(workspaceSlug: string) {
    return `/api/teamos/workspaces/${workspaceSlug}/`;
  }

  /** A project's templates ("templates") or hooks ("hooks"), with the fields and templates they need. */
  async ofProject(workspaceSlug: string, projectId: string, part: "templates" | "hooks"): Promise<TTeamosSetupFile> {
    return this.read<TTeamosSetupFile>(`${this.base(workspaceSlug)}projects/${projectId}/${part}/file/`);
  }

  /** The file's templates or hooks, added to this project. */
  async intoProject(
    workspaceSlug: string,
    projectId: string,
    part: "templates" | "hooks",
    file: TTeamosSetupFile
  ): Promise<TTeamosSetupResult> {
    return this.send<TTeamosSetupResult>(
      "post",
      `${this.base(workspaceSlug)}projects/${projectId}/${part}/file/`,
      file
    );
  }

  /** The org structure ("structure": departments, levels and roles, no person) or the goals ("kpis": company
   * goals, department goals and every quarter's goals of a role, no mark). */
  async ofWorkspace(workspaceSlug: string, part: "structure" | "kpis"): Promise<TTeamosSetupFile> {
    return this.read<TTeamosSetupFile>(`${this.base(workspaceSlug)}${part}/file/`);
  }

  async intoWorkspace(
    workspaceSlug: string,
    part: "structure" | "kpis",
    file: TTeamosSetupFile
  ): Promise<TTeamosSetupResult> {
    return this.send<TTeamosSetupResult>("post", `${this.base(workspaceSlug)}${part}/file/`, file);
  }

  async ofDashboard(workspaceSlug: string, dashboardId: string): Promise<TTeamosSetupFile> {
    return this.read<TTeamosSetupFile>(`${this.base(workspaceSlug)}dashboards/${dashboardId}/file/`);
  }

  /** The file's dashboards, added as the person's own. */
  async dashboards(workspaceSlug: string, file: TTeamosSetupFile): Promise<TTeamosSetupResult> {
    return this.send<TTeamosSetupResult>("post", `${this.base(workspaceSlug)}dashboards/file/`, file);
  }
}

export const setupFileService = new TeamosSetupFileService();
