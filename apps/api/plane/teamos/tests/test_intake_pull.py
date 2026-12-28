# Copyright (c) 2026-present Axxion and contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""A hook's pulls (intake_pull.py): "Pull now" reads what changed in the source since the last pull, and a pull
from the start reads every record again, which makes what is missing and updates the rest."""

import pytest

from plane.db.models import Issue, ProjectMember
from plane.teamos import intake_sources
from plane.teamos.models import Audit, FieldValue, IntakeHook

from .harbour import client_for
from .test_intake_hooks import ALERT, MAPPING, again, assigned, made, url

SOURCE = "https://alerts.example.com/open?since={$since}"
# The owner is kept in a field too, so someone who cannot be assigned is left out instead of refusing the record.
KEEPS = {**MAPPING, "fields": {**MAPPING["fields"], "workshop_name": "{alert.owner}"}}


@pytest.fixture
def source(monkeypatch):
    """The source's records, and what it was asked. As a source that takes {$since} does, it gives every record
    to a pull that names no time, and nothing to one that does: nothing changed there since."""
    there = {"records": [ALERT, again(ALERT, id="A-18", title="Fan failing on web-2")], "asked": []}

    def fetch_json(method, address, headers, body=None):
        there["asked"].append(address)
        return {"alerts": there["records"] if address.endswith("since=") else []}

    monkeypatch.setattr(intake_sources, "fetch_json", fetch_json)
    return there


def pulling(claims, **changes):
    hook, _ = made(claims, pull={"url": SOURCE, "records_path": "alerts", "every_minutes": 15}, **changes)
    return hook


def pull(claims, hook, who="head", **body):
    return client_for(claims[who]).post(f"{url(claims)}{hook['id']}/pull/", body, format="json")


@pytest.mark.django_db
class TestPullFromTheStart:
    def test_a_pull_reads_only_what_changed_since_the_last(self, claims, source):
        hook = pulling(claims)
        first = pull(claims, hook)
        assert first.status_code == 200, first.json()
        assert first.json()["counts"] == {"created": 2, "updated": 0, "refused": 0, "ignored": 0}
        assert first.json()["error"] is None
        since = IntakeHook.objects.get(id=hook["id"]).pull_state["since"]
        assert since
        second = pull(claims, hook).json()
        assert second["counts"] == {"created": 0, "updated": 0, "refused": 0, "ignored": 0}
        assert source["asked"] == [SOURCE.replace("{$since}", ""), SOURCE.replace("{$since}", since)]

    def test_from_the_start_every_record_is_read_again(self, claims, source):
        hook = pulling(claims)
        assert pull(claims, hook).json()["counts"]["created"] == 2
        Issue.objects.get(external_id="A-18").delete()
        assert pull(claims, hook).json()["counts"]["created"] == 0
        answer = pull(claims, hook, from_start=True)
        assert answer.status_code == 200, answer.json()
        # The deleted one is made again, and the other is found and updated: no second copy.
        assert answer.json()["counts"] == {"created": 1, "updated": 1, "refused": 0, "ignored": 0}
        assert sorted(Issue.objects.values_list("external_id", flat=True)) == ["A-17", "A-18"]
        assert source["asked"][-1] == SOURCE.replace("{$since}", "")
        # The pulls after it read what changed since this one again.
        assert pull(claims, hook).json()["counts"]["updated"] == 0
        assert not source["asked"][-1].endswith("since=")
        said = list(Audit.objects.filter(action="hook_pulled").order_by("created_at").values_list("summary", flat=True))
        assert said[0] == 'Pulled the hook "Monitoring" of the Claims project: 2 created'
        assert said[2] == 'Pulled the hook "Monitoring" of the Claims project from its start: 1 created, 1 updated'

    def test_from_the_start_someone_who_can_be_assigned_by_now_is_assigned(self, claims, source):
        """The records did not change in the source, so the pulls on a schedule never read them again: only a
        pull from the start gives the work items made before to people who joined the project since."""
        source["records"] = [again(ALERT, owner="newcomer@example.com")]
        hook = pulling(claims, mapping=KEEPS)
        assert pull(claims, hook).json()["counts"]["created"] == 1
        item = {"id": Issue.objects.get(external_id="A-17").id}
        assert assigned(item) == []
        assert FieldValue.objects.get(issue_id=item["id"], field__key="workshop_name").value_text == (
            "newcomer@example.com"
        )
        ProjectMember.objects.create(
            project=claims["project"], workspace=claims["ws"], member=claims["newcomer"], role=15
        )
        assert pull(claims, hook).json()["counts"]["updated"] == 0
        assert assigned(item) == []
        assert pull(claims, hook, from_start=True).json()["counts"]["updated"] == 1
        assert assigned(item) == ["newcomer@example.com"]

    def test_from_start_is_true_or_false(self, claims, source):
        hook = pulling(claims)
        answer = pull(claims, hook, from_start="yes")
        assert answer.status_code == 400
        assert answer.json()["error"] == "From the start: true or false."
        assert source["asked"] == []

    def test_only_an_admin_pulls(self, claims, source):
        hook = pulling(claims)
        assert pull(claims, hook, who="handler", from_start=True).status_code == 403
        assert source["asked"] == []
