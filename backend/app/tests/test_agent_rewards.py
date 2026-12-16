import uuid
from datetime import datetime, timezone

import pytest
from sqlalchemy import select

from app.models.agent import Agent
from app.models.domain_audit_event import DomainAuditEvent
from app.models.payment import Payment
from app.models.referral import Referral
from app.models.user import User
from app.services.agent_reward_service import add_treatment_review, grant_agent_points
from app.tests.test_lead_date import access_headers, lead_accounts, lead_payload


WALLET = "/api/v1/wallet/agent/rewards"
ADMIN = "/api/v1/admin/rewards"
VERIFY = {"X-Payment-Verification-Key": "test-only-payment-key-for-automated-journey"}


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


def add_referred_patient(client, agent, phone):
    payload = lead_payload(patient_phone_e164=phone)
    lead = ok(client.post("/api/v1/referrals/lead", headers=agent, json=payload))
    assert client.post("/api/v1/referrals/lead", headers=agent, json=payload).status_code == 400
    ok(client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}))
    verify = ok(client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": "123456"}))
    registration = ok(client.post("/api/v1/auth/register", json={
        "full_name": "Test Patient", "phone_e164": phone, "role": "patient",
        "registration_token": verify["registration_token"],
    }))
    return registration["user"]["patient_id"], lead["id"]


def review_legacy_payment(client, db, admin, patient_id, referral_id, collected_paise, approved_paise):
    now = datetime.now(timezone.utc)
    referral = db.get(Referral, uuid.UUID(referral_id))
    payment = Payment(patient_id=uuid.UUID(patient_id), referral_id=referral.id, treatment_name="Consultation",
                      amount_minor_units=collected_paise, payment_reference=str(uuid.uuid4()), verified_at=now)
    db.add(payment)
    db.flush()
    add_treatment_review(referral, payment, now, db)
    db.commit()
    reviews = ok(client.get(f"{ADMIN}/treatments", headers=admin))
    row = next(item for item in reviews if item["referral_id"] == referral_id)
    url = f"{ADMIN}/treatments/{row['id']}/review"
    ok(client.post(url, headers=admin, json={
        "decision": "approve", "approved_amount_minor_units": approved_paise, "reason": "Clinic invoice checked",
    }))
    return payment.id


def test_two_patient_claim_carryover_and_fulfilment(client, db_session):
    agent, admin = lead_accounts(db_session)
    first, first_ref = add_referred_patient(client, agent, "+919800000121")
    second, second_ref = add_referred_patient(client, agent, "+919800000122")
    wallet = lambda: ok(client.get(WALLET, headers=agent))
    assert wallet()["referral_points"] == 200
    review_legacy_payment(client, db_session, admin, first, first_ref, 6_000_000, 6_000_000)
    assert wallet()["claimable_blocks"] == 0
    request = {"request_id": str(uuid.uuid4())}
    assert client.post(WALLET + "/claims", headers=agent, json=request).status_code in (400, 409, 422)
    second_payment = review_legacy_payment(client, db_session, admin, second, second_ref, 6_500_000, 6_000_000)
    assert wallet()["treatment_coin_hundredths"] == 12_000_000
    assert wallet()["claimable_blocks"] == 1
    claimed = ok(client.post(WALLET + "/claims", headers=agent, json=request))
    repeated = ok(client.post(WALLET + "/claims", headers=agent, json=request))
    assert claimed["id"] == repeated["id"]
    assert claimed["cash_minor_units"] == claimed["treatment_credit_minor_units"] == 500_000
    after = wallet()
    assert after["referral_points"] == 200
    assert after["treatment_coin_hundredths"] == 2_000_000
    assert after["claimable_blocks"] == 0 and len(after["claims"]) == 1
    assert all("payment_reference" not in treatment for treatment in after["treatments"])
    endpoint = f"{ADMIN}/claims/{claimed['id']}/settlements"
    payload = {"kind": "treatment", "amount_minor_units": 125_000, "reference": "CLINIC-101", "request_id": str(uuid.uuid4())}
    assert client.post(endpoint, headers=agent, json=payload).status_code == 403
    ok(client.post(endpoint, headers=admin, json=payload))
    ok(client.post(endpoint, headers=admin, json=payload))
    assert "reference" not in wallet()["claims"][0]["settlements"][0]
    too_much = {**payload, "request_id": str(uuid.uuid4()), "reference": "CLINIC-102", "amount_minor_units": 375_001}
    assert client.post(endpoint, headers=admin, json=too_much).status_code in (400, 409, 422)
    ok(client.post(f"/api/v1/payments/{second_payment}/refund", headers=VERIFY, json={"reason": "Treatment refunded"}))
    assert wallet()["claimable_blocks"] == 0
    assert client.post(endpoint, headers=admin, json={**payload, "request_id": str(uuid.uuid4()), "reference": "CLINIC-103"}).status_code in (400, 409, 422)
    events = db_session.scalars(select(DomainAuditEvent)).all()
    assert [event.action for event in events].count("agent.reward_claimed") == 1
    assert [event.action for event in events].count("reward_claim.settled") == 1


def test_manual_agent_grant_requires_super_admin_and_is_idempotent(client, db_session):
    agent, admin = lead_accounts(db_session)
    profile = db_session.scalar(select(Agent))
    endpoint = f"{ADMIN}/agents/{profile.id}/points"
    payload = {"points": 130, "reason": "Agent recognition", "request_id": str(uuid.uuid4())}
    assert client.post(endpoint, headers=admin, json=payload).status_code == 403
    super_admin = User(full_name="Test Super Admin", phone_e164="+919800000123", role="admin", is_super_admin=True)
    db_session.add(super_admin)
    db_session.commit()
    headers = access_headers(super_admin, db_session)
    ok(client.post(endpoint, headers=headers, json=payload))
    ok(client.post(endpoint, headers=headers, json=payload))
    wallet = ok(client.get(WALLET, headers=agent))
    assert wallet["manual_points"] == 130
    assert wallet["claimable_blocks"] == 0


def test_manual_agent_grant_is_limited_and_needs_a_written_reason(client, db_session):
    agent, _ = lead_accounts(db_session)
    agent_id = db_session.scalar(select(Agent.id))
    endpoint = f"{ADMIN}/agents/{agent_id}/points"
    super_admin = User(full_name="Test Super Admin", phone_e164="+919800000123", role="admin", is_super_admin=True)
    db_session.add(super_admin)
    db_session.commit()
    headers = access_headers(super_admin, db_session)
    payload = {"points": 1_000_000, "reason": "  Annual award  ", "request_id": str(uuid.uuid4())}

    for change in ({"points": 1_000_001}, {"points": 0}, {"reason": "     "}):
        assert client.post(endpoint, headers=headers, json={**payload, **change}).status_code == 422, change
    with pytest.raises(ValueError, match="1,000,000"):
        grant_agent_points(agent_id, super_admin.id, 1_000_001, "Annual award", uuid.uuid4(), db_session)
    assert ok(client.get(WALLET, headers=agent))["manual_points"] == 0

    assert ok(client.post(endpoint, headers=headers, json=payload))["reason"] == "Annual award"
    assert ok(client.get(WALLET, headers=agent))["manual_points"] == 1_000_000
