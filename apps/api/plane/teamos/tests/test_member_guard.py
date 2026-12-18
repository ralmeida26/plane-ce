# Copyright (c) 2026-present Axxion and contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""Members of the workspace read projects, cycles, work items and dashboards, and change a work item's status
(member_guard.py, ADR 0021): the default of member_access."""

import pytest
from rest_framework.test import APIClient

from plane.db.models import APIToken, Cycle, Issue, IssueComment, Label, Project, ProjectMember, State
from plane.teamos import member_guard
from plane.teamos.models import Dashboard, Setting

from .harbour import client_for

WS = "/api/workspaces/harbour"
DASHBOARDS = "/api/teamos/workspaces/harbour/dashboards/"


def signed_in(someone):
    """A client signed in with a session, as the web app is: the middleware reads the session's user."""
    client = APIClient()
    client.force_login(someone)
    return client


def by_key(someone):
    token = APIToken.objects.create(user=someone, label="test", user_type=0)
    client = APIClient()
    client.credentials(HTTP_X_API_KEY=token.token)
    return client


def refused(answer, reason):
    assert answer.status_code == 403, answer.content
    assert answer.json() == {"error": reason, "error_code": member_guard.READ_ONLY}


@pytest.fixture
def harbour(claims):
    """Claims with the default member_access: members only read, and change a work item's status."""
    Setting.objects.filter(workspace=claims["ws"], key="member_access").delete()
    project = claims["project"]
    doing = State.objects.create(project=project, workspace=claims["ws"], name="Doing", group="started", sequence=2)
    issue = Issue.objects.create(
        name="Check the invoice", project=project, workspace=claims["ws"], state=claims["todo"], priority="none"
    )
    cycle = Cycle.objects.create(name="Week 1", project=project, workspace=claims["ws"], owned_by=claims["admin"])
    base = f"{WS}/projects/{project.id}"
    return {**claims, "issue": issue, "doing": doing, "cycle": cycle, "base": base}


