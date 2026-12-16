/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useState } from "react";
import useSWR from "swr";
import { API_BASE_URL } from "@plane/constants";
import { Button } from "@makeplane/propel/components/button";
import { InputField } from "@makeplane/propel/components/input-field";

const URL = `${API_BASE_URL}/api/teamos/instances/setup-code/`;

async function ask<T>(body?: unknown): Promise<T> {
  const response = await fetch(
    URL,
    body === undefined
      ? { credentials: "include" }
      : {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
  );
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const said = data && typeof data === "object" && "error" in data ? data.error : null;
    throw new Error(typeof said === "string" && said ? said : `${response.status}: ${response.statusText}`);
  }
  return data as T;
}

/**
 * The code God mode's setup form asks for when TEAMOS_ADMIN_EMAIL is set (apps/api/plane/teamos/instance_setup.py):
 * "Send code" emails six digits to the address typed above, and the field sends them with the form as teamos_code.
 * Nothing shows when the installation does not ask for a code.
 */
export function TeamosSetupCode({ email }: { email: string }) {
  const { data } = useSWR("TEAMOS_SETUP_CODE", () => ask<{ required: boolean }>(), { revalidateOnFocus: false });
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data?.required) return null;

  const send = () => {
    setBusy(true);
    setError(null);
    void ask<{ sent_to: string; minutes: number }>({ email })
      .then((answer) => setSentTo(`${answer.sent_to}. It lasts ${answer.minutes} minutes.`))
      .catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))
      .finally(() => setBusy(false));
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <InputField
            size="xl"
            id="teamos_code"
            name="teamos_code"
            type="text"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="123456"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            orientation="vertical"
            label="Code from your email"
            required
          />
        </div>
        <Button
          variant="secondary"
          size="lg"
          stretch="auto"
          type="button"
          loading={busy}
          disabled={!email.trim()}
          onClick={send}
          label={sentTo ? "Send again" : "Send code"}
        />
      </div>
      {sentTo && !error && <p className="text-body-xs-regular text-secondary">A code was sent to {sentTo}</p>}
      {error && (
        <p role="alert" className="text-body-xs-regular text-danger-primary">
          {error}
        </p>
      )}
      {!sentTo && !error && (
        <p className="text-body-xs-regular text-secondary">
          This installation checks the address first: send yourself a code and type it here.
        </p>
      )}
    </div>
  );
}
