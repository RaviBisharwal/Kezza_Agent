from uuid import uuid4

import pytest
from sqlalchemy import select

from app.models.agent import Agent
from app.models.agent_point_reset import AgentPointReset
from app.models.agent_reward import AgentRewardCredit
from app.models.commission import CommissionLedger
from app.models.domain_audit_event import DomainAuditEvent
from app.models.payment import Payment
from app.models.referral import Referral
from app.models.user import User
from app.services.admin_service import approve_commission
from app.services.agent_points import PointResetConflict, reset_point_cycle
from app.services.agent_reward_service import backfill_referral_bonuses, get_agent_rewards, grant_agent_points
from app.services.payment_service import reverse_treatment_payment
from app.tests.test_financial_regressions import financial_profiles
from app.tests.test_lead_date import access_headers, lead_accounts, lead_payload


def test_points_accumulate_past_threshold_until_admin_resets_cycle(db_session):
    _, agent, admin, _ = financial_profiles(db_session)
    admin.is_super_admin = True
    db_session.commit()

    grant_agent_points(agent.id, admin.id, 100_000, "Initial test grant", uuid4(), db_session)
    first = get_agent_rewards(agent.id, db_session)
    assert first["point_cycle"]["current_hundredths"] == 10_000_000
    assert first["point_cycle"]["remaining_hundredths"] == 0
    assert first["point_cycle"]["completed_cycles"] == 0
    assert first["total_earned_points"] == 100_000

    grant_agent_points(agent.id, admin.id, 230_000, "Additional test grant", uuid4(), db_session)
    after = get_agent_rewards(agent.id, db_session)
    assert after["point_cycle"]["current_hundredths"] == 33_000_000
    assert after["point_cycle"]["remaining_hundredths"] == 0
    assert after["point_cycle"]["completed_cycles"] == 0
    assert after["manual_points"] == 330_000
    assert db_session.scalars(select(AgentPointReset)).all() == []

    reset_point_cycle(agent.id, admin.id, uuid4(), "Admin cycle settlement", 33_000_000, 0, db_session)
    settled = get_agent_rewards(agent.id, db_session)
    assert settled["point_cycle"]["current_hundredths"] == 0
    assert settled["point_cycle"]["remaining_hundredths"] == 10_000_000
    assert settled["point_cycle"]["completed_cycles"] == 3
    history = db_session.scalars(select(AgentPointReset).order_by(AgentPointReset.sequence)).all()
    assert [(row.kind, row.completed_cycles, row.before_hundredths, row.after_hundredths) for row in history] == [
        ("admin", 3, 33_000_000, 0),
    ]


def test_manual_reset_requires_admin_and_preserves_rewards(client, db_session):
    _, agent, admin, _ = financial_profiles(db_session)
    admin.is_super_admin = True
    agent.status = "active"
    agent_user = db_session.get(User, agent.user_id)
    administrator = access_headers(admin, db_session)
    partner = access_headers(agent_user, db_session)
    db_session.commit()
    grant_agent_points(agent.id, admin.id, 400, "Test wallet credit", uuid4(), db_session)
    admin.is_super_admin = False
    db_session.commit()
    base = f"/api/v1/admin/rewards/agents/{agent.id}/point-cycle"
    payload = {
        "request_id": str(uuid4()), "reason": "Approved test reset",
        "expected_current_hundredths": 40_000, "expected_version": 0,
    }

    assert client.get(base, headers=partner).status_code == 403
    assert client.post(f"{base}/reset", headers=partner, json=payload).status_code == 403
    assert client.post(f"{base}/reset", headers=administrator, json={**payload, "expected_current_hundredths": 30_000}).status_code == 409

    first = client.post(f"{base}/reset", headers=administrator, json=payload)
    assert first.status_code == 200, first.text
    assert client.post(f"{base}/reset", headers=administrator, json=payload).json() == first.json()
    assert client.post(f"{base}/reset", headers=administrator, json={**payload, "reason": "Another reason"}).status_code == 409
    cycle = client.get(base, headers=administrator).json()
    assert cycle["current_hundredths"] == 0
    assert cycle["history"][0]["reason"] == "Approved test reset"
    assert cycle["history"][0]["actor_name"] == admin.full_name
    assert len(cycle["history"]) == 1
    assert db_session.scalar(select(AgentRewardCredit.amount_hundredths)) == 40_000
    assert db_session.scalar(select(DomainAuditEvent.actor_user_id).where(DomainAuditEvent.action == "agent.point_cycle_reset")) == admin.id

    admin.is_super_admin = True
    db_session.commit()
    grant_agent_points(agent.id, admin.id, 20, "Subsequent test credit", uuid4(), db_session)
    response = client.get("/api/v1/wallet/agent/rewards", headers=partner)
    assert response.status_code == 200, response.text
    wallet = response.json()
    assert wallet["point_cycle"]["current_hundredths"] == 2_000
    assert wallet["manual_points"] == 420
    assert wallet["total_earned_points"] == 420


