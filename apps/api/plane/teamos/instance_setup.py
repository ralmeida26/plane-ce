# Copyright (c) 2026-present Axxion and contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Who may set up God mode on a new installation: the address in TEAMOS_ADMIN_EMAIL (plane.env), when it is set,
and only once they have entered a code emailed to it (ADR 0018).

Plane makes whoever first sends God mode's setup form (/god-mode/) the instance admin. On a server others can reach,
anyone who opens it before the owner does takes the installation. With TEAMOS_ADMIN_EMAIL set, a marked line in
Plane's setup view (InstanceAdminSignUpEndpoint) sends any other address back to the form, which says "Invalid
address. Please contact your admin." (apps/admin/teamos/setup-refusal.ts). Left empty, Plane's own way stays. Once
an instance admin exists, Plane refuses the form anyway, so the setting no longer matters, and changing it changes
nothing.

With the setting set, the form also asks for a code: "Send code" (SetupCode, POST /api/teamos/instances/setup-code/)
emails six digits to the address, which the form sends as teamos_code. Only the address set may ask for one; a code
lasts CODE_MINUTES, a new one may be asked for after RESEND_SECONDS and at most SENDS_PER_HOUR times an hour, and
TRIES wrong codes discard it. Only a keyed hash of the code is kept, in Plane's cache (Redis), never the code. The mail
goes with Plane's own mail settings (God mode › Email), which on a new installation come from EMAIL_HOST and the rest
in plane.env the first time Plane starts (manage.py configure_instance): without them no code can be sent, so nobody
can set up God mode, and the api's log says why.

The redirect carries only a code (teamos_refusal); the form has the words, so a link cannot put text of its own on
God mode's page. Neither the setting's name nor its address is shown there. A setting that is not an address lets
nobody set it up, and says so in the api's log, for whoever runs the installation.
"""

import hashlib
import hmac
import logging
import os
import secrets
import time
from urllib.parse import urlencode, urljoin

from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.core.mail import EmailMultiAlternatives, get_connection
from django.core.validators import validate_email
from django.http import HttpResponseRedirect
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .errors import TeamosError
from .plane import (
    AUTHENTICATION_ERROR_CODES,
    AuthenticationException,
    Instance,
    InstanceAdmin,
    auth_base_host,
    get_email_configuration,
    log_exception,
)
from .views import TeamosView

VARIABLE = "TEAMOS_ADMIN_EMAIL"
NOT_THIS_ADDRESS = "not_admin_email"
BAD_SETTING = "bad_admin_email"
NO_CODE = "no_setup_code"
WRONG_CODE = "wrong_setup_code"
TOO_MANY_TRIES = "setup_code_tries"

CODE_MINUTES = 10
RESEND_SECONDS = 60
SENDS_PER_HOUR = 5
TRIES = 5
CODE_KEY = "teamos:setup-code"
SENDS_KEY = "teamos:setup-code:sends"
# The same words as the form's for NOT_THIS_ADDRESS (apps/admin/teamos/setup-refusal.ts).
INVALID_ADDRESS = "Invalid address. Please contact your admin."

log = logging.getLogger("plane.teamos")


def admin_email():
    """The address in TEAMOS_ADMIN_EMAIL, in lower case, or None when it is not set."""
    return os.environ.get(VARIABLE, "").strip().lower() or None


def refusal_code(email):
    """Why this address may not set up God mode (NOT_THIS_ADDRESS or BAD_SETTING), or None when it may."""
    wanted = admin_email()
    if wanted is None:
        return None
    try:
        validate_email(wanted)
    except ValidationError:
        log.warning("%s is not an email address: nobody can set up God mode until it is corrected.", VARIABLE)
        return BAD_SETTING
    return None if (email or "").strip().lower() == wanted else NOT_THIS_ADDRESS


def keyed(email, code):
    """What is kept of a code: a hash keyed with the installation's secret, so the cache never holds the code."""
    return hmac.new(settings.SECRET_KEY.encode(), f"{email}:{code}".encode(), hashlib.sha256).hexdigest()


def code_refusal(email, typed):
    """Why the code typed is not the one sent to this address (NO_CODE, WRONG_CODE, TOO_MANY_TRIES), or None."""
    kept = cache.get(CODE_KEY)
    if not kept or kept["email"] != email:
        return NO_CODE
    if kept["tries"] >= TRIES:
        return TOO_MANY_TRIES
    if hmac.compare_digest(kept["hash"], keyed(email, (typed or "").strip())):
        return None
    kept["tries"] += 1
    left = max(1, int(kept["expires"] - time.time()))
    cache.set(CODE_KEY, kept, timeout=left)
    return TOO_MANY_TRIES if kept["tries"] >= TRIES else WRONG_CODE


