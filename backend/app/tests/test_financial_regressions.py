import uuid
from datetime import date, datetime, timezone

from sqlalchemy import select, update

from app.models.agent import Agent
from app.models.branch import Branch
from app.models.commission import CommissionLedger, CommissionTier
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.referral import Referral
from app.models.user import User
from app.services.admin_service import (
    approve_all_pending_commissions,
    approve_commission,
    get_admin_overview,
    list_branch_financials,
    list_pending_commissions,
)
from app.services.wallet_service import get_agent_earnings
from app.services.agent_reward_service import add_treatment_review
from app.services.payment_service import reconcile_referral_commissions
from app.tests.test_lead_date import lead_accounts, lead_payload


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
    assert collected.json()["points_earned"] == 0
    payment_id = uuid.UUID(collected.json()["payment_id"])
    for points, balance in ((6, 6), (4, 10)):
        db_session.add(PointsLedger(
            patient_id=patient.id, payment_id=payment_id, points=points, balance_after=balance,
            event_type="treatment_reward", description="Historical reward issued before the policy change",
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


def test_branch_report_includes_unassigned_referral_until_admin_assigns_it(client, db_session):
    agent, admin = lead_accounts(db_session)
    report = "/api/v1/admin/reports/branches"
    assert client.get(report, headers=admin).json() == []

    lead = client.post("/api/v1/referrals/lead", headers=agent, json=lead_payload(visit_date="2026-12-15"))
    assert lead.status_code == 200, lead.text
    assert lead.json()["referral_points_awarded"] == 100
    unassigned, = client.get(report, headers=admin).json()
    assert unassigned["branch_id"] == "unassigned" and unassigned["referrals_received"] == 1

    branch_payload = {"code": " jp01 ", "name": "Jaipur Clinic", "city": "Jaipur"}
    assert client.post("/api/v1/admin/branches", headers=agent, json=branch_payload).status_code == 403
    branch = client.post("/api/v1/admin/branches", headers=admin, json=branch_payload)
    assert branch.status_code == 201, branch.text
    assert branch.json()["code"] == "JP01"
    assert client.get("/api/v1/referrals/branches", headers=agent).json() == [branch.json()]
    branch_id = branch.json()["branch_id"]
    assign_path = f"/api/v1/admin/referrals/{lead.json()['id']}/branch"
    assert client.patch(assign_path, headers=agent, json={"branch_id": branch_id}).status_code == 403
    assigned = client.patch(assign_path, headers=admin, json={"branch_id": branch_id})
    assert assigned.status_code == 200, assigned.text
    row, = client.get(report, headers=admin).json()
    assert row["branch_id"] == branch_id and row["referrals_received"] == 1


def test_reconciliation_previews_and_queues_only_missing_commissions(client, db_session):
    agent_headers, _ = lead_accounts(db_session)
    agent = db_session.scalar(select(Agent))
    admin = db_session.scalar(select(User).where(User.role == "admin"))
    recruit = User(full_name="Recruited Agent", phone_e164="+919800000030", role="agent")
    db_session.add(recruit)
    db_session.flush()
    db_session.add_all([
        Agent(user_id=recruit.id, agent_code="AGT-RECRUIT", sponsor_agent_id=agent.id, status="active"),
        CommissionTier(name="Growth", min_eligible_direct_agents=1, commission_percent=2, is_active=True),
    ])
    db_session.commit()

    lead = client.post("/api/v1/referrals/lead", headers=agent_headers, json=lead_payload())
    referral = db_session.get(Referral, uuid.UUID(lead.json()["id"]))
    payments = [Payment(referral_id=referral.id, recorded_by_user_id=admin.id, patient_coins=0,
                        amount_minor_units=4_000_025, treatment_name="Consultation", payment_reference=reference,
                        status=status, verified_at=datetime.now(timezone.utc))
                for reference, status in [("existing-treatment", "verified"), ("refunded-treatment", "refunded")]]
    # The verified historical review represents the previous treatment coin program.
    patient_user = User(full_name="Historical Patient", phone_e164="+919800000031", role="patient")
    db_session.add(patient_user)
    db_session.flush()
    patient = Patient(user_id=patient_user.id)
    db_session.add(patient)
    db_session.flush()
    legacy_payment = Payment(patient_id=patient.id, referral_id=referral.id, amount_minor_units=5_000_000,
                             treatment_name="Legacy treatment review", payment_reference="old-review")
    db_session.add_all([*payments, legacy_payment])
    db_session.flush()
    add_treatment_review(referral, legacy_payment, datetime.now(timezone.utc), db_session)
    db_session.commit()

    expected = {"requests": 1, "treatment_minor_units": 4_000_025,
                "commission_minor_units": 80_001, "existing_review_payments": 1}
    assert reconcile_referral_commissions(db_session) == expected
    assert db_session.scalar(select(CommissionLedger)) is None
    assert reconcile_referral_commissions(db_session, apply=True) == expected
    assert reconcile_referral_commissions(db_session, apply=True)["requests"] == 0
    commission, = db_session.scalars(select(CommissionLedger)).all()
    assert commission.payment_id == payments[0].id and commission.agent_id == agent.id
    assert commission.amount_minor_units == 80_001 and commission.tier_percent == 2
    assert commission.eligible_direct_agents == 1 and commission.status == "pending"


def test_base_10_percent_migration_upgrades_seeded_tiers_without_altering_history(db_session):
    from decimal import Decimal
    import importlib.util
    from pathlib import Path
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from app.services.payment_service import _commission_tier

    patient, agent, _, branch = financial_profiles(db_session)
    agent.status = "active"
    for index in range(10):
        recruit = User(full_name=f"Direct Recruit {index}", phone_e164=f"+9198000001{index:02d}", role="agent")
        db_session.add(recruit)
        db_session.flush()
        db_session.add(Agent(
            user_id=recruit.id, agent_code=f"AGT-REC-{index}", sponsor_agent_id=agent.id, status="active",
        ))

    historical_payment = Payment(
        patient_id=patient.id, branch_id=branch.id, payment_reference="historical-1pct",
        treatment_name="Historical consultation", amount_minor_units=10_000_000, status="verified",
    )
    db_session.add(historical_payment)
    db_session.flush()
    historical_commission = CommissionLedger(
        payment_id=historical_payment.id, agent_id=agent.id, tier_name="Base (1%)",
        tier_percent=1, amount_minor_units=100_000, status="approved",
    )
    db_session.add(historical_commission)
    db_session.add_all([
        CommissionTier(
            id=uuid.UUID("b7c1d4f2-a6e9-4a10-8000-000000000001"),
            name="Base (1%)", min_eligible_direct_agents=0, commission_percent=1, is_active=True,
        ),
        CommissionTier(
            id=uuid.UUID("b7c1d4f2-a6e9-4a10-8000-000000000002"),
            name="Growth (2%)", min_eligible_direct_agents=4, commission_percent=2, is_active=True,
        ),
        CommissionTier(
            id=uuid.UUID("b7c1d4f2-a6e9-4a10-8000-000000000003"),
            name="Network (3%)", min_eligible_direct_agents=10, commission_percent=3, is_active=True,
        ),
    ])
    db_session.flush()

    migration_path = (
        Path(__file__).resolve().parents[2]
        / "migrations"
        / "versions"
        / "c4f8a91d2e30_update_base_commission_rate_to_10_percent.py"
    )
    spec = importlib.util.spec_from_file_location("migration_10_percent", migration_path)
    migration = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(migration)

    ctx = MigrationContext.configure(db_session.connection())
    with Operations.context(ctx):
        migration.upgrade()

    db_session.expire_all()
    tiers = {row.min_eligible_direct_agents: row for row in db_session.scalars(select(CommissionTier)).all()}
    assert (tiers[0].name, tiers[0].commission_percent, tiers[0].is_active) == ("Base (10%)", Decimal("10.00000000"), True)
    assert tiers[4].is_active is False and tiers[10].is_active is False
    assert _commission_tier(agent.id, db_session) == ("Base (10%)", Decimal("10.00000000"), 10)

    db_session.refresh(historical_commission)
    assert (historical_commission.tier_name, historical_commission.tier_percent, historical_commission.amount_minor_units) == (
        "Base (1%)", Decimal("1.00000000"), 100_000,
    )

    with Operations.context(ctx):
        migration.downgrade()

    db_session.expire_all()
    tiers = {row.min_eligible_direct_agents: row for row in db_session.scalars(select(CommissionTier)).all()}
    assert (tiers[0].name, tiers[0].commission_percent, tiers[0].is_active) == ("Base (1%)", Decimal("1.00000000"), True)
    assert tiers[4].is_active is True and tiers[10].is_active is True
