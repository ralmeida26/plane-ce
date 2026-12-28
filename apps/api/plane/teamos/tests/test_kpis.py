# Copyright (c) 2026-present Axxion and contributors
# SPDX-License-Identifier: AGPL-3.0-only

"""KPIs a line manager scores (kpis.py) and their widgets (kpi_widgets.py)."""

import pytest

from plane.db.models import ProjectMember
from plane.teamos import kpi_widgets, kpis
from plane.teamos.create_rules import access_of
from plane.teamos.models import Audit, Department, Kpi, KpiGroup, KpiScore, Person, Role
from plane.teamos.permissions import workspace_today

from .conftest import make_project
from .harbour import client_for

BASE = "/api/teamos/workspaces/harbour/kpis/"
DASHBOARDS = "/api/teamos/workspaces/harbour/dashboards/"


def person_id(company, name):
    return str(Person.objects.get(workspace=company["ws"], user=company[name]).id)


def scores_url(company, name):
    return f"{BASE}people/{person_id(company, name)}/scores/"


def now_of(company):
    """(the quarter today is in, the one after it), each as (year, quarter)."""
    now = kpis.quarter_of(workspace_today(company["ws"]))
    return now, kpis.quarter_after(*now)


def said(period):
    return f"Q{period[1]} {period[0]}"


def of(period):
    return f"?year={period[0]}&quarter={period[1]}"


def post(someone, path, expect=201, **body):
    answer = client_for(someone).post(BASE + path, body, format="json")
    assert answer.status_code == expect, answer.json()
    return answer.json()


@pytest.fixture
def form(company):
    """Lena (head, Hugo's and Harper's line manager) made a company goal, two department goals and three
    individual goals, and put them on the
    Handler role's form: On time 50, Quality 30, Service 20."""
    head = company["head"]
    goal = post(head, "goals/", name="Grow")["goals"][0]["id"]
    made = post(head, "groups/", name="Delivery", goal_id=goal)
    delivery = next(g["id"] for g in made["groups"] if g["name"] == "Delivery")
    made = post(head, "groups/", name="Care", goal_id=goal)
    care = next(g["id"] for g in made["groups"] if g["name"] == "Care")
    role = str(company["handler_role"].id)
    post(head, "items/", name="On time", group_id=delivery, role_id=role, target="90% on or before the date")
    post(head, "items/", name="Quality", group_id=delivery, role_id=role)
    made = post(head, "items/", name="Service", group_id=care, role_id=role)
    ids = {k["name"]: k["id"] for k in made["kpis"]}
    answer = client_for(head).put(
        f"{BASE}roles/{company['handler_role'].id}/",
        {
            "kpis": [
                {"kpi_id": ids["On time"], "weight": 50},
                {"kpi_id": ids["Quality"], "weight": 30},
                {"kpi_id": ids["Service"], "weight": 20},
            ]
        },
        format="json",
    )
    assert answer.status_code == 200, answer.json()
    return {"goal": goal, "delivery": delivery, "care": care, "kpi": ids, **company}


def score(someone, company, name, expect=200, **body):
    answer = client_for(someone).put(scores_url(company, name), body, format="json")
    assert answer.status_code == expect, answer.json()
    return answer.json()


def give(form, **marks):
    rows = [{"kpi_id": form["kpi"][key.replace("_", " ").capitalize()], "mark": value} for key, value in marks.items()]
    return score(form["head"], form, "handler", scores=rows)


def test_the_mark_follows_the_total():
    assert [kpis.mark_of(n) for n in (0.99, 1, 1.49, 1.5, 0, 2, None)] == [
        "not_met",
        "met",
        "met",
        "exceeded",
        "not_met",
        "exceeded",
        None,
    ]
    assert kpis.total_of([(50, 2), (30, 1), (20, None)]) == 1.62
    assert kpis.total_of([(50, None)]) is None
    assert kpis.spread(75, [50, 30, 20]) == [38, 22, 15]
    assert kpis.spread(100, [1, 1, 1]) == [34, 33, 33]
    assert kpis.quarter_before(2027, 1) == (2026, 4)


