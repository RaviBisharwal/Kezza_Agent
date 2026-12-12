from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.models.branch import Branch
from app.models.domain_audit_event import DomainAuditEvent
from app.models.patient import Patient
from app.models.user import User
from app.services.session_service import issue_access_token


@pytest.fixture
def clinic(client, db_session):
    roles = {"owner": "admin", "admin": "admin", "patient": "patient", "other": "patient",
             "reception": "patient", "doctor": "patient", "agent": "agent"}
    users = {name: User(full_name=name, phone_e164=f"+9198050060{i:02d}", role=role, is_super_admin=name == "owner")
             for i, (name, role) in enumerate(roles.items())}
    branches = [Branch(code=code, name=code, city=code) for code in ("Test Jaipur", "Test Sikar")]
    db_session.add_all([*users.values(), *branches])
    db_session.flush()
    db_session.add_all([Patient(user_id=users[name].id) for name in ("patient", "other")])
    tokens = {name: issue_access_token(user, db_session) for name, user in users.items()}
    db_session.commit()

    def api(method, endpoint, role, payload=None):
        headers = {"Authorization": f"Bearer {tokens[role]}"} if role else {}
        return client.request(method, f"/api/v1{endpoint}", headers=headers, json=payload)

    return api, users, [str(branch.id) for branch in branches]


