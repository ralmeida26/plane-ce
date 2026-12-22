/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * "API" in Plane's project settings: the curl that makes a work item in the project, written from its templates each
 * time they are read, so it always has the fields, options and statuses the project has now (teamos/docs/api.md).
 */

import { useState } from "react";
import { observer } from "mobx-react";
import Link from "next/link";
import useSWR from "swr";
import { Badge } from "@makeplane/propel/components/badge";
import { Button } from "@makeplane/propel/components/button";
import { SelectField } from "@makeplane/propel/components/select-field";
import { API_BASE_URL } from "@plane/constants";
import { useUser } from "@/hooks/store/user";
import { copy } from "@/teamos/components/hooks/hooks";
import { PageError } from "@/teamos/components/page-error";
import { StructureTable, cell } from "@/teamos/components/structure/common";
import { templatesKey } from "@/teamos/components/templates/templates";
import { TeamosTemplatesService } from "@/teamos/services/templates.service";
import { KEY_PLACEHOLDER, curlOf } from "./curl";

const service = new TeamosTemplatesService();
const NONE = "none";
/** How often an open page reads the templates again, for a change someone else makes meanwhile. */
const REFRESH_MS = 15_000;

export const TeamosWorkItemApi = observer(function TeamosWorkItemApi({
  workspaceSlug,
  projectId,
}: {
  workspaceSlug: string;
  projectId: string;
}) {
  // The same key as the Templates page, whose changes so show here at once.
  const { data, error } = useSWR(
    workspaceSlug && projectId ? templatesKey(workspaceSlug, projectId) : null,
    () => service.list(workspaceSlug, projectId),
    { refreshInterval: REFRESH_MS }
  );
  const { data: user } = useUser();
  const [picked, setPicked] = useState<string | null>(null);

  if (error) return <PageError error={error} />;
  if (!data) return <p className="text-body-sm-regular text-tertiary">Loading the project's templates…</p>;

  const standard = data.templates.find((t) => t.is_default);
  // A picked template that has since been removed gives way to the default.
  const template = data.templates.find((t) => t.id === picked) ?? standard;
  const curl = curlOf({
    origin: API_BASE_URL || window.location.origin,
    workspaceSlug,
    data,
    template,
    reader: user?.id && user.email ? { id: user.id, email: user.email } : undefined,
    today: new Date(),
  });

  return (
    <section aria-labelledby="teamos-work-item-api" className="flex flex-col gap-6">
      <div className="flex max-w-3xl flex-col gap-1">
        <h2 id="teamos-work-item-api" className="text-body-md-medium text-primary">
          Create a work item with the API
        </h2>
        <p className="text-body-sm-regular text-secondary">
          Another system makes a work item in the {data.project.name} project ({data.project.identifier}) with this
          request. It is written from the project&apos;s templates and changes when they do. Put your own key in place
          of {KEY_PLACEHOLDER}:{" "}
          <Link href="/settings/profile/api-tokens" className="text-accent-primary hover:underline">
            Personal Access Tokens
          </Link>
          .
        </p>
      </div>

      {(data.templates.length > 1 || (data.templates.length === 1 && !standard)) && (
        <div className="max-w-sm">
          <SelectField<string>
            label="Template"
            size="md"
            value={template?.id ?? NONE}
            onValueChange={(value) => setPicked(value ?? null)}
            options={[
              ...(standard ? [] : [{ value: NONE, label: "No template" }]),
              ...data.templates.map((t) => ({ value: t.id, label: t.is_default ? `${t.name} (default)` : t.name })),
            ]}
          />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-body-sm-medium text-primary">Request</h3>
          <Button
            variant="secondary"
            size="sm"
            stretch="auto"
            label="Copy"
            aria-label="Copy the request"
            onClick={() => void copy(curl, "request")}
          />
        </div>
        <pre
          aria-label="Request"
          className="overflow-x-auto rounded-md border border-subtle bg-layer-1 p-4 font-code text-body-xs-regular text-primary"
        >
          {curl}
        </pre>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body-sm-medium text-primary">Fields</h3>
        <StructureTable
          head={["Field", "Key", "Takes"]}
          empty={template ? "This template has no fields of its own." : "Without a template there are no fields."}
        >
          {(template?.fields ?? []).map((field) => (
            <tr key={field.field_id}>
              <td className={cell}>
                <span className="flex items-center gap-2">
                  {field.label}
                  {field.required && <Badge variant="neutral" size="sm" label="Required" />}
                </span>
              </td>
              <td className={`${cell} font-code text-body-xs-regular`}>{field.key}</td>
              <td className={cell}>
                {field.type === "choice"
                  ? `One of: ${field.options.map((option) => option.label).join(", ")}`
                  : data.field_types[field.type]}
              </td>
            </tr>
          ))}
        </StructureTable>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body-sm-medium text-primary">States</h3>
        <StructureTable head={["State", "Id to send"]} empty="This project has no states.">
          {data.options.states.map((state) => (
            <tr key={state.id}>
              <td className={cell}>
                <span className="flex items-center gap-2">
                  {state.name}
                  {state.is_default && <Badge variant="neutral" size="sm" label="Default" />}
                </span>
              </td>
              <td className={`${cell} font-code text-body-xs-regular`}>{state.id}</td>
            </tr>
          ))}
        </StructureTable>
      </div>
    </section>
  );
});
