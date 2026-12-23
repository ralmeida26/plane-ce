/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { TTeamosLinearImport, TTeamosLinearRun, TTeamosLinearStart, TTeamosLinearTeam } from "@/teamos/types";
import { TeamosAPIService } from "./api.service";

/** The Linear import of a project's settings (apps/api/plane/teamos/linear_runs.py). */
export class TeamosLinearService extends TeamosAPIService {
  private base(workspaceSlug: string, projectId: string) {
    return `/api/teamos/workspaces/${workspaceSlug}/projects/${projectId}/linear/`;
  }

  async state(workspaceSlug: string, projectId: string): Promise<TTeamosLinearImport> {
    return this.read<TTeamosLinearImport>(this.base(workspaceSlug, projectId));
  }

  /** The Linear teams the key reads. */
  async teams(workspaceSlug: string, projectId: string, key: string): Promise<{ teams: TTeamosLinearTeam[] }> {
    return this.send<{ teams: TTeamosLinearTeam[] }>("post", `${this.base(workspaceSlug, projectId)}teams/`, { key });
  }

  /** Start an import, or a preview of one: it runs in the background, and state() says how it goes. */
  async start(workspaceSlug: string, projectId: string, input: TTeamosLinearStart): Promise<{ run: TTeamosLinearRun }> {
    return this.send<{ run: TTeamosLinearRun }>("post", this.base(workspaceSlug, projectId), input);
  }
}
