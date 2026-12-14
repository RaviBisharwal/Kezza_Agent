from uuid import UUID, uuid4

from sqlalchemy import func, select

from app.models.agent import Agent
from app.models.branch import Branch
from app.models.commission import CommissionLedger
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.referral import Referral
from app.models.treatment_payment_correction import TreatmentPaymentCorrection
from app.tests.test_lead_date import lead_accounts, lead_payload


VERIFY = {"X-Payment-Verification-Key": "test-only-payment-key-for-automated-journey"}


def _register_patient(client, phone):
    assert client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 200
    verify = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": "123456"})
    assert verify.status_code == 200
    response = client.post("/api/v1/auth/register", json={
        "phone_e164": phone, "full_name": "Verified Patient Name", "role": "patient",
        "registration_token": verify.json()["registration_token"],
    })
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_admin_treatment_awards_agent_points_and_commission_without_patient_coins(client, db_session):
    agent_headers, admin_headers = lead_accounts(db_session)
    branch = Branch(code="MANUAL", name="Manual Treatment Clinic", city="Jaipur")
    db_session.add(branch)
    db_session.commit()
    lead_data = lead_payload(preferred_branch_id=str(branch.id), patient_name="Agent-entered Patient Name")
    lead = client.post("/api/v1/referrals/lead", headers=agent_headers, json=lead_data)
    assert lead.status_code == 200, lead.text
    referral_id = lead.json()["id"]
    commission_queue = "/api/v1/admin/commissions/pending"
    assert client.get(commission_queue, headers=admin_headers).json() == []
    url = f"/api/v1/admin/referrals/{referral_id}/treatment"
    payload = {"amount_rupees": "40000.00", "request_id": referral_id}
    assert client.post(url, headers=agent_headers, json=payload).status_code == 403
    assert client.post(url, headers=admin_headers, json={**payload, "patient_coins": 40_000}).status_code == 422

    recorded = client.post(url, headers=admin_headers, json=payload)
    assert recorded.status_code == 200, recorded.text
    receipt = recorded.json()
    assert receipt["amount_minor_units"] == 4_000_000
    assert receipt["credit_status"] == "none"
    assert receipt["patient_coins"] == 0
    assert client.post(url, headers=admin_headers, json=payload).json() == receipt
    assert client.post(url, headers=admin_headers, json={**payload, "amount_rupees": "40001"}).status_code == 409
    assert client.post(url, headers=admin_headers, json={**payload, "request_id": str(uuid4())}).status_code == 409
    assert db_session.scalar(select(func.count(Payment.id))) == 1
    assert db_session.scalar(select(func.count(CommissionLedger.id))) == 1
    commission, = client.get(commission_queue, headers=admin_headers).json()
    assert commission["patient_name"] == lead_data["patient_name"]
    assert commission["branch_name"] == branch.name
    assert commission["treatment_amount_minor_units"] == 4_000_000
    assert commission["tier_percent"] == 10 and commission["amount_minor_units"] == 400_000
    assert client.get(commission_queue, headers=agent_headers).status_code == 403
    agent_wallet = "/api/v1/wallet/agent"
    agent_rewards = "/api/v1/wallet/agent/rewards"
    earnings = client.get(agent_wallet, headers=agent_headers).json()
    assert earnings["pending_minor_units"] == 400_000 and earnings["ledger"][0]["treatment_points"] == 40_000
    rewards = client.get(agent_rewards, headers=agent_headers).json()
    assert rewards["pending_treatment_points"] == 40_000 and rewards["total_earned_points"] == 100
    assert rewards["treatment_points"] == 0
    approval = client.post(f"/api/v1/admin/commissions/{commission['commission_id']}/approve", headers=admin_headers)
    assert approval.status_code == 200 and approval.json()["status"] == "approved"
    rewards = client.get(agent_rewards, headers=agent_headers).json()
    assert rewards["total_earned_points"] == 40_100 and rewards["treatment_points"] == 40_000
    assert rewards["pending_treatment_points"] == rewards["claimable_blocks"] == 0
    assert db_session.scalar(select(func.count(PointsLedger.id))) == 0
    wallet_search = "/api/v1/admin/patients/search"
    wallet_history = "/api/v1/admin/patients/treatments"
    pending, = client.get(wallet_search, headers=admin_headers).json()
    assert pending["referral_id"] == referral_id and pending["patient_id"] is None
    assert pending["treatment_paid_minor_units"] == 4_000_000
    assert pending["pending_treatment_coins"] == pending["total_points"] == 0
    assert pending["wallet_status"] == "pending_signup"
    assert client.get(wallet_search, headers=agent_headers).status_code == 403
    assert client.get(wallet_history, headers=agent_headers, params={"referral_id": referral_id}).status_code == 403
    assert client.get(wallet_history, headers=admin_headers).status_code == 422
    pending_history, = client.get(wallet_history, headers=admin_headers, params={"referral_id": referral_id}).json()
    assert pending_history["payment_id"] == receipt["payment_id"]
    assert pending_history["amount_minor_units"] == 4_000_000 and pending_history["credit_status"] == "none"
    agent_row = client.get("/api/v1/admin/agents", headers=admin_headers).json()[0]
    branch_response = client.get("/api/v1/admin/reports/branches", headers=admin_headers, params={
        "agent_id": agent_row["agent_id"],
    })
    assert branch_response.status_code == 200, branch_response.text
    row, = branch_response.json()
    assert row["verified_revenue_minor_units"] == 4_000_000
    assert row["referrals_received"] == row["successful_conversions"] == 1
    assert row["patient_loyalty_points_issued"] == 0

    patient_headers = _register_patient(client, lead_data["patient_phone_e164"])
    assert client.post(url, headers=patient_headers, json=payload).status_code == 403
    wallet = client.get("/api/v1/wallet/patient", headers=patient_headers).json()
    assert wallet["total_points"] == 0
    assert client.post(url, headers=admin_headers, json=payload).json()["credit_status"] == "none"
    assert db_session.scalar(select(func.count(PointsLedger.id))) == 0
    assert db_session.get(Referral, UUID(referral_id)).patient_name == lead_data["patient_name"]
    assert client.get("/api/v1/wallet/agent/rewards", headers=agent_headers).json()["referral_points"] == 100
    active, = client.get(wallet_search, headers=admin_headers, params={"query": "Agent-entered"}).json()
    assert active["wallet_status"] == "active" and active["referral_id"] == referral_id
    assert active["total_points"] == active["credit_minor_units"] == 0
    assert active["pending_treatment_coins"] == 0 and active["treatment_paid_minor_units"] == 4_000_000
    active_history, = client.get(wallet_history, headers=admin_headers, params={"patient_id": active["patient_id"]}).json()
    assert active_history["credit_status"] == "none" and active_history["patient_coins"] == 0

    refund = client.post(f"/api/v1/payments/{receipt['payment_id']}/refund", headers=VERIFY, json={"reason": "Clinic refunded payment"})
    assert refund.status_code == 200, refund.text
    assert refund.json()["reversed_points"] == 0
    assert refund.json()["reversed_commission_minor_units"] == 400_000
    assert client.post(url, headers=admin_headers, json=payload).json()["credit_status"] == "refunded"
    assert client.get("/api/v1/wallet/patient", headers=patient_headers).json()["total_points"] == 0
    earnings = client.get(agent_wallet, headers=agent_headers).json()
    assert earnings["approved_minor_units"] == 0 and all(row["treatment_points"] is None for row in earnings["ledger"])
    assert client.get(agent_rewards, headers=agent_headers).json()["total_earned_points"] == 100
    refunded, = client.get(wallet_search, headers=admin_headers).json()
    assert refunded["treatment_count"] == 1 and refunded["treatment_paid_minor_units"] == refunded["total_points"] == 0
    refunded_history, = client.get(wallet_history, headers=admin_headers, params={"referral_id": referral_id}).json()
    assert refunded_history["credit_status"] == "refunded" and refunded_history["amount_minor_units"] == 4_000_000