def new_doctor(api, branch, name="Test doctor"):
    response = api("POST", "/admin/doctors", "owner", {
        "name": name, "specialization": "Dermatology", "branch_id": branch,
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


def new_slot(api, doctor, start, actor="owner"):
    return api("POST", f"/admin/doctors/{doctor}/slots", actor, {
        "starts_at": start.isoformat(), "ends_at": (start + timedelta(minutes=30)).isoformat(),
    })


def book(api, actor, slot):
    return api("POST", "/appointments", actor, {"slot_id": slot})


def grant(api, user, branch, role, doctor=None, actor="owner"):
    return api("PUT", "/admin/clinical/staff", actor, {
        "user_id": str(user.id), "branch_id": branch, "role": role, "doctor_id": doctor,
    })


def test_booking_lifecycle_and_scope(clinic, db_session):
    api, _, branches = clinic
    doctor = new_doctor(api, branches[0])
    other_doctor = new_doctor(api, branches[1])
    start = datetime.now(timezone.utc) + timedelta(days=1)
    current = new_slot(api, doctor, start).json()["id"]
    future = new_slot(api, doctor, start + timedelta(minutes=45)).json()["id"]
    overlapping = new_slot(api, other_doctor, start + timedelta(minutes=10)).json()["id"]
    assert new_slot(api, doctor, start + timedelta(minutes=15)).status_code == 409
    assert api("GET", "/doctors", None).status_code == 401
    assert api("GET", "/doctors", "agent").status_code == 403
    response = book(api, "patient", current)
    assert response.status_code == 201, response.text
    appointment = response.json()["id"]
    assert response.json()["status"] == "requested"
    assert "patient_name" not in response.json()
    assert book(api, "patient", current).json()["id"] == appointment
    assert book(api, "other", current).status_code == 409
    assert book(api, "patient", overlapping).status_code == 409
    assert api("GET", "/appointments", "other").json() == []
    assert [item["id"] for item in api("GET", f"/doctors/{doctor}/slots", "patient").json()] == [future]
    assert api("PATCH", f"/appointments/{appointment}", "other", {"status": "cancelled"}).status_code == 404
    assert api("PATCH", f"/appointments/{appointment}", "patient", {"status": "completed"}).status_code == 403
    result = api("PATCH", f"/appointments/{appointment}", "patient", {"status": "rescheduled", "slot_id": future})
    assert result.status_code == 200, result.text
    assert result.json()["slot_id"] == future and result.json()["status"] == "rescheduled"
    assert api("PATCH", f"/appointments/{appointment}", "patient", {"status": "cancelled"}).status_code == 200
    assert book(api, "other", future).status_code == 201
    assert api("GET", "/appointments?upcoming=true", "patient").json() == []
    assert set(db_session.scalars(select(DomainAuditEvent.action).where(DomainAuditEvent.entity_kind == "appointment"))) == {
        "appointment.requested", "appointment.rescheduled", "appointment.cancelled",
    }


def test_staff_rights_are_branch_and_doctor_scoped(clinic):
    api, users, branches = clinic
    first = new_doctor(api, branches[0])
    peer = new_doctor(api, branches[0], "Branch peer")
    second = new_doctor(api, branches[1])
    tomorrow = datetime.now(timezone.utc) + timedelta(days=2)
    visits = [book(api, "patient", new_slot(api, doctor, tomorrow + timedelta(hours=index)).json()["id"]).json()["id"]
              for index, doctor in enumerate((first, peer, second))]
    assert api("GET", "/admin/appointments", "admin").status_code == 403
    assert grant(api, users["reception"], branches[0], "receptionist", actor="admin").status_code == 403
    assert grant(api, users["agent"], branches[0], "receptionist").status_code == 404
    assert grant(api, users["reception"], branches[0], "receptionist").status_code == 200
    assert [branch["id"] for branch in api("GET", "/admin/clinical/scope", "reception").json()["branches"]] == [branches[0]]
    assert {branch["id"] for branch in api("GET", "/admin/clinical/scope", "owner").json()["branches"]} == set(branches)
    assert grant(api, users["doctor"], branches[1], "doctor", first).status_code == 422
    assert grant(api, users["doctor"], branches[0], "doctor", first).status_code == 200

    def visit_ids(actor):
        response = api("GET", "/admin/appointments", actor)
        assert response.status_code == 200, response.text
        return {row["id"] for row in response.json()}

    assert visit_ids("owner") == set(visits)
    assert visit_ids("reception") == set(visits[:2])
    assert visit_ids("doctor") == {visits[0]}
    assert api("PATCH", f"/admin/appointments/{visits[2]}", "reception", {"status": "confirmed"}).status_code == 404
    confirmed = api("PATCH", f"/admin/appointments/{visits[0]}", "reception", {"status": "confirmed"})
    assert confirmed.status_code == 200 and confirmed.json()["patient_name"] == "patient"
    assert new_slot(api, peer, tomorrow + timedelta(days=1), "doctor").status_code == 404
    assert new_slot(api, first, tomorrow + timedelta(days=1), "doctor").status_code == 201
    assert api("GET", "/admin/overview", "reception").status_code == 403
    assert api("DELETE", f"/admin/clinical/staff/{users['reception'].id}/{branches[0]}", "owner").status_code == 204
    assert api("GET", "/admin/appointments", "reception").status_code == 403


def test_doctor_update_and_slot_withdrawal_preserve_existing_bookings(clinic):
    api, _, branches = clinic
    doctor = new_doctor(api, branches[0])
    tomorrow = datetime.now(timezone.utc) + timedelta(days=1)
    first = new_slot(api, doctor, tomorrow).json()["id"]
    second = new_slot(api, doctor, tomorrow + timedelta(hours=1)).json()["id"]
    visit = book(api, "patient", first).json()["id"]
    doctor_path = f"/admin/doctors/{doctor}"
    assert api("PATCH", doctor_path, "owner", {"is_active": False}).status_code == 409
    assert api("DELETE", f"{doctor_path}/slots/{first}", "owner").status_code == 409
    assert api("DELETE", f"{doctor_path}/slots/{second}", "owner").status_code == 204
    assert book(api, "other", second).status_code == 404
    assert new_slot(api, doctor, tomorrow + timedelta(hours=1)).status_code == 201
    assert api("PATCH", f"/appointments/{visit}", "patient", {"status": "cancelled"}).status_code == 200
    changed = api("PATCH", doctor_path, "owner", {"is_active": False, "name": "Former provider"})
    assert changed.status_code == 200 and changed.json()["is_active"] is False
    assert api("GET", "/doctors", "patient").json() == []
    staff_list = api("GET", "/admin/doctors", "owner").json()
    assert staff_list[0]["name"] == "Former provider" and staff_list[0]["is_active"] is False