@pytest.mark.django_db
class TestKpiLibrary:
    @pytest.mark.contract
    def test_only_a_line_manager_or_an_admin_changes_goals(self, company):
        refused = post(company["handler"], "goals/", expect=403, name="Grow")
        assert refused["error"] == "Only a line manager or an admin of the workspace changes goals."
        assert post(company["newcomer"], "goals/", expect=403, name="Grow")["code"] == "not_allowed"
        made = post(company["head"], "goals/", name="Grow")
        assert made["can_edit"] and made["is_manager"] and [g["name"] for g in made["goals"]] == ["Grow"]
        assert post(company["admin"], "goals/", name="Serve")["can_edit"]
        seen = client_for(company["handler"]).get(BASE).json()
        assert not seen["can_edit"] and [g["name"] for g in seen["goals"]] == ["Grow", "Serve"]
        assert Audit.objects.filter(action="kpi_goal_added").count() == 2

    def test_names_are_checked_and_a_goal_is_archived_and_restored(self, form):
        head = form["head"]
        refused = post(head, "goals/", expect=409, name="grow")
        assert refused["error"] == 'There is a company goal called "grow" already.'
        assert post(head, "groups/", expect=400, name="Risk")["fields"] == {
            "goal_id": "Company goal: choose the company goal this department goal is under."
        }
        assert post(head, "items/", expect=400, name="Speed")["fields"] == {
            "group_id": "Department goal: choose the department goal this goal is under."
        }
        client = client_for(head)
        answer = client.delete(f"{BASE}goals/{form['goal']}/")
        assert answer.status_code == 409
        assert "still has 3 goal(s) for roles: On time, Quality, Service" in answer.json()["error"]
        answer = client.delete(f"{BASE}groups/{form['care']}/")
        assert answer.status_code == 409 and "still has 1 goal(s) for roles: Service" in answer.json()["error"]
        answer = client.patch(f"{BASE}items/{form['kpi']['Service']}/", {"target": "CSAT 4.5"}, format="json")
        service = next(k for k in answer.json()["kpis"] if k["name"] == "Service")
        assert service["target"] == "CSAT 4.5" and service["measure"] is None and service["how"] == "By hand"
        assert service["role_id"] == str(form["handler_role"].id)

        # Archived, it is off its role's form and out of the goals; restored, it is back with its weight.
        handler = lambda body: next(r for r in body["roles"] if r["name"] == "Handler")  # noqa: E731
        answer = client.post(f"{BASE}items/{form['kpi']['Service']}/archive/")
        assert answer.status_code == 200, answer.json()
        role = handler(answer.json())
        assert [k["name"] for k in role["form"]] == ["On time", "Quality"] and role["total_weight"] == 80
        assert role["archived"] == [
            {"id": form["kpi"]["Service"], "name": "Service", "goal_id": form["goal"], "person": None}
        ]
        assert "Service" not in [k["name"] for k in answer.json()["kpis"]]
        assert client.post(f"{BASE}items/{form['kpi']['Service']}/archive/").status_code == 404
        assert client_for(form["handler"]).post(f"{BASE}items/{form['kpi']['Service']}/restore/").status_code == 403
        answer = client.post(f"{BASE}items/{form['kpi']['Service']}/restore/")
        assert answer.status_code == 200, answer.json()
        role = handler(answer.json())
        assert [(k["name"], k["weight"]) for k in role["form"]][-1] == ("Service", 20) and role["archived"] == []
        assert Audit.objects.filter(action__in=("kpi_archived", "kpi_restored")).count() == 2

    @pytest.mark.contract
    def test_a_goal_is_deleted_for_good_archived_or_not(self, form):
        """Deleting takes the goal and its marks away; a company goal goes once nothing is under it."""
        give(form, service="met")
        client, service = client_for(form["head"]), form["kpi"]["Service"]
        assert client_for(form["handler"]).delete(f"{BASE}items/{service}/").status_code == 403
        assert client.post(f"{BASE}items/{service}/archive/").status_code == 200
        refused = client.delete(f"{BASE}goals/{form['goal']}/")
        assert "still has 2 goal(s) for roles: On time, Quality" in refused.json()["error"]
        gone = client.delete(f"{BASE}items/{service}/")
        assert gone.status_code == 200, gone.json()
        role = next(r for r in gone.json()["roles"] if r["name"] == "Handler")
        assert role["archived"] == [] and not KpiScore.objects.filter(kpi_id=service).exists()
        assert Audit.objects.get(action="kpi_deleted").summary == (
            'Deleted the goal "Service" of "Handler", with 1 mark(s)'
        )
        assert client.delete(f"{BASE}items/{service}/").status_code == 404
        for name in ("On time", "Quality"):
            assert client.delete(f"{BASE}items/{form['kpi'][name]}/").status_code == 200
        left = client.delete(f"{BASE}goals/{form['goal']}/")
        assert left.status_code == 200 and left.json()["goals"] == [] and left.json()["groups"] == []

    @pytest.mark.contract
    def test_a_goal_of_one_person_alone_joins_their_results(self, form):
        """Lena gives Hugo a goal of his own, weight 50. It is on his results beside his role's goals and in his
        total as half of his 100%, not on the role's form, and only those above him change it."""
        head, hugo = form["head"], person_id(form, "handler")
        body = {"name": "Mentor a newcomer", "goal_id": form["goal"], "person_id": hugo, "weight": 50}
        refused = post(form["handler"], "items/", expect=403, **body)
        assert refused["error"] == "Only a line manager or an admin of the workspace changes goals."
        assert post(head, "items/", expect=400, **{**body, "weight": 0})["fields"] == {
            "weight": "Weight: a whole number from 1 to 100."
        }
        made = post(head, "items/", **body)
        mine = next(k for k in made["kpis"] if k["name"] == "Mentor a newcomer")
        assert mine["role_id"] is None and mine["weight"] == 50 and mine["goal_id"] == form["goal"]
        assert mine["person"] == {"id": hugo, "full_name": "Hugo", "role_id": str(form["handler_role"].id)}
        role = next(r for r in made["roles"] if r["name"] == "Handler")
        assert [k["name"] for k in role["form"]] == ["On time", "Quality", "Service"] and role["total_weight"] == 100
        assert (
            post(head, "items/", expect=409, **body)["error"]
            == f'Hugo has a goal called "Mentor a newcomer" in {said(now_of(form)[0])} already.'
        )

        card = score(head, form, "handler", scores=[{"kpi_id": mine["id"], "mark": "exceeded"}])
        last = card["rows"][-1]
        assert (last["name"], last["personal"], last["weight"], last["mark"]) == (
            "Mentor a newcomer",
            True,
            50,
            "exceeded",
        )
        assert [r["personal"] for r in card["rows"][:3]] == [False, False, False]
        # His own goal is 50 of his 100%, so the role's 50, 30 and 20 count for 25, 15 and 10.
        assert [(r["weight"], r["form_weight"]) for r in card["rows"]] == [(25, 50), (15, 30), (10, 20), (50, 50)]
        give(form, on_time="not_met")
        # On time 25 at 0 and his own goal 50 at 2: 100 / 75 over the two that are marked.
        assert client_for(head).get(scores_url(form, "handler")).json()["total"] == 1.33
        # His own goals together take at most the whole 100%.
        more = post(head, "items/", expect=400, **{**body, "name": "Another", "weight": 51})
        assert more["error"] == "Weight: Hugo's other own goals already take 50%, so this one can be at most 50%."

        client = client_for(head)
        changed = client.patch(f"{BASE}items/{mine['id']}/", {"weight": 25, "name": "Mentor"}, format="json")
        assert next(k for k in changed.json()["kpis"] if k["id"] == mine["id"])["weight"] == 25
        rows = client.get(scores_url(form, "handler")).json()["rows"]
        assert [r["weight"] for r in rows] == [38, 22, 15, 25] and sum(r["weight"] for r in rows) == 100
        assert client_for(form["handler"]).delete(f"{BASE}items/{mine['id']}/").status_code == 403
        archived = client.post(f"{BASE}items/{mine['id']}/archive/")
        role = next(r for r in archived.json()["roles"] if r["name"] == "Handler")
        assert role["archived"] == [{"id": mine["id"], "name": "Mentor", "goal_id": form["goal"], "person": "Hugo"}]
        assert len(client.get(scores_url(form, "handler")).json()["rows"]) == 3
        # Archived, it frees its share; it comes back only while it still fits in his 100%.
        other = post(head, "items/", **{**body, "name": "Another", "weight": 80})
        other = next(k for k in other["kpis"] if k["name"] == "Another")
        full = client.post(f"{BASE}items/{mine['id']}/restore/")
        assert full.status_code == 400
        assert (
            full.json()["error"] == "Weight: Hugo's other own goals already take 80%, so this one can be at most 20%."
        )
        assert client.delete(f"{BASE}items/{other['id']}/").status_code == 200
        assert client.post(f"{BASE}items/{mine['id']}/restore/").status_code == 200
        assert client.delete(f"{BASE}items/{mine['id']}/").status_code == 200
        assert not KpiScore.objects.filter(kpi_id=mine["id"]).exists()

    def test_a_line_manager_is_shown_the_roles_directly_under_them(self, form):
        """Lena heads Claims: the Handler and the HR Officer report to her role. A role under the Handler's is two
        levels down, so her page leaves it out, with its goals and its holder; an admin's shows every role."""
        handler = form["handler_role"]
        junior = Role.objects.create(
            workspace=form["ws"],
            department=handler.department,
            level=handler.level,
            name="Junior Handler",
            reports_to_role=handler,
        )
        Person.objects.create(
            workspace=form["ws"], full_name="Jun", email="jun@example.com", role=junior, start_date="2020-01-01"
        )
        post(form["admin"], "items/", name="Learn", goal_id=form["goal"], role_id=str(junior.id))
        mine = client_for(form["head"]).get(BASE).json()
        assert [r["name"] for r in mine["roles"]] == ["Handler", "HR Officer"]
        assert "Learn" not in [k["name"] for k in mine["kpis"]]
        assert [p["full_name"] for p in mine["people"]] == ["Harper", "Hugo", "Lena"]
        everything = client_for(form["admin"]).get(BASE).json()
        assert [r["name"] for r in everything["roles"]] == ["Handler", "Head of Claims", "HR Officer", "Junior Handler"]
        assert "Learn" in [k["name"] for k in everything["kpis"]]
        # Someone who manages nobody still reads every role.
        assert len(client_for(form["handler"]).get(BASE).json()["roles"]) == 4

    def test_a_goal_is_put_under_a_company_goal_for_its_roles_department(self, form):
        """Named by its company goal, a role's goal goes under a department goal of that company goal that is for
        the role's department; when there is none, one is made for the department."""
        head, role = form["head"], str(form["handler_role"].id)
        made = post(head, "items/", name="Speed", goal_id=form["goal"], role_id=role)
        speed = next(k for k in made["kpis"] if k["name"] == "Speed")
        assert speed["goal_id"] == form["goal"] and speed["group_id"] in (form["care"], form["delivery"])
        assert len(made["groups"]) == 2
        other = post(head, "goals/", name="Serve")
        serve = next(g["id"] for g in other["goals"] if g["name"] == "Serve")
        moved = client_for(head).patch(f"{BASE}items/{speed['id']}/", {"goal_id": serve}, format="json")
        assert moved.status_code == 200, moved.json()
        group = next(g for g in moved.json()["groups"] if g["goal_id"] == serve)
        claims = Department.objects.get(workspace=form["ws"], name="Claims")
        assert group["name"] == "Claims · Serve" and group["department_ids"] == [str(claims.id)]
        speed = next(k for k in moved.json()["kpis"] if k["name"] == "Speed")
        assert speed["goal_id"] == serve and speed["group_id"] == group["id"]
        assert post(head, "items/", expect=400, name="Pace", goal_id=serve)["fields"] == {
            "role_id": "Role: choose the role this goal is for."
        }

    @pytest.mark.contract
    def test_a_goal_is_one_roles_and_never_shared(self, form):
        head, role = form["head"], str(form["handler_role"].id)
        officer = Role.objects.get(workspace=form["ws"], name="HR Officer")
        assert post(head, "items/", expect=400, name="Speed", group_id=form["care"])["fields"] == {
            "role_id": "Role: choose the role this goal is for."
        }
        refused = post(head, "items/", expect=409, name="service", group_id=form["care"], role_id=role)
        assert refused["error"] == f'"Handler" has a goal called "service" in {said(now_of(form)[0])} already.'
        # A line manager's own role is not under them.
        own = post(head, "items/", expect=403, name="Speed", group_id=form["care"], role_id=str(form["head_role"].id))
        assert own["error"].startswith("You may not change the goals of")
        # Another role has its own goal of the same name; it has no weight until its form is saved.
        made = post(head, "items/", name="Service", group_id=form["care"], role_id=str(officer.id))
        theirs = next(k for k in made["kpis"] if k["name"] == "Service" and k["role_id"] == str(officer.id))
        assert theirs["id"] != form["kpi"]["Service"]
        assert next(r for r in made["roles"] if r["name"] == "HR Officer")["form"] == []
        mine = [{"kpi_id": form["kpi"]["Service"], "weight": 100}]
        refused = client_for(head).put(f"{BASE}roles/{officer.id}/", {"kpis": mine}, format="json")
        assert refused.status_code == 400 and refused.json()["code"] == "other_role"
        assert refused.json()["error"] == (
            '"Service" is not a goal of "HR Officer": a goal belongs to one role. Add a new goal to this role instead.'
        )
        on = client_for(head).put(
            f"{BASE}roles/{officer.id}/", {"kpis": [{"kpi_id": theirs["id"], "weight": 100}]}, format="json"
        )
        assert on.status_code == 200, on.json()

    @pytest.mark.contract
    def test_a_form_totals_100_and_is_its_managers_to_change(self, form):
        role = f"{BASE}roles/{form['handler_role'].id}/"
        rows = [{"kpi_id": form["kpi"]["On time"], "weight": 60}, {"kpi_id": form["kpi"]["Quality"], "weight": 30}]
        answer = client_for(form["head"]).put(role, {"kpis": rows}, format="json")
        assert answer.status_code == 400 and answer.json()["code"] == "weights"
        assert answer.json()["error"] == 'The weights of "Handler" total 90%: they must total 100%.'
        rows[0]["weight"] = 70
        saved = client_for(form["head"]).put(role, {"kpis": rows}, format="json").json()
        handler = next(r for r in saved["roles"] if r["name"] == "Handler")
        assert [(k["name"], k["weight"]) for k in handler["form"]] == [("On time", 70), ("Quality", 30)]
        assert handler["can_edit"] and handler["total_weight"] == 100 and handler["holders"] == ["Hugo"]
        assert handler["form"][0]["group"]["name"] == "Delivery" and handler["form"][0]["goal"]["name"] == "Grow"
        assert handler["form"][0]["how"] == "By hand" and not handler["form"][0]["measured"]

        answer = client_for(form["handler"]).put(role, {"kpis": rows}, format="json")
        assert answer.status_code == 403 and answer.json()["error"].startswith(
            'You may not change the goals of "Handler"'
        )
        # A line manager's own role is not under them; an admin changes any role's.
        own = f"{BASE}roles/{form['head_role'].id}/"
        assert client_for(form["head"]).put(own, {"kpis": rows}, format="json").status_code == 403
        assert client_for(form["admin"]).put(own, {"kpis": rows}, format="json").json()["code"] == "other_role"
        twice = [rows[0], rows[0]]
        assert client_for(form["admin"]).put(role, {"kpis": twice}, format="json").json()["error"] == (
            "Goal 2 is on the form twice."
        )