def test_signup_links_legacy_treatment_without_issuing_its_unissued_patient_coins(client, db_session):
    agent_headers, admin_headers = lead_accounts(db_session)
    lead_data = lead_payload()
    lead = client.post("/api/v1/referrals/lead", headers=agent_headers, json=lead_data)
    assert lead.status_code == 200, lead.text
    referral_id = lead.json()["id"]
    recorded = client.post(f"/api/v1/admin/referrals/{referral_id}/treatment", headers=admin_headers, json={
        "amount_rupees": "1250.00", "request_id": referral_id,
    })
    assert recorded.status_code == 200, recorded.text
    payment = db_session.get(Payment, UUID(recorded.json()["payment_id"]))
    # Simulate a pending award imported from the former treatment workflow.
    payment.patient_coins = 250
    db_session.commit()
    patient_headers = _register_patient(client, lead_data["patient_phone_e164"])
    wallet = client.get("/api/v1/wallet/patient", headers=patient_headers).json()
    assert wallet["total_points"] == 0
    assert wallet["ledger"] == []
    history, = client.get("/api/v1/admin/patients/treatments", headers=admin_headers, params={"referral_id": referral_id}).json()
    assert history["credit_status"] == "none" and history["patient_coins"] == 0
    assert payment.patient_id is not None and payment.patient_coins == 0


