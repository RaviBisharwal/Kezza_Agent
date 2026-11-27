import uuid
from datetime import date, datetime, timezone

from sqlalchemy import select, update

from app.models.agent import Agent
from app.models.branch import Branch
from app.models.commission import CommissionLedger
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.user import User
from app.services.admin_service import (
    approve_all_pending_commissions,
    approve_commission,
    get_admin_overview,
    list_branch_financials,
    list_pending_commissions,
)
from app.services.wallet_service import get_agent_earnings


def financial_profiles(db):
    patient_user = User(full_name="Patient Name", phone_e164="+919800000001", role="patient")
    agent_user = User(full_name="Agent Name", phone_e164="+919800000002", role="agent")
    admin = User(full_name="Admin Name", phone_e164="+919800000003", role="admin")
    branch = Branch(code="TEST", name="Test Branch", city="Jaipur")
    db.add_all([patient_user, agent_user, admin, branch])
    db.flush()
    patient = Patient(user_id=patient_user.id, preferred_branch_id=branch.id)
    agent = Agent(user_id=agent_user.id, agent_code="AGT-TEST")
    db.add_all([patient, agent])
    db.commit()
    return patient, agent, admin, branch


def test_pending_queue_and_overview_exclude_refunded_commissions(db_session):
    patient, agent, admin, branch = financial_profiles(db_session)

    for reference, currency, payment_status, commission_status, amount in (
        ("inr-pending", "INR", "verified", "pending", 100),
        ("historical-pending", "ZAR", "verified", "pending", 500),
        ("refunded-pending", "INR", "refunded", "pending", 700),
        ("inr-approved", "INR", "verified", "approved", 200),
        ("inr-paid", "INR", "verified", "paid", 300),
    ):
        payment = Payment(
            patient_id=patient.id,
            branch_id=branch.id,
            payment_reference=reference,
            treatment_name=reference,
            amount_minor_units=10_000,
            currency=currency,
            status=payment_status,
        )
        db_session.add(payment)
        db_session.flush()
        db_session.add(CommissionLedger(
            payment_id=payment.id, agent_id=agent.id, tier_percent=1,
            amount_minor_units=amount, status=commission_status,
        ))
    db_session.commit()

    pending = list_pending_commissions(db_session)
    assert {row["treatment_name"] for row in pending} == {"inr-pending", "historical-pending"}
    overview = get_admin_overview(db_session, date.min, date.max)
    assert overview["pending_commissions"] == 2
    assert overview["pending_commission_minor_units"] == 100
    assert overview["approved_commissions_minor_units"] == 200
    assert overview["paid_commissions_minor_units"] == 300

    batch = approve_all_pending_commissions(admin.id, db_session)
    assert batch["approved_count"] == 2
    assert batch["failed_count"] == 0
    assert list_pending_commissions(db_session) == []
    earnings = get_agent_earnings(agent.id, db_session)
    approved_entries = [row for row in earnings["ledger"] if row["id"] in batch["approved_commission_ids"]]
    assert len(approved_entries) == 2
    assert all(row["status"] == "approved" and row["approved_at"] for row in approved_entries)
    assert earnings["earnings_by_currency"]["INR"]["approved_minor_units"] == 300
    assert earnings["earnings_by_currency"]["INR"]["paid_minor_units"] == 300
    assert earnings["earnings_by_currency"]["ZAR"]["approved_minor_units"] == 500


def test_approval_refreshes_an_already_loaded_ledger(db_session):
    patient, agent, admin, branch = financial_profiles(db_session)
    payment = Payment(
        patient_id=patient.id, branch_id=branch.id, payment_reference="ready",
        treatment_name="Hair treatment", amount_minor_units=10_000, status="verified",
    )
    db_session.add(payment)
    db_session.flush()
    commission = CommissionLedger(
        payment_id=payment.id, agent_id=agent.id, tier_percent=1,
        amount_minor_units=100, status="pending",
    )
    db_session.add(commission)
    db_session.commit()
    commission_id = commission.id
    db_session.execute(
        update(CommissionLedger).where(CommissionLedger.id == commission_id)
        .values(status="approved").execution_options(synchronize_session=False)
    )
    db_session.commit()
    assert commission.status == "pending"

    try:
        approve_commission(commission_id, admin.id, db_session)
    except ValueError as exc:
        assert "Only pending" in str(exc)
    else:
        raise AssertionError("An earlier approval was overwritten")


def test_verified_payment_and_refund_validation(client, db_session):
    patient, _, _, branch = financial_profiles(db_session)
    headers = {"X-Payment-Verification-Key": "test-only-payment-key-for-automated-journey"}
    payload = {
        "patient_id": str(patient.id),
        "branch_id": str(uuid.uuid4()),
        "treatment_name": "Hair treatment",
        "payment_reference": "validated-payment",
        "amount_rupees": "6.00",
    }
    collection_path = "/api/v1/payments/verify-collected"

    invalid_branch = client.post(collection_path, headers=headers, json=payload)
    assert invalid_branch.status_code == 400, invalid_branch.text
    assert invalid_branch.json()["detail"] == "Branch not found"
    too_large = client.post(collection_path, headers=headers, json={
        **payload, "branch_id": str(branch.id), "amount_rupees": "21474836.48",
    })
    assert too_large.status_code == 422, too_large.text

    collected = client.post(collection_path, headers=headers, json={**payload, "branch_id": str(branch.id)})
    assert collected.status_code == 200, collected.text
    payment_id = uuid.UUID(collected.json()["payment_id"])
    db_session.add(PointsLedger(
        patient_id=patient.id, payment_id=payment_id, points=4, balance_after=10,
        event_type="treatment_reward", description="Historical additional reward",
    ))
    db_session.commit()

    reason = "x" * 255
    refunded = client.post(f"/api/v1/payments/{payment_id}/refund", headers=headers, json={"reason": reason})
    assert refunded.status_code == 200, refunded.text
    assert refunded.json()["reversed_points"] == 10
    assert db_session.get(Payment, payment_id).refund_reason == reason
    reversals = db_session.scalars(select(PointsLedger).where(
        PointsLedger.payment_id == payment_id,
        PointsLedger.event_type == "refund_reversal",
    )).all()
    assert len(reversals) == 2
    assert min(entry.balance_after for entry in reversals) == 0
    assert all(len(entry.description) <= 255 for entry in reversals)


def test_branch_and_overview_use_verified_payment_date(db_session):
    patient, _, _, branch = financial_profiles(db_session)
    db_session.add(Payment(
        patient_id=patient.id, branch_id=branch.id, payment_reference="date-rollover",
        treatment_name="Hair 100%", amount_minor_units=10_000, status="verified",
        created_at=datetime(2026, 11, 19, 16, tzinfo=timezone.utc),
        verified_at=datetime(2026, 11, 19, 19, tzinfo=timezone.utc),
    ))
    db_session.commit()

    day = date(2026, 11, 20)
    overview = get_admin_overview(db_session, day, day)
    assert overview["verified_payments_minor_units"] == 10_000
    report = list_branch_financials(db_session, day, day, treatment="100%")
    assert report[0]["verified_revenue_minor_units"] == 10_000
    no_match = list_branch_financials(db_session, day, day, treatment="%___")
    assert no_match[0]["verified_payments"] == 0
