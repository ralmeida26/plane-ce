/**
 * Copyright (c) 2026-present Axxion and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * What God mode's setup form says when it was sent back (apps/api/plane/teamos/instance_setup.py). The server sends
 * only a code, `teamos_refusal`, so a link cannot put words of its own on this page. The words name no setting and no
 * address: the person at the form cannot change either. A setting that is not an address is in the api's log.
 */
const INVALID_ADDRESS = "Invalid address. Please contact your admin.";
const WORDS: Record<string, string> = {
  not_admin_email: INVALID_ADDRESS,
  bad_admin_email: INVALID_ADDRESS,
  no_setup_code: "Send yourself a code and type it in: none was sent to this address, or it has expired.",
  wrong_setup_code: "That code is not the one emailed. Check it, or send a new code.",
  setup_code_tries: "Too many wrong codes: send yourself a new one.",
};

/** The words for the code in the address, or undefined. */
export const setupRefusal = (code: string | null | undefined): string | undefined =>
  code && Object.hasOwn(WORDS, code) ? WORDS[code] : undefined;
