"""
End-to-End MVP Journey Test:
Tests the complete 7-step business flow from agent referral to reward & commission:
1. Agent generates a referral link
2. Patient registers with the referral link
3. Referral attribution is locked
4. Patient purchases a treatment
5. Verified provider payment does not issue patient coins
6. Admin approves the calculated commission
7. Agent sees the approved commission and referral conversion
"""

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.user import User
from app.services.auth_service import hash_password


def test_complete_kezza_journey(client: TestClient, db_session: Session):
    # =========================================================================
    # Step 1: Agent registers and gets unique referral code & link
    # =========================================================================
    agent_phone = "+919821110001"
    client.post("/api/v1/auth/otp/request", json={"phone_e164": agent_phone})
    agent_otp_res = client.post(
        "/api/v1/auth/otp/verify",
        json={"phone_e164": agent_phone, "otp_code": "123456"},
    )
    assert agent_otp_res.status_code == 200
    agent_reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "phone_e164": agent_phone,
            "full_name": "Dr. Sarah Agent",
            "role": "agent",
            "email": "sarah.agent@example.com",
            "registration_token": agent_otp_res.json()["registration_token"],
        },
    )
    assert agent_reg_res.status_code == 200, agent_reg_res.text
    agent_data = agent_reg_res.json()
    agent_token = agent_data["access_token"]
    agent_code = agent_data["user"]["agent_code"]
    assert agent_code.startswith("AGT-")

    # Agent checks their referral link
    agent_auth_headers = {"Authorization": f"Bearer {agent_token}"}
    ref_code_res = client.get("/api/v1/referrals/my-code", headers=agent_auth_headers)
    assert ref_code_res.status_code == 200
    ref_info = ref_code_res.json()
    assert ref_info["agent_code"] == agent_code
    assert ref_info["referral_link"].endswith(f"join?code={agent_code}")
    assert ref_info["total_referrals"] == 0

    # =========================================================================
    # Step 2: Patient registers using agent's referral link
    # =========================================================================
    patient_phone = "+919822220002"
    client.post("/api/v1/auth/otp/request", json={"phone_e164": patient_phone})
    patient_otp_res = client.post(
        "/api/v1/auth/otp/verify",
        json={"phone_e164": patient_phone, "otp_code": "123456"},
    )
    assert patient_otp_res.status_code == 200
    patient_reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "phone_e164": patient_phone,
            "full_name": "John Doe Patient",
            "role": "patient",
            "email": "john.doe@example.com",
            "referral_code": agent_code,
            "registration_token": patient_otp_res.json()["registration_token"],
        },
    )
    assert patient_reg_res.status_code == 200, patient_reg_res.text
    patient_data = patient_reg_res.json()
    patient_token = patient_data["access_token"]
    patient_id = patient_data["user"]["patient_id"]
    patient_auth_headers = {"Authorization": f"Bearer {patient_token}"}

    # =========================================================================
    # Step 3: Referral attribution is locked
    # =========================================================================
    # Check patient side: attribution is confirmed
    attr_res = client.get("/api/v1/referrals/patient-attribution", headers=patient_auth_headers)
    assert attr_res.status_code == 200
    attr_data = attr_res.json()
    assert attr_data["has_referral"] is True
    assert attr_data["referring_agent_code"] == agent_code
    assert attr_data["status"] == "registered"

    # Check agent side: referral shows up in agent's pipeline
    agent_refs_res = client.get("/api/v1/referrals", headers=agent_auth_headers)
    assert agent_refs_res.status_code == 200
    agent_refs = agent_refs_res.json()
    assert len(agent_refs) == 1
    assert agent_refs[0]["patient_name"] == "John Doe Patient"
    assert agent_refs[0]["status"] == "registered"

    # =========================================================================
    # Step 4, 5, 6: Patient purchases treatment for ₹50,000.
    # =========================================================================
    payment_payload = {
        "patient_id": patient_id,
        "treatment_name": "Premium Teeth Whitening",
        "amount_rupees": "50000.00",
        "payment_reference": "INV-2026-001",
    }
    treatment_res = client.post(
        "/api/v1/payments/verify-collected",
        headers={"X-Payment-Verification-Key": "test-only-payment-key-for-automated-journey"},
        json=payment_payload,
    )
    assert treatment_res.status_code == 200, treatment_res.text
    treatment_data = treatment_res.json()

    assert treatment_data["amount_minor_units"] == 5_000_000
    assert treatment_data["currency"] == "INR"

    # Step 5: Only administrators can issue Kezza Coins to patients.
    assert treatment_data["points_earned"] == 0
    assert treatment_data["new_points_balance"] == 0

    # Step 6: New referred payments earn a pending commission at the base rate.
    assert treatment_data["referral_converted"] is True
    assert treatment_data["agent_commission_minor_units"] == 500_000

    # =========================================================================
    # Step 7: Both see their results!
    # =========================================================================
    # 7a. Provider collection left the patient wallet unchanged.
    patient_wallet_res = client.get("/api/v1/wallet/patient", headers=patient_auth_headers)
    assert patient_wallet_res.status_code == 200
    wallet_data = patient_wallet_res.json()
    assert wallet_data["total_points"] == 0
    assert wallet_data["credit_minor_units"] == 0
    assert wallet_data["currency"] == "INR"
    assert wallet_data["ledger"] == []

    wallet_url = "/api/v1/wallet/agent"
    assert client.get(wallet_url, headers=agent_auth_headers).json()["pending_minor_units"] == 500_000

    admin_phone = "+919823330003"
    admin_user = User(
        phone_e164=admin_phone,
        full_name="Kezza Administrator",
        email="journey-admin@example.com",
        password_hash=hash_password("journey-admin-password"),
        role="admin",
    )
    db_session.add(admin_user)
    db_session.commit()
    # Administrators sign in with a password; a phone code never opens an admin session.
    admin_login = client.post(
        "/api/v1/auth/admin/login",
        json={"email": "journey-admin@example.com", "password": "journey-admin-password"},
    )
    assert admin_login.status_code == 200
    assert admin_login.json()["user"]["role"] == "admin"
    admin_headers = {"Authorization": f"Bearer {admin_login.json()['access_token']}"}

    assert client.get("/api/v1/admin/rewards/treatments", headers=admin_headers).json() == []
    pending_res = client.get("/api/v1/admin/commissions/pending", headers=admin_headers)
    assert pending_res.status_code == 200, pending_res.text
    review, = pending_res.json()
    assert review["treatment_amount_minor_units"] == 5_000_000
    assert review["amount_minor_units"] == 500_000
    assert review["tier_percent"] == 10
    approval = client.post(
        f"/api/v1/admin/commissions/{review['commission_id']}/approve",
        headers=admin_headers,
    )
    assert approval.status_code == 200, approval.text
    earnings = client.get(wallet_url, headers=agent_auth_headers).json()
    assert earnings["pending_minor_units"] == 0
    assert earnings["approved_minor_units"] == 500_000 and earnings["paid_minor_units"] == 0
    assert earnings["tier_percent"] == 10 and earnings["commission_tier"] == "Base (10%)"
    assert client.get("/api/v1/admin/commissions/pending", headers=admin_headers).json() == []

    # 7c. Agent sees referral status converted
    updated_refs_res = client.get("/api/v1/referrals", headers=agent_auth_headers)
    assert updated_refs_res.status_code == 200
    updated_refs = updated_refs_res.json()
    assert updated_refs[0]["status"] == "converted"
    assert updated_refs[0]["converted_at"] is not None

    # Agent checks summary stats
    updated_summary_res = client.get("/api/v1/referrals/my-code", headers=agent_auth_headers)
    assert updated_summary_res.status_code == 200
    summary = updated_summary_res.json()
    assert summary["total_referrals"] == 1
    assert summary["converted_count"] == 1

    # A repeated collection reference is rejected without duplicating rewards.
    duplicate_res = client.post(
        "/api/v1/payments/verify-collected",
        headers={"X-Payment-Verification-Key": "test-only-payment-key-for-automated-journey"},
        json=payment_payload,
    )
    assert duplicate_res.status_code == 409

    # Refunds keep the original rows and append linked point/commission reversals.
    refund_res = client.post(
        f"/api/v1/payments/{treatment_data['payment_id']}/refund",
        headers={"X-Payment-Verification-Key": "test-only-payment-key-for-automated-journey"},
        json={"reason": "Patient cancelled the treatment"},
    )
    assert refund_res.status_code == 200, refund_res.text
    assert refund_res.json()["reversed_points"] == 0
    assert refund_res.json()["reversed_commission_minor_units"] == 500_000

    refunded_wallet = client.get(
        "/api/v1/wallet/patient",
        headers=patient_auth_headers,
    ).json()
    assert refunded_wallet["total_points"] == 0
    assert refunded_wallet["credit_minor_units"] == 0
    assert refunded_wallet["ledger"] == []

    refunded_earnings = client.get(wallet_url, headers=agent_auth_headers).json()
    assert refunded_earnings["approved_minor_units"] == 0
    assert len(refunded_earnings["ledger"]) == 2
