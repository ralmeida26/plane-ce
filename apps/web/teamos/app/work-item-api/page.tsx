/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { observer } from "mobx-react";
import { useParams } from "react-router";
import { CodeOutline } from "@makeplane/propel/icons";
import { Breadcrumbs } from "@plane/blocks/breadcrumb";
import { BreadcrumbLink } from "@/components/common/breadcrumb-link";
import { PageHead } from "@/components/core/page-title";
import { SettingsContentWrapper } from "@/components/settings/content-wrapper";
import { SettingsPageHeader } from "@/components/settings/page-header";
import { useProject } from "@/hooks/store/use-project";
import { TeamosWorkItemApi } from "@/teamos/components/work-item-api/work-item-api";

/**
 * /:workspaceSlug/settings/projects/:projectId/api: the request that makes a work item in the project through the
 * public API, inside Plane's project settings (teamos/routes.ts nests it in Plane's own layouts). Every member of
 * the project reads it, as they read its templates.
 */
function WorkItemApiSettingsPage() {
  const { workspaceSlug, projectId } = useParams();
  const { currentProjectDetails } = useProject();
  const header = (
    <SettingsPageHeader
      leftItem={
        <Breadcrumbs>
          <Breadcrumbs.Item
            component={<BreadcrumbLink label="API" icon={<CodeOutline className="size-4 text-tertiary" />} />}
          />
        </Breadcrumbs>
      }
    />
  );
  return (
    <SettingsContentWrapper header={header}>
      <PageHead title={currentProjectDetails?.name ? `${currentProjectDetails.name} - API` : undefined} />
      <TeamosWorkItemApi workspaceSlug={workspaceSlug ?? ""} projectId={projectId ?? ""} />
    </SettingsContentWrapper>
  );
}

export default observer(WorkItemApiSettingsPage);