def test_reset_needs_a_written_reason(client, db_session):
    _, agent, admin, _ = financial_profiles(db_session)
    admin.is_super_admin = True
    administrator = access_headers(admin, db_session)
    db_session.commit()
    grant_agent_points(agent.id, admin.id, 250, "Test credit", uuid4(), db_session)
    base = f"/api/v1/admin/rewards/agents/{agent.id}/point-cycle/reset"
    payload = {"request_id": str(uuid4()), "reason": "  Cycle reward handed over  ",
               "expected_current_hundredths": 25_000, "expected_version": 0}

    for blank in ("", "     ", " ab "):
        assert client.post(base, headers=administrator, json={**payload, "reason": blank}).status_code == 422
    assert db_session.scalar(select(AgentPointReset)) is None

    reset = client.post(base, headers=administrator, json=payload)
    assert reset.status_code == 200, reset.text
    assert reset.json()["reason"] == "Cycle reward handed over"


def test_treatment_approval_completes_cycle_and_refund_reduces_progress(db_session):
    patient, agent, admin, branch = financial_profiles(db_session)
    admin.is_super_admin = True
    referral = Referral(patient_name="Synthetic lead", patient_phone_e164="+919812300008", referring_agent_id=agent.id)
    db_session.add(referral)
    db_session.flush()
    payment = Payment(
        patient_id=patient.id, referral_id=referral.id, branch_id=branch.id, payment_reference="cycle-test",
        treatment_name="Synthetic treatment", amount_minor_units=12_000_000, currency="INR", status="verified",
    )
    db_session.add(payment)
    db_session.flush()
    commission = CommissionLedger(
        payment_id=payment.id, agent_id=agent.id, referral_id=referral.id, tier_percent=1,
        amount_minor_units=120_000, status="pending",
    )
    db_session.add(commission)
    db_session.commit()

    assert get_agent_rewards(agent.id, db_session)["point_cycle"]["current_hundredths"] == 0
    approve_commission(commission.id, admin.id, db_session)
    filled = get_agent_rewards(agent.id, db_session)["point_cycle"]
    assert (filled["current_hundredths"], filled["remaining_hundredths"], filled["completed_cycles"]) == (12_000_000, 0, 0)

    reset_point_cycle(agent.id, admin.id, uuid4(), "Completed cycle reset", 12_000_000, 0, db_session)
    reverse_treatment_payment(payment.id, "Test refund", db_session)
    reversed_cycle = get_agent_rewards(agent.id, db_session)["point_cycle"]
    assert reversed_cycle["current_hundredths"] == 0
    assert reversed_cycle["completed_cycles"] == 1
    assert reversed_cycle["lifetime_hundredths"] == 0
    assert reversed_cycle["remaining_hundredths"] == 22_000_000


def test_reset_refuses_a_stale_review_and_an_empty_cycle(client, db_session):
    _, agent, admin, _ = financial_profiles(db_session)
    admin.is_super_admin = True
    administrator = access_headers(admin, db_session)
    db_session.commit()
    grant_agent_points(agent.id, admin.id, 250, "Test credit", uuid4(), db_session)
    base = f"/api/v1/admin/rewards/agents/{agent.id}/point-cycle/reset"
    payload = {"request_id": str(uuid4()), "reason": "Reviewed reset",
               "expected_current_hundredths": 25_000, "expected_version": 0}

    stale = client.post(base, headers=administrator, json={**payload, "expected_version": 1})
    assert stale.status_code == 409 and "changed" in stale.json()["detail"]
    assert client.post(base, headers=administrator, json=payload).status_code == 200
    # Reviewing the old balance again under a new request is refused, never applied twice.
    assert client.post(base, headers=administrator, json={**payload, "request_id": str(uuid4())}).status_code == 409
    with pytest.raises(PointResetConflict, match="already at zero"):
        reset_point_cycle(agent.id, admin.id, uuid4(), "Nothing to reset", 0, 1, db_session)
    assert len(db_session.scalars(select(AgentPointReset)).all()) == 1