@pytest.mark.django_db
class TestKpiScores:
    def test_a_department_goal_is_common_or_for_departments(self, form):
        """A department goal with no departments is every department's. For People, a role of People takes goals
        under it and a role of Claims no longer does; a goal that is under it already stays."""
        head, ws = form["head"], form["ws"]
        people = Department.objects.get(workspace=ws, name="People")
        claims = Department.objects.get(workspace=ws, name="Claims")
        officer = Role.objects.get(workspace=ws, name="HR Officer")
        library = client_for(head).get(BASE).json()
        assert all(g["department_ids"] == [] for g in library["groups"]) and "department_ids" not in library["goals"][0]
        assert {d["name"] for d in library["departments"]} == {"Claims", "People"}
        assert all(k["department_ids"] == [] for k in library["kpis"])
        assert next(r for r in library["roles"] if r["name"] == "Handler")["department_id"] == str(claims.id)

        care = f"{BASE}groups/{form['care']}/"
        refused = client_for(head).patch(care, {"department_ids": ["nope"]}, format="json")
        assert refused.status_code == 400
        shared = client_for(head).patch(care, {"department_ids": [str(people.id)]}, format="json")
        assert shared.status_code == 200, shared.json()
        of = {g["name"]: g["department_ids"] for g in shared.json()["groups"]}
        assert of == {"Care": [str(people.id)], "Delivery": []}
        of = {k["name"]: k["department_ids"] for k in shared.json()["kpis"]}
        assert of == {"On time": [], "Quality": [], "Service": [str(people.id)]}

        # Handler is in Claims: Service, its goal under Care already, stays, and it takes no new goal under Care.
        handler = f"{BASE}roles/{form['handler_role'].id}/"
        one = [{"kpi_id": form["kpi"]["Service"], "weight": 100}]
        kept = client_for(head).put(handler, {"kpis": one}, format="json")
        assert kept.status_code == 200, kept.json()
        hiring = {"name": "Hiring", "group_id": form["care"]}
        refused = post(head, "items/", expect=400, role_id=str(form["handler_role"].id), **hiring)
        assert refused["code"] == "other_department" and refused["error"] == (
            'The department goal "Care" is for People, and "Handler" is in Claims. Choose another department goal, '
            "or add that department to it on the Goals tab first."
        )
        added = post(head, "items/", role_id=str(officer.id), **hiring)
        assert next(k for k in added["kpis"] if k["name"] == "Hiring")["role_id"] == str(officer.id)
        both = client_for(head).patch(care, {"department_ids": [str(people.id), str(claims.id)]}, format="json")
        assert next(g for g in both.json()["groups"] if g["name"] == "Care")["department_ids"] == [
            str(claims.id),
            str(people.id),
        ]
        again = post(head, "items/", role_id=str(form["handler_role"].id), **hiring)
        assert len([k for k in again["kpis"] if k["name"] == "Hiring"]) == 2
        common = client_for(head).patch(care, {"department_ids": []}, format="json")
        assert all(g["department_ids"] == [] for g in common.json()["groups"])
        made = post(head, "groups/", name="Hiring well", goal_id=form["goal"], department_ids=[str(people.id)])
        assert next(g for g in made["groups"] if g["name"] == "Hiring well")["department_ids"] == [str(people.id)]

    @pytest.mark.contract
    def test_a_line_manager_marks_and_the_total_is_weighted(self, form):
        card = give(form, on_time="exceeded", quality="met")
        assert [(r["name"], r["mark"], r["points"], r["weighted"]) for r in card["rows"]] == [
            ("On time", "exceeded", 2, 1.0),
            ("Quality", "met", 1, 0.3),
            ("Service", None, None, None),
        ]
        # Over the two goals marked so far: (50 x 2 + 30 x 1) / 80.
        assert (card["total"], card["mark"], card["scored"], card["of"]) == (1.62, "exceeded", 2, 3)
        card = give(form, service="not_met")
        assert (card["total"], card["mark"], card["scored"]) == (1.3, "met", 3)
        assert card["rows"][2]["scored_by"] == "Head" and card["can_score"]
        assert card["marks"] == {"exceeded": "Exceeded", "met": "Met", "not_met": "Not met"}
        card = give(form, on_time="met", quality=None)
        assert card["rows"][1]["mark"] is None and (card["total"], card["mark"]) == (0.71, "not_met")
        assert Audit.objects.filter(action="kpi_scored").count() == 3
        kept = score(
            form["head"],
            form,
            "handler",
            scores=[{"kpi_id": form["kpi"]["On time"], "mark": "met", "note": "Led the migration"}],
        )
        assert kept["rows"][0]["note"] == "Led the migration"

    def test_what_a_mark_may_be(self, form):
        on_time = form["kpi"]["On time"]
        for mark in (2, "great", True):
            refused = score(form["head"], form, "handler", 400, scores=[{"kpi_id": on_time, "mark": mark}])
            assert refused["error"] == 'The mark of "On time": not met, met or exceeded.'
        assert give(form, on_time="exceeded")["rows"][0]["points"] == 2
        # The Head of Claims has no form, so nothing of it can be marked.
        refused = score(form["admin"], form, "head", 400, scores=[{"kpi_id": on_time, "mark": "met"}])
        year, quarter = kpis.quarter_of(workspace_today(form["ws"]))
        assert refused["error"] == f"Mark 1 is for a goal that is not on Lena's form of Q{quarter} {year}."
        later = (year + 1, 1) if quarter == 4 else (year, quarter + 1)
        refused = score(form["head"], form, "handler", 400, year=later[0], quarter=later[1], scores=[])
        assert refused["error"] == f"Q{later[1]} {later[0]} has not begun: mark a quarter that has."
        assert not KpiScore.objects.filter(mark__gt=2).exists()

    @pytest.mark.contract
    def test_who_reads_and_who_marks(self, form):
        give(form, on_time="met")
        own = client_for(form["handler"]).get(scores_url(form, "handler")).json()
        assert own["rows"][0]["mark"] == "met" and not own["can_score"] and own["label"].startswith("Q")
        # Nobody marks themselves, and a colleague's marks are not read.
        on_time = [{"kpi_id": form["kpi"]["On time"], "mark": "exceeded"}]
        refused = score(form["handler"], form, "handler", 403, scores=on_time)
        assert refused["error"].startswith("You may not mark Hugo: a person is marked by those above them")
        answer = client_for(form["hr"]).get(scores_url(form, "handler"))
        assert answer.status_code == 403 and answer.json()["error"].startswith("A person's marks are read by")
        assert client_for(form["admin"]).get(scores_url(form, "handler")).json()["can_score"]
        # The page lists only the people whose marks the person looking may read.
        names = lambda who: [p["full_name"] for p in client_for(form[who]).get(BASE).json()["people"]]  # noqa: E731
        assert names("handler") == ["Hugo"] and names("head") == ["Harper", "Hugo", "Lena"]
        assert names("admin") == ["Harper", "Hugo", "Lena"] and names("newcomer") == []


