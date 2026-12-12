from uuid import UUID, uuid4

from sqlalchemy import select

from app.models.agent import Agent
from app.models.domain_audit_event import DomainAuditEvent
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.referral import Referral
from app.models.user import User
from app.tests.test_lead_date import access_headers, lead_accounts, lead_payload

LEADS = "/api/v1/referrals/lead"


def test_agent_routes_stay_within_the_current_active_assignment(client, db_session):
    first, _ = lead_accounts(db_session)
    other_user = User(full_name="Other Agent", phone_e164="+919812300004", role="agent")
    db_session.add(other_user)
    db_session.flush()
    other_agent = Agent(user_id=other_user.id, agent_code="AGT-OTHER", status="active")
    db_session.add(other_agent)
    db_session.commit()
    other = access_headers(other_user, db_session)

    assert client.get("/api/v1/referrals").status_code == 401
    assert client.get("/api/v1/admin/overview", headers=other).status_code == 403
    assert client.get("/api/v1/admin/rewards/claims", headers=other).status_code == 403

    saved = client.post(LEADS, headers=first, json=lead_payload())
    assert saved.status_code == 200, saved.text
    assert client.get("/api/v1/referrals", headers=other).json() == []
    assert client.get("/api/v1/wallet/agent/rewards", headers=other).json()["referral_points"] == 0

    other_agent.status = "suspended"
    db_session.commit()
    for path in ("/referrals", "/referrals/my-code", "/referrals/branches", "/wallet/agent", "/wallet/agent/rewards"):
        assert client.get(f"/api/v1{path}", headers=other).status_code == 403
    assert client.post(LEADS, headers=other, json=lead_payload()).status_code == 403
    assert client.post("/api/v1/wallet/agent/rewards/claims", headers=other,
                       json={"request_id": str(uuid4())}).status_code == 403


def test_lead_conflicts_do_not_attach_existing_accounts_or_disclose_other_referral_ids(client, db_session):
    agent, _ = lead_accounts(db_session)
    other_user = User(full_name="Other Agent", phone_e164="+919812300004", role="agent")
    patient_user = User(full_name="Existing Patient", phone_e164="+919812300005", role="patient")
    db_session.add_all([other_user, patient_user])
    db_session.flush()
    db_session.add_all([
        Agent(user_id=other_user.id, agent_code="AGT-OTHER", status="active"),
        Patient(user_id=patient_user.id),
    ])
    db_session.commit()

    created = client.post(LEADS, headers=agent, json=lead_payload())
    assert created.status_code == 200, created.text
    own_retry = client.post(LEADS, headers=agent, json=lead_payload())
    assert own_retry.json()["referral_id"] == created.json()["id"]

    other = access_headers(other_user, db_session)
    other_retry = client.post(LEADS, headers=other, json=lead_payload())
    existing = client.post(LEADS, headers=other, json=lead_payload(patient_phone_e164=patient_user.phone_e164))
    assert (other_retry.status_code, other_retry.json()) == (existing.status_code, existing.json())
    assert existing.status_code == 400
    assert "referral_id" not in existing.json()
    assert db_session.scalar(select(Referral).where(Referral.patient_user_id == patient_user.id)) is None
    assert client.get("/api/v1/referrals/patient-attribution", headers=other).status_code == 403


def test_consent_and_mutation_audit_are_recorded_with_the_referral(client, db_session, monkeypatch):
    monkeypatch.setattr("app.api.v1.endpoints.referrals.APP_ENV", "production")
    agent, admin = lead_accounts(db_session)
    assert client.post(LEADS, headers=agent, json=lead_payload()).status_code == 422
    assert client.post(LEADS, headers=agent, json=lead_payload(follow_up_consent="true")).status_code == 422

    saved = client.post(LEADS, headers=agent, json=lead_payload(follow_up_consent=True))
    assert saved.status_code == 200, saved.text
    assert "follow_up_consented_at" not in saved.json()
    referral_id = UUID(saved.json()["id"])
    assert db_session.get(Referral, referral_id).follow_up_consented_at is not None

    branch_body = {"code": "CLINIC", "name": "Clinic", "city": "Jaipur"}
    assert client.post("/api/v1/admin/branches", headers=agent, json=branch_body).status_code == 403
    branch = client.post("/api/v1/admin/branches", headers=admin, json=branch_body)
    assert branch.status_code == 201, branch.text
    branch_id = branch.json()["branch_id"]
    path = f"/api/v1/admin/referrals/{referral_id}/branch"
    for _ in range(2):
        assigned = client.patch(path, headers=admin, json={"branch_id": branch_id})
        assert assigned.status_code == 200, assigned.text

    agent_user_id = db_session.scalar(select(User.id).where(User.role == "agent"))
    admin_user_id = db_session.scalar(select(User.id).where(User.role == "admin"))
    events = db_session.scalars(select(DomainAuditEvent)).all()
    assert len(events) == 3
    assert {(event.action, event.actor_kind, event.actor_user_id, event.entity_id) for event in events} == {
        ("referral.created", "agent", agent_user_id, referral_id),
        ("branch.created", "admin", admin_user_id, UUID(branch_id)),
        ("referral.branch_assigned", "admin", admin_user_id, referral_id),
    }


def test_payment_history_is_patient_owned_and_excludes_internal_refund_notes(client, db_session):
    first_user = User(full_name="First Patient", phone_e164="+919812300006", role="patient")
    second_user = User(full_name="Second Patient", phone_e164="+919812300007", role="patient")
    db_session.add_all([first_user, second_user])
    db_session.flush()
    first = Patient(user_id=first_user.id)
    second = Patient(user_id=second_user.id)
    db_session.add_all([first, second])
    db_session.flush()
    mine = Payment(patient_id=first.id, treatment_name="My treatment", amount_minor_units=2000,
                   payment_reference="PATIENT-RECEIPT", status="refunded", refund_reason="Internal note")
    theirs = Payment(patient_id=second.id, treatment_name="Other treatment", amount_minor_units=4000,
                     payment_reference="OTHER-RECEIPT")
    db_session.add_all([mine, theirs])
    db_session.commit()

    history = client.get("/api/v1/payments/history", headers=access_headers(first_user, db_session))
    assert history.status_code == 200, history.text
    payment, = history.json()
    assert payment["id"] == str(mine.id)
    assert payment["payment_reference"] == "PATIENT-RECEIPT"
    assert "refund_reason" not in payment