def refuse(request, email):
    """For Plane's setup view: back to the form with what was typed (but the password) and the reason, or None.
    The address must be the one set, and then the code emailed to it must be the one typed (teamos_code)."""
    code = refusal_code(email)
    if code is None and admin_email() is not None:
        code = code_refusal((email or "").strip().lower(), request.POST.get("teamos_code"))
    if code is None:
        return None
    exc = AuthenticationException(
        error_code=AUTHENTICATION_ERROR_CODES["INVALID_ADMIN_EMAIL"],
        error_message="INVALID_ADMIN_EMAIL",
        payload={
            "email": email,
            "first_name": request.POST.get("first_name", ""),
            "last_name": request.POST.get("last_name", ""),
            "company_name": request.POST.get("company_name", ""),
            "is_telemetry_enabled": request.POST.get("is_telemetry_enabled", True),
            "teamos_refusal": code,
        },
    )
    return HttpResponseRedirect(
        urljoin(auth_base_host(request=request, is_admin=True), "?" + urlencode(exc.get_error_dict()))
    )


def set_up():
    return Instance.objects.filter(is_setup_done=True).exists() or InstanceAdmin.objects.exists()


def send_code(email, code):
    """Email the code with Plane's mail settings; False when there are none (and the log says so)."""
    host, user, password, port, use_tls, use_ssl, sender = get_email_configuration()
    if not host:
        log.warning("No mail settings (EMAIL_HOST in plane.env): no code can be sent, so God mode cannot be set up.")
        return False
    connection = get_connection(
        host=host,
        port=int(port),
        username=user,
        password=password,
        use_tls=use_tls == "1",
        use_ssl=use_ssl == "1",
    )
    text = (
        f"Your code to set up God mode is {code}.\n\n"
        f"Type it in the setup form within {CODE_MINUTES} minutes. If you did not ask for it, someone has opened the "
        "setup of your installation: nobody can finish it without this code."
    )
    message = EmailMultiAlternatives(
        subject=f"Your code to set up God mode: {code}", body=text, from_email=sender, to=[email], connection=connection
    )
    message.send()
    return True


class SetupCode(TeamosView):
    """GET /api/teamos/instances/setup-code/: {"required": whether the setup form asks for a code}.
    POST {"email"}: email a code to the address set in TEAMOS_ADMIN_EMAIL, before God mode is set up. No session:
    nobody is signed in yet."""

    authentication_classes = []
    permission_classes = [AllowAny]

    def get(self, request):
        return Response({"required": admin_email() is not None and not set_up()})

    def post(self, request):
        if set_up():
            raise TeamosError("God mode is already set up: sign in instead.", code="conflict", status=409)
        if admin_email() is None:
            raise TeamosError("This installation does not ask for a code.", code="invalid", status=400)
        email = str(request.data.get("email") or "").strip().lower()
        if refusal_code(email) is not None:
            raise TeamosError(INVALID_ADDRESS, code="not_allowed", status=403, fields={"email": INVALID_ADDRESS})
        kept = cache.get(CODE_KEY)
        if kept and time.time() - kept["sent"] < RESEND_SECONDS:
            message = "A code was sent less than a minute ago: check the inbox, or wait a minute to send another."
            raise TeamosError(message, code="throttled", status=429)
        sends = cache.get(SENDS_KEY, 0)
        if sends >= SENDS_PER_HOUR:
            raise TeamosError("Too many codes sent this hour: try again later.", code="throttled", status=429)
        code = f"{secrets.randbelow(10**6):06d}"
        try:
            sent = send_code(email, code)
        except Exception as exc:  # the mail server's own failure
            log_exception(exc)
            sent = None
        if not sent:
            message = (
                "This server cannot send email yet, so the code could not be sent. Please contact your admin."
                if sent is False
                else "The code could not be sent. Please contact your admin."
            )
            raise TeamosError(message, code="mail", status=503)
        now = time.time()
        cache.set(SENDS_KEY, sends + 1, timeout=3600)
        cache.set(
            CODE_KEY,
            {"email": email, "hash": keyed(email, code), "tries": 0, "sent": now, "expires": now + CODE_MINUTES * 60},
            timeout=CODE_MINUTES * 60,
        )
        return Response({"sent_to": email, "minutes": CODE_MINUTES}, status=status.HTTP_200_OK)