@pytest.mark.django_db
class TestKpiWidgets:
    def board(self, form, *widgets):
        # A shared dashboard is for the members of its project: everyone here is one.
        project = make_project(form)
        for name in ("head", "handler", "hr", "newcomer"):
            ProjectMember.objects.create(project=project, workspace=form["ws"], member=form[name], role=15)
        client = client_for(form["head"])
        body = {"name": "KPIs", "sharing": "workspace", "project": str(project.id)}
        made = client.post(DASHBOARDS, body, format="json").json()["dashboard"]
        ids = []
        for body in widgets:
            answer = client.post(f"{DASHBOARDS}{made['id']}/widgets/", body, format="json")
            assert answer.status_code == 201, answer.json()
            ids.append(answer.json()["widget"]["id"])
        return made["id"], ids

    def figures(self, someone, dashboard_id, widget_id):
        answer = client_for(someone).get(f"{DASHBOARDS}{dashboard_id}/widgets/{widget_id}/data/")
        assert answer.status_code == 200, answer.json()
        return answer.json()

    @pytest.mark.contract
    def test_each_reader_sees_the_marks_they_may_read(self, form):
        give(form, on_time="exceeded", quality="met", service="not_met")
        hugo = person_id(form, "handler")
        board, (number, card, people, his) = self.board(
            form,
            {"kind": "kpi_score", "title": "My goals score", "config": {"compare": True}},
            {"kind": "kpi_scorecard", "title": "My scorecard"},
            {"kind": "kpi_people", "title": "Everyone", "config": {"mark": "met"}},
            {
                "kind": "kpi_score",
                "title": "Hugo's Delivery",
                "config": {"whose": f"person:{hugo}", "kpi": f"group:{form['delivery']}"},
            },
        )
        mine = self.figures(form["handler"], board, number)
        assert (mine["value"], mine["mark"], mine["before"], mine["people"]) == (1.3, "met", None, 1)
        assert mine["quarter"].startswith("Q") and mine["hidden_people"] == 0
        # Lena has no form of her own, so her own figure is empty.
        assert self.figures(form["head"], board, number)["value"] is None
        assert self.figures(form["newcomer"], board, number)["note"] == (
            "You are not in the org chart, so you have no goals of your own."
        )
        rows = self.figures(form["handler"], board, card)
        assert [(r["name"], r["group"], r["goal"], r["weight"], r["points"], r["weighted"]) for r in rows["rows"]] == [
            ("On time", "Delivery", "Grow", 50, 2.0, 1.0),
            ("Quality", "Delivery", "Grow", 30, 1.0, 0.3),
            ("Service", "Care", "Grow", 20, 0.0, 0.0),
        ]
        assert (rows["total"], rows["mark"], rows["of"]) == (1.3, "met", ["Hugo"])

        everyone = self.figures(form["head"], board, people)
        assert [(r["name"], r["role"], r["total"], r["mark"]) for r in everyone["rows"]] == [
            ("Hugo", "Handler", 1.3, "met")
        ]
        assert everyone["rows"][0]["groups"] == [{"name": "Care", "value": 0.0}, {"name": "Delivery", "value": 1.62}]
        assert everyone["hidden_people"] == 0 and everyone["more"] == 0
        # Harper reads her own marks only: Hugo's row is left out, and counted.
        hers = self.figures(form["hr"], board, people)
        assert hers["rows"] == [] and hers["hidden_people"] == 2
        assert self.figures(form["hr"], board, his)["hidden_people"] == 1
        assert self.figures(form["head"], board, his)["value"] == 1.62

    def test_company_goals_progress_with_the_people_behind_each_figure(self, form):
        board, (progress,) = self.board(form, {"kind": "goal_progress", "title": "Company goals"})
        empty = self.figures(form["head"], board, progress)
        (grow,) = empty["goals"]
        assert (grow["name"], grow["state"], grow["goal_count"], grow["departments"]) == (
            "Grow",
            "no_marks",
            3,
            ["Claims"],
        )
        assert grow["counts"] == {"not_met": 0, "met": 0, "exceeded": 0, "none": 1}
        assert empty["states"]["on_track"] == "On track" and grow["work_items"] == {"linked": 0, "completed": 0}

        give(form, on_time="exceeded", quality="met", service="not_met")
        shown = self.figures(form["head"], board, progress)
        (grow,) = shown["goals"]
        assert (grow["state"], grow["counts"]) == ("on_track", {"not_met": 0, "met": 1, "exceeded": 0, "none": 0})
        (hugo,) = grow["people"]
        assert (hugo["name"], hugo["role"], hugo["total"], hugo["mark"]) == ("Hugo", "Handler", 1.3, "met")
        assert [(g["name"], g["weight"], g["mark"]) for g in hugo["goals"]] == [
            ("On time", 50, "exceeded"),
            ("Quality", 30, "met"),
            ("Service", 20, "not_met"),
        ]
        assert [(p["name"], p["mark"]) for p in shown["people"]] == [("Hugo", "met")]
        give(form, on_time="not_met", quality="not_met", service="not_met")
        assert self.figures(form["head"], board, progress)["goals"][0]["state"] == "behind"
        # Harper may not read Hugo's marks: he is left out of every figure, and counted as hidden.
        hers = self.figures(form["hr"], board, progress)
        assert hers["goals"][0]["people"] == [] and hers["people"] == [] and hers["hidden_people"] == 2
        assert kpi_widgets.state_of(["met", "not_met", None]) == "at_risk"

    def test_the_editor_offers_the_workspaces_own_choices(self, form):
        give(form, on_time="met")
        kinds = {k["kind"]: k for k in client_for(form["head"]).get(DASHBOARDS).json()["kinds"]}
        assert not kinds["kpi_score"]["filters"]
        whose = [c["label"] for c in kinds["kpi_score"]["options"][0]["choices"]]
        assert whose[:2] == ["The person looking", "Everyone"] and "Role: Handler" in whose and "Hugo" in whose
        assert "Department: Claims" in whose
        which = [c["label"] for c in kinds["kpi_score"]["options"][1]["choices"]]
        assert which == [
            "All of the form",
            "Department goal: Care",
            "Department goal: Delivery",
            "On time",
            "Quality",
            "Service",
        ]
        only = [c["label"] for c in kinds["kpi_people"]["options"][2]["choices"]]
        assert only == ["Everyone", "Exceeded", "Met", "Not met"]
        quarters = [c["id"] for c in kinds["kpi_people"]["options"][3]["choices"]]
        year, quarter = kpis.quarter_of(workspace_today(form["ws"]))
        assert quarters[:3] == ["this", "last", f"{year}-{quarter}"] and len(quarters) == 10
        board, _ = self.board(form)
        answer = client_for(form["head"]).post(
            f"{DASHBOARDS}{board}/widgets/",
            {"kind": "kpi_score", "title": "X", "config": {"whose": "person:nobody"}},
            format="json",
        )
        assert answer.status_code == 400 and answer.json()["error"] == "Whose: choose one of the choices offered."


