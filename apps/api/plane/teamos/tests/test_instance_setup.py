# Copyright (c) 2026-present Axxion and contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Only the address in TEAMOS_ADMIN_EMAIL sets up God mode on a new installation, and only with the code emailed to
it (instance_setup.py), through the marked lines in Plane's setup view (InstanceAdminSignUpEndpoint)."""

import re
import uuid
from urllib.parse import parse_qs, urlparse

import pytest
from django.core import mail
from django.core.cache import cache
from django.test import Client
from django.utils import timezone

from plane.db.models import User
from plane.license.models import Instance, InstanceAdmin
from plane.teamos import instance_setup

SETUP = "/api/instances/admins/sign-up/"
FORM = {
    "email": "Owner@Example.com",
    "password": "a-Long-and-strong-passphrase-42",
    "first_name": "Olive",
    "last_name": "Owner",
    "company_name": "Harbour",
}


CODE = "/api/teamos/instances/setup-code/"


@pytest.fixture(autouse=True)
def no_codes(monkeypatch):
    """No code kept from another test, nor Plane's count of setup forms sent (10 a minute), and mail settings as
    plane.env gives them."""
    cache.delete_many([instance_setup.CODE_KEY, instance_setup.SENDS_KEY])
    cache.delete_pattern("throttle_authentication_*")
    monkeypatch.setenv("EMAIL_HOST", "smtp.example.com")
    yield
    cache.delete_many([instance_setup.CODE_KEY, instance_setup.SENDS_KEY])


def ask_code(email="owner@example.com"):
    return Client().post(CODE, {"email": email}, content_type="application/json")


def emailed_code():
    return re.search(r"\b(\d{6})\b", mail.outbox[-1].subject).group(1)


@pytest.fixture
def new_installation(db):
    """An installation nobody has set up yet."""
    Instance.objects.all().delete()
    return Instance.objects.create(
        instance_name="New",
        instance_id=str(uuid.uuid4()),
        current_version="1.5.0",
        domain="http://localhost",
        last_checked_at=timezone.now(),
        is_setup_done=False,
    )


def send(form):
    client = Client(HTTP_USER_AGENT="Mozilla/5.0")
    answer = client.post(SETUP, form, follow=False)
    assert answer.status_code == 302
    return {key: values[0] for key, values in parse_qs(urlparse(answer.url).query).items()}


@pytest.mark.django_db
class TestSetup:
    def test_another_address_is_sent_back_with_the_reason_and_what_was_typed(self, new_installation, monkeypatch):
        monkeypatch.setenv(instance_setup.VARIABLE, " owner@example.com ")
        query = send({**FORM, "email": "someone@example.com"})
        assert query["teamos_refusal"] == instance_setup.NOT_THIS_ADDRESS
        assert query["error_message"] == "INVALID_ADMIN_EMAIL"
        assert query["email"] == "someone@example.com"
        assert query["first_name"] == "Olive" and query["company_name"] == "Harbour"
        assert "password" not in query
        assert "owner@example.com" not in str(query)
        assert not InstanceAdmin.objects.exists()
        assert not User.objects.filter(email="someone@example.com").exists()

    def test_the_address_set_becomes_the_instance_admin_with_its_code(self, new_installation, monkeypatch):
        monkeypatch.setenv(instance_setup.VARIABLE, "owner@example.com")
        assert ask_code().status_code == 200
        assert mail.outbox[-1].to == ["owner@example.com"]
        query = send({**FORM, "teamos_code": emailed_code()})
        assert "teamos_refusal" not in query and "error_code" not in query
        assert InstanceAdmin.objects.get().user.email == "owner@example.com"

    def test_unset_anyone_may_as_in_plane(self, new_installation, monkeypatch):
        monkeypatch.delenv(instance_setup.VARIABLE, raising=False)
        send({**FORM, "email": "first@example.com"})
        assert InstanceAdmin.objects.get().user.email == "first@example.com"

    def test_a_setting_that_is_not_an_address_lets_nobody_and_is_logged(self, new_installation, monkeypatch, caplog):
        monkeypatch.setenv(instance_setup.VARIABLE, "not an address")
        assert send(FORM)["teamos_refusal"] == instance_setup.BAD_SETTING
        assert not InstanceAdmin.objects.exists()
        assert "TEAMOS_ADMIN_EMAIL is not an email address" in caplog.text

    def test_a_malformed_address_keeps_plane_s_own_refusal(self, new_installation, monkeypatch):
        monkeypatch.setenv(instance_setup.VARIABLE, "owner@example.com")
        query = send({**FORM, "email": "not-an-email"})
        assert query["error_message"] == "INVALID_ADMIN_EMAIL"
        assert "teamos_refusal" not in query


@pytest.mark.django_db
class TestSetupCode:
    @pytest.fixture(autouse=True)
    def owner_set(self, new_installation, monkeypatch):
        monkeypatch.setenv(instance_setup.VARIABLE, "owner@example.com")

    def test_the_form_asks_for_a_code_only_when_the_address_is_set(self, monkeypatch):
        assert Client().get(CODE).json() == {"required": True}
        monkeypatch.delenv(instance_setup.VARIABLE)
        assert Client().get(CODE).json() == {"required": False}

    def test_without_a_code_the_setup_is_sent_back(self):
        assert send(FORM)["teamos_refusal"] == instance_setup.NO_CODE
        assert not InstanceAdmin.objects.exists()

    def test_a_wrong_code_is_sent_back_and_five_discard_it(self):
        ask_code()
        right = emailed_code()
        wrong = "000000" if right != "000000" else "111111"
        for _ in range(instance_setup.TRIES - 1):
            assert send({**FORM, "teamos_code": wrong})["teamos_refusal"] == instance_setup.WRONG_CODE
        assert send({**FORM, "teamos_code": wrong})["teamos_refusal"] == instance_setup.TOO_MANY_TRIES
        assert send({**FORM, "teamos_code": right})["teamos_refusal"] == instance_setup.TOO_MANY_TRIES
        assert not InstanceAdmin.objects.exists()

    def test_only_the_address_set_is_sent_a_code(self):
        answer = ask_code("someone@example.com")
        assert answer.status_code == 403
        assert answer.json()["error"] == "Invalid address. Please contact your admin."
        assert not mail.outbox

    def test_the_cache_keeps_no_code(self):
        ask_code()
        assert emailed_code() not in str(cache.get(instance_setup.CODE_KEY))

    def test_a_new_code_waits_a_minute(self):
        assert ask_code().status_code == 200
        assert ask_code().status_code == 429
        assert len(mail.outbox) == 1

    def test_no_mail_settings_says_so(self, monkeypatch, caplog):
        monkeypatch.setenv("EMAIL_HOST", "")
        answer = ask_code()
        assert answer.status_code == 503
        assert answer.json()["error"].startswith("This server cannot send email yet")
        assert "EMAIL_HOST" in caplog.text

    def test_once_set_up_no_code_is_sent(self):
        ask_code()
        send({**FORM, "teamos_code": emailed_code()})
        cache.delete(instance_setup.CODE_KEY)
        assert ask_code().status_code == 409
        assert Client().get(CODE).json() == {"required": False}