@pytest.mark.django_db
class TestAMemberOfTheWorkspace:
    """Hugo, a member of the workspace and of the Claims project; Lena, a member of the workspace and an admin of
    the project, is refused the same."""

    def test_changes_a_work_items_status(self, harbour):
        handler = signed_in(harbour["handler"])
        issue = harbour["issue"]
        answer = handler.patch(
            f"{harbour['base']}/issues/{issue.id}/",
            {"state_id": str(harbour["doing"].id), "id": str(issue.id), "project_id": str(harbour["project"].id)},
            format="json",
        )
        assert answer.status_code == 204, answer.content
        issue.refresh_from_db()
        assert issue.state_id == harbour["doing"].id

    def test_changes_nothing_else_on_it(self, harbour):
        handler = signed_in(harbour["handler"])
        url = f"{harbour['base']}/issues/{harbour['issue'].id}/"
        refused(handler.patch(url, {"priority": "high"}, format="json"), member_guard.WORK_ITEMS)
        both = {"state_id": str(harbour["doing"].id), "name": "Paid"}
        refused(handler.patch(url, both, format="json"), member_guard.WORK_ITEMS)
        refused(handler.delete(url), member_guard.WORK_ITEMS)
        issue = Issue.objects.get(id=harbour["issue"].id)
        assert (issue.priority, issue.name, issue.state_id) == ("none", "Check the invoice", harbour["todo"].id)

    def test_creates_no_work_item(self, harbour):
        answer = signed_in(harbour["handler"]).post(f"{harbour['base']}/issues/", {"name": "New"}, format="json")
        refused(answer, member_guard.NEW_WORK_ITEM)
        draft = signed_in(harbour["handler"]).post(f"{WS}/draft-issues/", {"name": "New"}, format="json")
        refused(draft, member_guard.NEW_WORK_ITEM)
        assert Issue.objects.count() == 1

    def test_links_no_sub_work_item_or_relation(self, harbour):
        handler = signed_in(harbour["handler"])
        issue = harbour["issue"]
        sub = handler.post(f"{harbour['base']}/issues/{issue.id}/sub-issues/", {"sub_issue_ids": []}, format="json")
        refused(sub, member_guard.WORK_ITEMS)
        link = handler.post(f"{harbour['base']}/issues/{issue.id}/issue-links/", {"url": "https://a.b"}, format="json")
        refused(link, member_guard.WORK_ITEMS)

    def test_comments_on_it(self, harbour):
        issue = harbour["issue"]
        answer = signed_in(harbour["handler"]).post(
            f"{harbour['base']}/issues/{issue.id}/comments/", {"comment_html": "<p>Paid on Monday</p>"}, format="json"
        )
        assert answer.status_code == 201, answer.content
        assert IssueComment.objects.filter(issue=issue).count() == 1

    def test_adds_and_changes_no_cycle(self, harbour):
        handler = signed_in(harbour["handler"])
        refused(handler.post(f"{harbour['base']}/cycles/", {"name": "Week 2"}, format="json"), member_guard.CYCLES)
        cycle_url = f"{harbour['base']}/cycles/{harbour['cycle'].id}/"
        refused(handler.patch(cycle_url, {"name": "Renamed"}, format="json"), member_guard.CYCLES)
        add = handler.post(f"{cycle_url}cycle-issues/", {"issues": [str(harbour["issue"].id)]}, format="json")
        refused(add, member_guard.CYCLES)
        assert Cycle.objects.get(id=harbour["cycle"].id).name == "Week 1"
        assert handler.get(f"{harbour['base']}/cycles/").status_code == 200

    def test_creates_and_changes_no_project_or_its_settings(self, harbour):
        project = harbour["project"]
        for who in ("handler", "head"):  # Lena is an admin of the project, but a member of the workspace
            client = signed_in(harbour[who])
            new = client.post(f"{WS}/projects/", {"name": "Mine", "identifier": "MINE"}, format="json")
            refused(new, member_guard.PROJECTS)
            refused(client.patch(f"{WS}/projects/{project.id}/", {"name": "X"}, format="json"), member_guard.PROJECTS)
            refused(client.post(f"{harbour['base']}/states/", {"name": "Blocked"}, format="json"), member_guard.PROJECTS)
            refused(client.post(f"{harbour['base']}/issue-labels/", {"name": "VIP"}, format="json"), member_guard.PROJECTS)
            refused(client.delete(f"{harbour['base']}/issue-labels/{harbour['urgent'].id}/"), member_guard.PROJECTS)
        assert not Project.objects.filter(identifier="MINE").exists()
        assert Project.objects.get(id=project.id).name == "Claims"
        assert Label.objects.filter(project=project).count() == 1

    def test_adds_no_module_or_view(self, harbour):
        handler = signed_in(harbour["handler"])
        module = handler.post(f"{harbour['base']}/modules/", {"name": "Q1"}, format="json")
        refused(module, member_guard.MODULES_AND_VIEWS)
        view = handler.post(f"{harbour['base']}/views/", {"name": "Mine", "filters": {}}, format="json")
        refused(view, member_guard.MODULES_AND_VIEWS)

    def test_still_reads_the_project(self, harbour):
        handler = signed_in(harbour["handler"])
        assert handler.get(f"{WS}/projects/{harbour['project'].id}/").status_code == 200
        assert handler.get(f"{harbour['base']}/issues/{harbour['issue'].id}/").status_code == 200

    def test_the_public_api_with_their_key_is_refused_the_same(self, harbour):
        client = by_key(harbour["handler"])
        api = f"/api/v1/workspaces/harbour/projects/{harbour['project'].id}"
        refused(client.post(f"{api}/work-items/", {"name": "By key"}, format="json"), member_guard.NEW_WORK_ITEM)
        url = f"{api}/work-items/{harbour['issue'].id}/"
        refused(client.patch(url, {"priority": "high"}, format="json"), member_guard.WORK_ITEMS)
        answer = client.patch(url, {"state": str(harbour["doing"].id)}, format="json")
        assert answer.status_code == 200, answer.content
        assert Issue.objects.get(id=harbour["issue"].id).state_id == harbour["doing"].id

    def test_a_form_body_is_refused_even_when_it_reads_as_a_status_in_json(self, harbour):
        """A form body that parses as JSON {"state": ...} carries other fields to Plane's form parser."""
        client = by_key(harbour["handler"])
        url = f"/api/v1/workspaces/harbour/projects/{harbour['project'].id}/work-items/{harbour['issue'].id}/"
        body = '{"state":"x&name=Hacked&priority=urgent&z="}'
        answer = client.patch(url, body, content_type="application/x-www-form-urlencoded")
        refused(answer, member_guard.WORK_ITEMS)
        issue = Issue.objects.get(id=harbour["issue"].id)
        assert (issue.name, issue.priority) == ("Check the invoice", "none")