def test_custom_agent_rate_and_approval_amount_guard(client, db_session):
    agent, admin = lead_accounts(db_session)
    db_session.scalar(select(Agent)).treatment_commission_percent = 5
    db_session.commit()

    lead = client.post("/api/v1/referrals/lead", headers=agent, json=lead_payload())
    assert lead.status_code == 200, lead.text
    referral_id = lead.json()["id"]
    payment = client.post(f"/api/v1/admin/referrals/{referral_id}/treatment", headers=admin, json={
        "amount_rupees": "100000.00", "request_id": referral_id,
    })
    assert payment.status_code == 200, payment.text
    queue = "/api/v1/admin/commissions/pending"
    commission, = client.get(queue, headers=admin).json()
    assert commission["tier_percent"] == 5 and commission["amount_minor_units"] == 500_000
    approve = f"/api/v1/admin/commissions/{commission['commission_id']}/approve"
    assert client.post(approve, headers=admin, json={"expected_amount_minor_units": 1_000_000}).status_code == 409
    assert client.get(queue, headers=admin).json() == [commission]
    assert client.post(approve, headers=admin, json={"expected_amount_minor_units": 500_000}).status_code == 200
    assert client.get(queue, headers=admin).json() == []


def test_admin_can_edit_referral_and_correct_pending_treatment_with_audit(client, db_session):
    agent, admin = lead_accounts(db_session)
    branch = Branch(code="EDIT", name="Edit Clinic", city="Jaipur")
    db_session.add(branch)
    db_session.commit()
    lead = lead_payload()
    referral_id = client.post("/api/v1/referrals/lead", headers=agent, json=lead).json()["id"]
    path = f"/api/v1/admin/referrals/{referral_id}"

    changes = {"patient_name": "Corrected Patient", "service_interest": "Updated consultation",
               "visit_date": "2027-01-12", "branch_id": str(branch.id)}
    assert client.patch(path, headers=agent, json=changes).status_code == 403
    assert client.patch(path, headers=admin, json={**changes, "patient_phone_e164": "+919800000055"}).status_code == 422
    edited = client.patch(path, headers=admin, json=changes)
    assert edited.status_code == 200, edited.text
    assert edited.json() == {**changes, "referral_id": referral_id, "branch_name": branch.name}
    saved = db_session.get(Referral, UUID(referral_id))
    assert saved.patient_phone_e164 == lead["patient_phone_e164"]
    assert saved.referring_agent_id == db_session.scalar(select(Agent.id))

    original = client.post(f"{path}/treatment", headers=admin, json={"amount_rupees": "100000", "request_id": referral_id})
    assert original.status_code == 200, original.text
    receipt = original.json()
    correction_path = f"{path}/treatment/{receipt['payment_id']}"
    new_amount = {"amount_rupees": "90000", "expected_amount_minor_units": 10_000_000, "reason": "Corrected clinic receipt"}
    assert client.patch(correction_path, headers=agent, json=new_amount).status_code == 403
    corrected = client.patch(correction_path, headers=admin, json=new_amount)
    assert corrected.status_code == 200, corrected.text
    assert corrected.json()["amount_minor_units"] == 9_000_000
    assert corrected.json()["commission_amount_minor_units"] == 900_000
    assert corrected.json()["commission_rate_percent"] == 10
    assert client.patch(correction_path, headers=admin, json=new_amount).status_code == 409
    audit, = db_session.scalars(select(TreatmentPaymentCorrection)).all()
    assert audit.previous_amount_minor_units == 10_000_000 and audit.amount_minor_units == 9_000_000
    assert audit.previous_commission_minor_units == 1_000_000 and audit.commission_minor_units == 900_000
    assert audit.reason == new_amount["reason"] and audit.admin_user_id is not None

    commission, = client.get("/api/v1/admin/commissions/pending", headers=admin).json()
    approval_path = f"/api/v1/admin/commissions/{commission['commission_id']}/approve"
    assert client.post(approval_path, headers=admin, json={"expected_amount_minor_units": 1_000_000}).status_code == 409
    approval = client.post(approval_path, headers=admin, json={"expected_amount_minor_units": 900_000})
    assert approval.status_code == 200, approval.text
    assert client.get("/api/v1/admin/referrals", headers=admin).json()[0]["treatment"]["can_edit"] is True

    edited_after_approval = client.patch(correction_path, headers=admin, json={
        **new_amount, "amount_rupees": "95000", "expected_amount_minor_units": 9_000_000,
    })
    assert edited_after_approval.status_code == 200, edited_after_approval.text
    assert edited_after_approval.json()["status"] == "verified"
    assert edited_after_approval.json()["commission_status"] == "pending"
    assert edited_after_approval.json()["commission_amount_minor_units"] == 950_000
    reopened = db_session.get(CommissionLedger, UUID(commission["commission_id"]))
    assert reopened.approved_at is None and reopened.approved_by_user_id is None
    approval_audit = db_session.scalar(select(TreatmentPaymentCorrection)
                                       .where(TreatmentPaymentCorrection.previous_commission_status == "approved"))
    assert approval_audit.previous_approved_at is not None
    assert str(approval_audit.previous_approved_by_user_id) == approval.json()["approved_by_user_id"]
    assert client.get("/api/v1/wallet/agent", headers=agent).json()["pending_minor_units"] == 950_000

    assert client.post(approval_path, headers=admin, json={"expected_amount_minor_units": 950_000}).status_code == 200
    reopened.status = "paid"
    reopened.paid_at = reopened.approved_at
    db_session.commit()
    assert client.get("/api/v1/admin/referrals", headers=admin).json()[0]["treatment"]["can_edit"] is False
    assert client.patch(correction_path, headers=admin, json={**new_amount, "expected_amount_minor_units": 9_500_000}).status_code == 409


