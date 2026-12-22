/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { TTeamosTemplate, TTeamosTemplateField, TTeamosTemplates } from "@/teamos/types";

/** What stands in the curl where the sender's own API key goes: the page never has a key to show. */
export const KEY_PLACEHOLDER = "YOUR_KEY";

type TPerson = { id: string; email: string };

type TCurlInput = {
  /** The installation's address, such as http://localhost. */
  origin: string;
  workspaceSlug: string;
  data: TTeamosTemplates;
  /** The template to use; none for a project (or a request) without one. */
  template: TTeamosTemplate | undefined;
  /** Whoever reads the page: the example assigns them, when they can be assigned. */
  reader: TPerson | undefined;
  today: Date;
};

const two = (value: number) => String(value).padStart(2, "0");
const isoDate = (day: Date) => `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`;

const inAWeek = (today: Date) => {
  const day = new Date(today);
  day.setDate(day.getDate() + 7);
  return isoDate(day);
};

/** A value the field takes: a choice's first option, a date, a number, or words that say what goes there. */
export function exampleOf(field: TTeamosTemplateField, today: Date): string | number {
  switch (field.type) {
    case "choice":
      return field.options[0]?.label ?? "";
    case "number":
      return 1;
    case "date":
      return inAWeek(today);
    case "datetime":
      return `${inAWeek(today)}T09:00:00Z`;
    default:
      return `Your ${field.label.toLowerCase()}`;
  }
}

/** The example's name: the template's title with each {field} filled in, as the create form fills it. */
function nameOf(template: TTeamosTemplate | undefined, values: Record<string, string | number>): string {
  const title = template?.title?.trim();
  if (!template || !title) return "Example work item";
  return title.replaceAll(/\{([^{}]+)\}/g, (whole, named: string) => {
    const wanted = named.trim().toLowerCase();
    const field = template.fields.find((f) => f.key === wanted || f.label.toLowerCase() === wanted);
    return field ? String(values[field.key]) : whole;
  });
}

/** The people the example assigns: the template's own, else whoever holds its role, else the reader. */
function assigneesOf({ data, template, reader }: TCurlInput): { ids?: string[]; emails?: string[] } {
  const inProject = new Set(data.options.people.map((person) => person.id));
  const own = (template?.assignee_ids ?? []).filter((id) => inProject.has(id));
  if (own.length) return { ids: own };
  const allowed = template?.assignee_allowed;
  if (reader?.email && inProject.has(reader.id) && (!allowed || allowed.includes(reader.id)))
    return { emails: [reader.email] };
  const holder = allowed?.find((id) => inProject.has(id));
  return holder ? { ids: [holder] } : {};
}

/** The body of a request that makes a work item with this template, with an example in every field. */
export function bodyOf(input: TCurlInput): Record<string, unknown> {
  const { data, template, today } = input;
  const values = Object.fromEntries((template?.fields ?? []).map((field) => [field.key, exampleOf(field, today)]));
  const { states } = data.options;
  const state = states.find((s) => s.id === template?.state_id) ?? states.find((s) => s.is_default) ?? states[0];
  const assignees = assigneesOf(input);
  const teamos = {
    // The project's default template applies by itself; any other is named.
    ...(template && !template.is_default && { template_id: template.id }),
    ...(assignees.emails && { assignee_emails: assignees.emails }),
    ...(template?.fields.length && { values }),
  };
  return {
    name: nameOf(template, values),
    ...(template?.description_html && { description_html: template.description_html }),
    ...(state && { state: state.id }),
    priority: template?.priority ?? "medium",
    target_date: inAWeek(today),
    ...(template?.label_ids.length && { labels: template.label_ids }),
    ...(assignees.ids && { assignees: assignees.ids }),
    ...(Object.keys(teamos).length && { teamos }),
  };
}

/** Text inside single quotes for a shell: a quote in it closes them, stands by itself, and opens them again. */
const quoted = (text: string) => `'${text.replaceAll("'", String.raw`'\''`)}'`;

/** The body as indented JSON, with a list of one on one line. A raw line break is never inside a JSON string. */
const written = (body: Record<string, unknown>) =>
  JSON.stringify(body, null, 2).replaceAll(/\[\n\s+("(?:[^"\\]|\\.)*")\n\s+\]/g, "[$1]");

/** The curl that makes a work item in the project through Plane's public API, ready to paste but for the key. */
export function curlOf(input: TCurlInput): string {
  const url = `${input.origin}/api/v1/workspaces/${input.workspaceSlug}/projects/${input.data.project.id}/work-items/`;
  return [
    `curl -sS -X POST "${url}" \\`,
    `  -H "X-API-Key: ${KEY_PLACEHOLDER}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d ${quoted(written(bodyOf(input)).replaceAll("\n", "\n  "))}`,
  ].join("\n");
}