@pytest.mark.django_db
class TestTeamosOwnPages:
    def test_a_member_adds_no_dashboard(self, harbour):
        handler = client_for(harbour["handler"])
        answer = handler.post(DASHBOARDS, {"name": "Mine"}, format="json")
        assert answer.status_code == 403
        assert answer.json()["error"] == (
            "You may not add or change dashboards: only an admin of the workspace does. You read them."
        )
        assert handler.get(DASHBOARDS).json()["can_add"] is False
        assert not Dashboard.objects.exists()

    def test_a_member_changes_no_dashboard_of_their_own(self, harbour):
        mine = Dashboard.objects.create(workspace=harbour["ws"], owner=harbour["handler"], name="Mine")
        answer = client_for(harbour["handler"]).patch(f"{DASHBOARDS}{mine.id}/", {"name": "Ours"}, format="json")
        assert answer.status_code == 403
        assert client_for(harbour["handler"]).get(f"{DASHBOARDS}{mine.id}/").json()["dashboard"]["can_edit"] is False

    def test_an_admin_adds_one(self, harbour):
        answer = client_for(harbour["admin"]).post(DASHBOARDS, {"name": "Ops"}, format="json")
        assert answer.status_code == 201, answer.json()
        assert client_for(harbour["admin"]).get(DASHBOARDS).json()["can_add"] is True

    def test_a_member_makes_no_task_whatever_their_role_says(self, harbour):
        me = client_for(harbour["head"]).get("/api/teamos/workspaces/harbour/me/").json()
        assert me["permissions"]["can_create_tickets"] is False
        assert me["permissions"]["can_create_projects"] is False
        assert me["sources"]["can_create_tickets"] == "plane_role"
        assert me["reads_only"] is True
        admin = client_for(harbour["admin"]).get("/api/teamos/workspaces/harbour/me/").json()
        assert admin["reads_only"] is False


@pytest.mark.django_db
class TestAnAdminOfTheWorkspace:
    def test_changes_everything(self, harbour):
        ProjectMember.objects.create(
            project=harbour["project"], workspace=harbour["ws"], member=harbour["admin"], role=20
        )
        admin = signed_in(harbour["admin"])
        url = f"{harbour['base']}/issues/{harbour['issue'].id}/"
        assert admin.patch(url, {"priority": "high"}, format="json").status_code == 204
        assert admin.post(f"{harbour['base']}/cycles/", {"name": "Week 2"}, format="json").status_code == 201


@pytest.mark.django_db
def test_as_plane_gives_them_members_create_again(harbour):
    Setting.objects.create(workspace=harbour["ws"], key="member_access", value="plane")
    answer = signed_in(harbour["handler"]).post(f"{harbour['base']}/issues/", {"name": "New"}, format="json")
    assert answer.status_code == 201, answer.content


@pytest.mark.django_db
def test_only_the_super_user_changes_what_members_change(harbour):
    url = "/api/teamos/workspaces/harbour/settings/"
    answer = client_for(harbour["admin"]).patch(url, {"member_access": "plane"}, format="json")
    assert answer.status_code == 403
    answer = client_for(harbour["hr"]).patch(url, {"member_access": "plane"}, format="json")
    assert answer.status_code == 200, answer.json()
    assert Setting.objects.get(workspace=harbour["ws"], key="member_access").value == "plane"