def test_correcting_an_approved_treatment_keeps_the_completed_cycle(client, db_session):
    agent, admin = lead_accounts(db_session)
    referral_id = client.post("/api/v1/referrals/lead", headers=agent, json=lead_payload()).json()["id"]
    path = f"/api/v1/admin/referrals/{referral_id}/treatment"
    receipt = client.post(path, headers=admin, json={"amount_rupees": "100000", "request_id": referral_id}).json()

    def approve():
        commission, = client.get("/api/v1/admin/commissions/pending", headers=admin).json()
        approval = client.post(f"/api/v1/admin/commissions/{commission['commission_id']}/approve", headers=admin,
                               json={"expected_amount_minor_units": commission["amount_minor_units"]})
        assert approval.status_code == 200, approval.text

    def cycle():
        point_cycle = client.get("/api/v1/wallet/agent/rewards", headers=agent).json()["point_cycle"]
        return point_cycle["completed_cycles"], point_cycle["current_hundredths"], point_cycle["remaining_hundredths"]

    approve()
    # 1,00,000 treatment points plus the 100-coin lead bonus stays visible until an admin resets the cycle.
    assert cycle() == (0, 10_010_000, 0)

    reset_response = client.post(
        f"/api/v1/admin/rewards/agents/{db_session.scalar(select(Agent.id))}/point-cycle/reset",
        headers=admin,
        json={"request_id": str(uuid4()), "reason": "Cycle completed", "expected_current_hundredths": 10_010_000, "expected_version": 0},
    )
    assert reset_response.status_code == 200, reset_response.text
    assert cycle() == (1, 0, 10_000_000)

    corrected = client.patch(f"{path}/{receipt['payment_id']}", headers=admin, json={
        "amount_rupees": "90000", "expected_amount_minor_units": 10_000_000, "reason": "Corrected clinic receipt",
    })
    assert corrected.status_code == 200, corrected.text
    assert cycle() == (1, 0, 20_000_000)
    approve()
    assert cycle() == (1, 0, 11_000_000)


def test_backfilled_coins_that_cross_the_threshold_stay_in_current_cycle(db_session):
    _, agent, admin, _ = financial_profiles(db_session)
    admin.is_super_admin = True
    agent.status = "active"
    db_session.add(Referral(patient_name="Older lead", patient_phone_e164="+919812300009", referring_agent_id=agent.id))
    db_session.commit()
    grant_agent_points(agent.id, admin.id, 99_950, "Test credit", uuid4(), db_session)

    assert len(backfill_referral_bonuses(db_session, apply=True)) == 1
    assert db_session.scalars(select(AgentPointReset)).all() == []
    cycle = get_agent_rewards(agent.id, db_session)["point_cycle"]
    assert (cycle["current_hundredths"], cycle["remaining_hundredths"], cycle["completed_cycles"]) == (10_005_000, 0, 0)


def test_admin_lists_agents_with_their_current_cycle(client, db_session):
    _, agent, admin, _ = financial_profiles(db_session)
    admin.is_super_admin = True
    administrator = access_headers(admin, db_session)
    partner = access_headers(db_session.get(User, agent.user_id), db_session)
    db_session.commit()
    grant_agent_points(agent.id, admin.id, 142_400, "Test credit", uuid4(), db_session)
    url = "/api/v1/admin/rewards/agents/point-cycles"

    assert client.get(url, headers=partner).status_code == 403
    response = client.get(url, headers=administrator, params={"query": "agt-test"})
    assert response.status_code == 200, response.text
    assert [(row["agent_code"], row["point_cycle"]["current_hundredths"], row["point_cycle"]["completed_cycles"])
            for row in response.json()] == [("AGT-TEST", 14_240_000, 0)]
    assert client.get(url, headers=administrator, params={"query": "nobody"}).json() == []
