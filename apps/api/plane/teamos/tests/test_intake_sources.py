# Copyright (c) 2026-present Axxion and contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Reading an outside source (intake_sources.py): a delivery's signature, and a source's answer."""

import base64
import hashlib
import hmac
from types import SimpleNamespace

from plane.teamos import intake_sources

KEY = "signing-key-for-tests"
BODY = b'{"alert": "disk"}'


def hook(monkeypatch, encoding="hex"):
    monkeypatch.setattr(intake_sources, "signing_key_of", lambda _hook: KEY)
    scheme = {"header": "X-Signature", "prefix": "sha256=", "encoding": encoding}
    return SimpleNamespace(signature=scheme, adapter="")


def signature(body=BODY):
    return "sha256=" + hmac.new(KEY.encode(), body, hashlib.sha256).hexdigest()


class TestSignature:
    def test_a_valid_one_passes(self, monkeypatch):
        assert intake_sources.signature_ok(hook(monkeypatch), BODY, {"X-Signature": signature()})

    def test_a_wrong_one_fails(self, monkeypatch):
        assert not intake_sources.signature_ok(hook(monkeypatch), BODY, {"X-Signature": signature(b"other")})

    def test_one_with_characters_beyond_ascii_fails_without_an_error(self, monkeypatch):
        """compare_digest raises TypeError on such a str: the delivery would get a 500, not a refusal."""
        assert not intake_sources.signature_ok(hook(monkeypatch), BODY, {"X-Signature": "sha256=caf\u00e9"})

    def test_base64(self, monkeypatch):
        digest = base64.b64encode(hmac.new(KEY.encode(), BODY, hashlib.sha256).digest()).decode()
        assert intake_sources.signature_ok(hook(monkeypatch, "base64"), BODY, {"X-Signature": "sha256=" + digest})
