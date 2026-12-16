from datetime import date

from sqlalchemy import select

from app.models.agent import Agent
from app.models.referral import Referral, today_ist
from app.models.user import User
from app.services.session_service import issue_access_token


def access_headers(user: User, db_session) -> dict[str, str]:
    return {"Authorization": f"Bearer {issue_access_token(user, db_session)}"}


def lead_accounts(db_session):
    agent_user = User(full_name="Test Agent", phone_e164="+919812300001", role="agent")
    admin_user = User(full_name="Test Admin", phone_e164="+919812300002", role="admin")
    db_session.add_all([agent_user, admin_user])
    db_session.flush()
    agent = Agent(user_id=agent_user.id, agent_code="AGT-CALENDAR", status="active")
    db_session.add(agent)
    headers = access_headers(agent_user, db_session), access_headers(admin_user, db_session)
    db_session.commit()
    return headers


def lead_payload(**fields):
    return {
        "patient_name": "Test Patient",
        "patient_phone_e164": "+919812300003",
        "service_interest": "Consultation",
        **fields,
    }


def test_referral_date_and_export_consent_persist_through_patient_signup(client, db_session):
    agent, admin = lead_accounts(db_session)
    payload = lead_payload(referral_date="2024-02-29", visit_date="2024-03-04", sheet_export_consent=True)
    response = client.post("/api/v1/referrals/lead", headers=agent, json=payload)
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["referral_date"] == "2024-02-29"
    assert saved["visit_date"] == "2024-03-04"
    assert saved["created_at"][:10] != saved["referral_date"]

    record = db_session.scalar(select(Referral))
    assert record.referral_date == date(2024, 2, 29)
    consented_at = record.sheet_export_consented_at
    assert consented_at is not None

    phone = payload["patient_phone_e164"]
    assert client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 200
    verify = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": "123456"})
    assert verify.status_code == 200
    registration = client.post("/api/v1/auth/register", json={
        "phone_e164": phone, "full_name": "Registered Patient", "role": "patient",
        "registration_token": verify.json()["registration_token"],
    })
    assert registration.status_code == 200, registration.text

    db_session.refresh(record)
    assert record.patient_user_id is not None
    assert record.referral_date == date(2024, 2, 29)
    assert record.visit_date == date(2024, 3, 4)
    assert record.patient_name == payload["patient_name"]
    assert record.sheet_export_consented_at == consented_at
    assert client.get("/api/v1/referrals", headers=agent).json()[0]["referral_date"] == saved["referral_date"]
    admin_referral = client.get("/api/v1/admin/referrals", headers=admin).json()[0]
    assert admin_referral["referral_date"] == saved["referral_date"]
    assert admin_referral["visit_date"] == saved["visit_date"]
    assert admin_referral["patient_name"] == payload["patient_name"]


def test_legacy_leads_use_today_ist_and_record_no_consent_they_did_not_send(client, db_session):
    agent, _ = lead_accounts(db_session)
    before = today_ist()
    response = client.post("/api/v1/referrals/lead", headers=agent, json=lead_payload())
    assert response.status_code == 200, response.text
    saved_date = date.fromisoformat(response.json()["referral_date"])
    assert before <= saved_date <= today_ist()
    assert db_session.scalar(select(Referral)).sheet_export_consented_at is None
    # The clinic's sheet takes every lead, so the receipt never says that this one stays out.
    assert response.json()["sheet_export_state"] == "awaiting_configuration"


def test_referral_rejects_invalid_date_and_non_boolean_consent(client, db_session):
    agent, _ = lead_accounts(db_session)
    for invalid in (
        {"referral_date": "2026-02-30"},
        {"referral_date": "2026-11-22T00:00:00Z"},
        {"visit_date": "2026-02-30"},
        {"sheet_export_consent": "true"},
    ):
        response = client.post("/api/v1/referrals/lead", headers=agent, json=lead_payload(**invalid))
        assert response.status_code == 422, response.text
    assert db_session.scalar(select(Referral)) is None