def test_lead_plus_100k_treatment_earns_10_percent_and_fills_100k_point_cycle(client, db_session):
    agent_headers, admin_headers = lead_accounts(db_session)
    lead = client.post("/api/v1/referrals/lead", headers=agent_headers, json=lead_payload())
    assert lead.status_code == 200, lead.text
    referral_id = lead.json()["id"]
    assert lead.json()["referral_points_awarded"] == 100

    recorded = client.post(f"/api/v1/admin/referrals/{referral_id}/treatment", headers=admin_headers, json={
        "amount_rupees": "100000.00", "request_id": referral_id,
    })
    assert recorded.status_code == 200, recorded.text
    receipt = recorded.json()
    assert receipt["commission_rate_percent"] == 10
    assert receipt["commission_amount_minor_units"] == 1_000_000

    commission, = client.get("/api/v1/admin/commissions/pending", headers=admin_headers).json()
    assert commission["tier_name"] == "Base (10%)"
    assert commission["tier_percent"] == 10
    assert commission["amount_minor_units"] == 1_000_000

    approved = client.post(f"/api/v1/admin/commissions/{commission['commission_id']}/approve", headers=admin_headers, json={
        "expected_amount_minor_units": 1_000_000,
    })
    assert approved.status_code == 200, approved.text

    earnings = client.get("/api/v1/wallet/agent", headers=agent_headers).json()
    assert earnings["commission_tier"] == "Base (10%)"
    assert earnings["tier_percent"] == 10
    assert earnings["approved_minor_units"] == 1_000_000
    assert earnings["ledger"][0]["treatment_points"] == 100_000

    rewards = client.get("/api/v1/wallet/agent/rewards", headers=agent_headers).json()
    assert rewards["treatment_points"] == 100_000
    assert rewards["referral_points"] == 100
    assert rewards["total_earned_points"] == 100_100
    assert rewards["point_cycle"]["completed_cycles"] == 0
    assert rewards["point_cycle"]["current_hundredths"] == 10_010_000
    assert rewards["point_cycle"]["remaining_hundredths"] == 0
    assert rewards["point_cycle"]["lifetime_hundredths"] == 10_010_000

    # Super admin can also grant additional agent reward points, visibly increasing current cycle and lifetime totals.
    admin_user = db_session.scalar(select(Agent).join(Referral, Referral.referring_agent_id == Agent.id))
    agent_id = str(admin_user.id)
    from app.models.user import User
    db_session.scalar(select(User).where(User.role == "admin")).is_super_admin = True
    db_session.commit()
    grant = client.post(f"/api/v1/admin/rewards/agents/{agent_id}/points", headers=admin_headers, json={
        "points": 500, "reason": "Treatment milestone bonus", "request_id": str(uuid4()),
    })
    assert grant.status_code == 200, grant.text
    updated = client.get("/api/v1/wallet/agent/rewards", headers=agent_headers).json()
    assert updated["manual_points"] == 500
    assert updated["total_earned_points"] == 100_600
    assert updated["point_cycle"]["current_hundredths"] == 10_060_000

    reset = client.post(f"/api/v1/admin/rewards/agents/{agent_id}/point-cycle/reset", headers=admin_headers, json={
        "request_id": str(uuid4()), "reason": "Cycle settled",
        "expected_current_hundredths": 10_060_000, "expected_version": 0,
    })
    assert reset.status_code == 200, reset.text
    after_reset = client.get("/api/v1/wallet/agent/rewards", headers=agent_headers).json()
    assert after_reset["point_cycle"]["completed_cycles"] == 1
    assert after_reset["point_cycle"]["current_hundredths"] == 0
    assert after_reset["point_cycle"]["remaining_hundredths"] == 10_000_000