@pytest.mark.django_db
def test_the_database_keeps_a_persons_own_goals_apart(form):
    """What the views check, the tables hold too: a person's own goal has no role and a weight, and one name."""
    from django.db import IntegrityError, transaction

    ws, person = form["ws"], Person.objects.get(workspace=form["ws"], user=form["handler"])
    group = KpiGroup.objects.get(id=form["care"])
    when = {"year": 2026, "quarter": 4}
    Kpi.objects.create(workspace=ws, group=group, person=person, weight=10, name="Mentoring", **when)
    for wrong in (
        {"name": "mentoring", "weight": 10},
        {"name": "No weight"},
        {"name": "Both", "weight": 10, "role": form["handler_role"]},
        {"name": "No such quarter", "weight": 10, "quarter": 5},
    ):
        with pytest.raises(IntegrityError), transaction.atomic():
            Kpi.objects.create(workspace=ws, group=group, person=person, **{**when, **wrong})
    # Another quarter has its own goals: the same name is free there.
    Kpi.objects.create(workspace=ws, group=group, person=person, weight=10, name="Mentoring", year=2027, quarter=1)


@pytest.mark.django_db
class TestQuarters:
    """Every quarter has its own goals (ADR 0040)."""

    @pytest.mark.contract
    def test_the_next_quarter_starts_as_a_copy_and_is_changed_on_its_own(self, form):
        head, role_id = form["head"], str(form["handler_role"].id)
        now, later = now_of(form)
        hugo = person_id(form, "handler")
        post(head, "items/", name="Mentor a newcomer", goal_id=form["goal"], person_id=hugo, weight=20)

        ahead = client_for(head).get(BASE + of(later)).json()
        assert ahead["kpis"] == [] and ahead["can_edit"] is True
        assert ahead["quarter"]["label"] == said(later) and ahead["quarter"]["when"] == "ahead"
        assert ahead["quarter"]["copy_from"]["label"] == said(now) and ahead["today"]["label"] == said(now)
        assert [(q["label"], q["goals"]) for q in ahead["quarters"][:2]] == [(said(later), 0), (said(now), 4)]
        assert len(ahead["quarters"]) == 9

        refused = post(form["handler"], "copy/" + of(later), expect=403)
        assert refused["error"] == "Only a line manager or an admin of the workspace changes goals."
        copied = post(head, "copy/" + of(later))
        assert copied["done"] == (
            f"Copied 4 goal(s) of {said(now)} into {said(later)}: 1 role(s), 1 person(s) with goals of their own."
        )
        role = next(r for r in copied["roles"] if r["id"] == role_id)
        assert [(k["name"], k["weight"]) for k in role["form"]] == [("On time", 50), ("Quality", 30), ("Service", 20)]
        own = next(k for k in copied["kpis"] if k["person"])
        assert (own["name"], own["weight"]) == ("Mentor a newcomer", 20)
        # They are goals of their own, not the same rows.
        assert not {k["id"] for k in copied["kpis"]} & set(form["kpi"].values())
        assert Kpi.objects.filter(year=later[0], quarter=later[1]).count() == 4
        again = post(head, "copy/" + of(later), expect=409)
        assert again["error"] == (
            f"Nothing was copied: {said(later)} already has goals for every role and person you may set them for."
        )

        # Changing next quarter's goal leaves this quarter's as it was.
        on_time = next(k["id"] for k in copied["kpis"] if k["name"] == "On time")
        changed = client_for(head).patch(f"{BASE}items/{on_time}/{of(later)}", {"target": "95%"}, format="json")
        assert changed.status_code == 200, changed.json()
        assert next(k for k in changed.json()["kpis"] if k["id"] == on_time)["target"] == "95%"
        today = client_for(head).get(BASE).json()
        assert next(k for k in today["kpis"] if k["name"] == "On time")["target"] == "90% on or before the date"
        assert today["quarter"]["label"] == said(now) and today["quarter"]["copy_from"] is None

        # A goal is added to the next quarter alone, and its form takes only its own goals.
        taken = post(head, "items/" + of(later), expect=409, name="Quality", group_id=form["delivery"], role_id=role_id)
        assert taken["error"] == f'"Handler" has a goal called "Quality" in {said(later)} already.'
        post(head, "items/" + of(later), name="Speed", group_id=form["delivery"], role_id=role_id)
        assert "Speed" not in [k["name"] for k in client_for(head).get(BASE).json()["kpis"]]
        mixed = client_for(head).put(
            f"{BASE}roles/{role_id}/{of(later)}",
            {"kpis": [{"kpi_id": form["kpi"]["On time"], "weight": 100}]},
            format="json",
        )
        assert mixed.status_code == 400
        assert mixed.json()["error"] == (
            f"One of the goals chosen was archived, or is not a goal of {said(later)}: reload the page and "
            "choose again."
        )
        # The next quarter's goals are read on a person's results, and not marked before it begins.
        card = client_for(head).get(scores_url(form, "handler") + of(later)).json()
        assert [row["name"] for row in card["rows"]] == ["On time", "Quality", "Service", "Mentor a newcomer"]
        refused = score(
            head, form, "handler", 400, year=later[0], quarter=later[1], scores=[{"kpi_id": on_time, "mark": "met"}]
        )
        assert refused["error"] == f"{said(later)} has not begun: mark a quarter that has."

    @pytest.mark.contract
    def test_a_quarter_that_ended_keeps_its_goals(self, form):
        head = form["head"]
        now, _ = now_of(form)
        past = kpis.quarter_before(*now)
        give(form, on_time="met")
        # As if the quarter had turned: what was set is last quarter's.
        Kpi.objects.filter(workspace=form["ws"]).update(year=past[0], quarter=past[1])
        KpiScore.objects.filter(workspace=form["ws"]).update(year=past[0], quarter=past[1])

        assert client_for(head).get(BASE).json()["kpis"] == []
        then = client_for(head).get(BASE + of(past)).json()
        assert [k["name"] for k in then["kpis"]] == ["On time", "Quality", "Service"]
        assert then["can_edit"] is False and then["can_edit_goals"] is True and then["quarter"]["when"] == "past"
        assert not any(role["can_edit"] for role in then["roles"])
        on_time = form["kpi"]["On time"]
        ended = (
            f"{said(past)} has ended: its goals are kept as they were. Change the goals of {said(now)} or of a "
            "later quarter."
        )
        for refused in (
            client_for(head).patch(f"{BASE}items/{on_time}/", {"name": "Late"}, format="json"),
            client_for(head).post(f"{BASE}items/{on_time}/archive/", {}, format="json"),
            client_for(head).put(f"{BASE}roles/{form['handler_role'].id}/{of(past)}", {"kpis": []}, format="json"),
            client_for(head).post(f"{BASE}copy/{of(past)}", {}, format="json"),
            client_for(head).post(
                f"{BASE}items/{of(past)}",
                {"name": "New", "group_id": form["delivery"], "role_id": str(form["handler_role"].id)},
                format="json",
            ),
        ):
            assert refused.status_code == 409 and refused.json()["error"] == ended, refused.json()

        # Its marks are read with its goals, and may still be given; this quarter has no goal yet.
        card = client_for(head).get(scores_url(form, "handler") + of(past)).json()
        assert [(row["name"], row["mark"]) for row in card["rows"]] == [
            ("On time", "met"),
            ("Quality", None),
            ("Service", None),
        ]
        late = score(
            head, form, "handler", year=past[0], quarter=past[1], scores=[{"kpi_id": on_time, "mark": "exceeded"}]
        )
        assert late["rows"][0]["mark"] == "exceeded"
        assert client_for(head).get(scores_url(form, "handler")).json()["rows"] == []
        # This quarter starts from last quarter's.
        today = client_for(head).get(BASE).json()
        assert today["quarter"]["copy_from"]["label"] == said(past)
        assert len(post(head, "copy/")["kpis"]) == 3

    def test_a_widget_set_on_a_goal_follows_it_by_name(self, form):
        head = form["head"]
        now, _ = now_of(form)
        past = kpis.quarter_before(*now)
        give(form, on_time="exceeded")
        Kpi.objects.filter(workspace=form["ws"]).update(year=past[0], quarter=past[1])
        KpiScore.objects.filter(workspace=form["ws"]).update(year=past[0], quarter=past[1])
        copied = post(head, "copy/")
        on_time = next(k["id"] for k in copied["kpis"] if k["name"] == "On time")
        score(head, form, "handler", scores=[{"kpi_id": on_time, "mark": "met"}])
        access = access_of(head, form["ws"])
        config = {"whose": f"person:{person_id(form, 'handler')}", "kpi": f"kpi:{on_time}", "compare": True}
        found = kpi_widgets.score_data(access, config)
        assert (found["value"], found["before"]) == (1, 2)
