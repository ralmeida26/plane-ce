/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Control, FieldErrors } from "react-hook-form";
import { Controller } from "react-hook-form";
import { InputField } from "@makeplane/propel/components/input-field";

/** The name of whom one row of Plane's invite form invites, which the form sends beside the address and role. */
export type TTeamosInviteName = { first_name?: string; last_name?: string };

type TRow = { email: string; role: number } & TTeamosInviteName;
type TForm = { emails: TRow[] };

const LENGTH = 255;

/**
 * First and last name under each address of Plane's invite form (ADR 0022). The account set up from the invitation
 * link takes them, so the invited person is not asked for a name. The first name is required, as the server says.
 */
export function TeamosInviteNameFields<T extends TForm>({
  index,
  control,
  errors,
}: {
  index: number;
  control: Control<T>;
  errors?: FieldErrors<T>;
}) {
  const form = control as unknown as Control<TForm>;
  const rowErrors = (errors as FieldErrors<TForm> | undefined)?.emails?.[index];
  return (
    <div className="mt-2 grid grid-cols-2 gap-2">
      <Controller
        control={form}
        name={`emails.${index}.first_name`}
        rules={{
          validate: (value) => (value ?? "").trim() !== "" || "Type their first name.",
          maxLength: { value: LENGTH, message: `Keep the name to ${LENGTH} characters.` },
        }}
        render={({ field: { value, onChange, ref } }) => (
          <InputField
            ref={ref}
            size="md"
            orientation="vertical"
            name={`emails.${index}.first_name`}
            label="First name"
            required
            value={value ?? ""}
            onChange={(event) => onChange(event.target.value)}
            error={rowErrors?.first_name?.message}
          />
        )}
      />
      <Controller
        control={form}
        name={`emails.${index}.last_name`}
        rules={{ maxLength: { value: LENGTH, message: `Keep the name to ${LENGTH} characters.` } }}
        render={({ field: { value, onChange, ref } }) => (
          <InputField
            ref={ref}
            size="md"
            orientation="vertical"
            name={`emails.${index}.last_name`}
            label="Last name"
            value={value ?? ""}
            onChange={(event) => onChange(event.target.value)}
            error={rowErrors?.last_name?.message}
          />
        )}
      />
    </div>
  );
}
