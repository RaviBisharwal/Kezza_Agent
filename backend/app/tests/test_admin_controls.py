"""Administrator money controls: who may credit points, and what a batch approval may approve."""

import contextlib
import uuid
from unittest.mock import patch

import pytest
from sqlalchemy import func, select

from app import admin_cli
from app.models.commission import CommissionLedger
from app.models.patient import Patient
from app.models.payment import Payment
from app.models.points import PointsLedger
from app.models.user import User
from app.schemas.admin import COMMISSION_BATCH_LIMIT
from app.services.wallet_service import get_patient_wallet
from app.tests.test_financial_regressions import financial_profiles
from app.tests.test_lead_date import access_headers

GRANT = "/api/v1/admin/patients/{}/points"
BATCH = "/api/v1/admin/commissions/approve-batch"


def make_admin(db, phone, *, super_admin):
    admin = User(full_name="Test Admin", phone_e164=phone, role="admin", is_super_admin=super_admin)
    db.add(admin)
    db.commit()
    return admin


def grant(client, patient, headers, **fields):
    body = {"points": 100, "reason": "Service recovery", "request_id": str(uuid.uuid4()), **fields}
    return client.post(GRANT.format(patient.id), headers=headers, json=body)


def balance(db, patient):
    return get_patient_wallet(patient.id, db)["total_points"]


def ledger_rows(db, patient):
    return db.scalars(select(PointsLedger).where(
        PointsLedger.patient_id == patient.id, PointsLedger.event_type == "manual_adjustment",
    )).all()


# -- patient point grants ----------------------------------------------------

def test_only_a_super_admin_can_credit_a_patient(client, db_session):
    patient, _, ordinary, _ = financial_profiles(db_session)
    denied = grant(client, patient, access_headers(ordinary, db_session))
    assert denied.status_code == 403, denied.text
    assert denied.json()["detail"] == "Super admin access required"
    assert ledger_rows(db_session, patient) == []

    boss = make_admin(db_session, "+919800000091", super_admin=True)
    assert grant(client, patient, access_headers(boss, db_session)).status_code == 200
    assert balance(db_session, patient) == 100


def test_a_grant_needs_a_request_id(client, db_session):
    patient, *_ = financial_profiles(db_session)
    boss = make_admin(db_session, "+919800000092", super_admin=True)
    response = client.post(
        GRANT.format(patient.id), headers=access_headers(boss, db_session), json={"points": 100, "reason": "No key sent"},
    )
    assert response.status_code == 422
    assert ledger_rows(db_session, patient) == []


def test_repeating_a_grant_credits_once_and_returns_the_same_receipt(client, db_session):
    patient, *_ = financial_profiles(db_session)
    boss = make_admin(db_session, "+919800000093", super_admin=True)
    headers = access_headers(boss, db_session)
    request_id = str(uuid.uuid4())

    first = grant(client, patient, headers, points=250, request_id=request_id)
    # Another credit lands in between, as it could while a response was lost.
    other = grant(client, patient, headers, points=40)
    replay = grant(client, patient, headers, points=250, request_id=request_id)

    assert (first.status_code, other.status_code, replay.status_code) == (200, 200, 200)
    assert replay.json() == first.json()
    assert replay.json()["total_points"] == 250  # the receipt as issued, not today's balance
    assert len(ledger_rows(db_session, patient)) == 2
    assert balance(db_session, patient) == 290


def test_reusing_a_request_id_for_a_different_grant_is_refused(client, db_session):
    patient, *_ = financial_profiles(db_session)
    boss = make_admin(db_session, "+919800000094", super_admin=True)
    headers = access_headers(boss, db_session)
    request_id = str(uuid.uuid4())
    assert grant(client, patient, headers, points=100, request_id=request_id).status_code == 200

    for change in ({"points": 101}, {"reason": "A different reason"}):
        refused = grant(client, patient, headers, request_id=request_id, **{"points": 100, **change})
        assert refused.status_code == 409, refused.text
        assert "already used" in refused.json()["detail"]

    # A different super admin cannot replay someone else's key either.
    other_admin = make_admin(db_session, "+919800000095", super_admin=True)
    other = access_headers(other_admin, db_session)
    assert grant(client, patient, other, points=100, request_id=request_id).status_code == 409
    assert balance(db_session, patient) == 100


def test_a_request_id_is_scoped_to_one_patient(client, db_session):
    first, *_ = financial_profiles(db_session)
    second_user = User(full_name="Second Patient", phone_e164="+919800000096", role="patient")
    db_session.add(second_user)
    db_session.flush()
    second = Patient(user_id=second_user.id)
    db_session.add(second)
    db_session.commit()
    boss = make_admin(db_session, "+919800000097", super_admin=True)
    headers = access_headers(boss, db_session)
    request_id = str(uuid.uuid4())

    assert grant(client, first, headers, request_id=request_id).status_code == 200
    assert grant(client, second, headers, request_id=request_id).status_code == 200
    assert balance(db_session, first) == balance(db_session, second) == 100


# -- batch commission approval ----------------------------------------------

def pending_commission(db, patient, agent, branch, reference, amount):
    payment = Payment(
        patient_id=patient.id, branch_id=branch.id, payment_reference=reference, treatment_name=reference,
        amount_minor_units=10_000, currency="INR", status="verified",
    )
    db.add(payment)
    db.flush()
    commission = CommissionLedger(
        payment_id=payment.id, agent_id=agent.id, tier_percent=1, amount_minor_units=amount, status="pending",
    )
    db.add(commission)
    db.commit()
    return commission


def status_of(db, commission):
    db.refresh(commission)
    return commission.status


def seed_three(db):
    patient, agent, admin, branch = financial_profiles(db)
    rows = [pending_commission(db, patient, agent, branch, f"ref-{n}", 100 * n) for n in (1, 2, 3)]
    return rows, access_headers(admin, db)


def review(*commissions):
    return {"commissions": [
        {"commission_id": str(c.id), "expected_amount_minor_units": c.amount_minor_units} for c in commissions
    ]}


def test_a_batch_approves_only_the_commissions_that_were_reviewed(client, db_session):
    (first, second, unseen), headers = seed_three(db_session)

    response = client.post(BATCH, headers=headers, json=review(first, second))

    assert response.status_code == 200, response.text
    assert response.json()["approved_count"] == 2 and response.json()["failed_count"] == 0
    assert status_of(db_session, first) == status_of(db_session, second) == "approved"
    assert status_of(db_session, unseen) == "pending"  # never listed, so never approved


def test_a_commission_repriced_after_review_is_skipped_not_approved(client, db_session):
    (first, second, third), headers = seed_three(db_session)
    reviewed = review(first, second, third)
    second.amount_minor_units = 9_999  # changed after the admin looked at it
    db_session.commit()

    response = client.post(BATCH, headers=headers, json=reviewed)

    assert response.status_code == 200, response.text
    assert response.json()["approved_count"] == 2
    assert response.json()["failed_count"] == 1
    assert response.json()["failed_commission_ids"] == [str(second.id)]
    assert status_of(db_session, second) == "pending"
    assert status_of(db_session, first) == status_of(db_session, third) == "approved"


def test_already_approved_or_unknown_commissions_are_reported_not_fatal(client, db_session):
    (first, second, _), headers = seed_three(db_session)
    assert client.post(f"/api/v1/admin/commissions/{first.id}/approve", headers=headers,
                       json={"expected_amount_minor_units": first.amount_minor_units}).status_code == 200
    body = review(first, second)
    body["commissions"].append({"commission_id": str(uuid.uuid4()), "expected_amount_minor_units": 1})

    response = client.post(BATCH, headers=headers, json=body)

    assert response.status_code == 200, response.text
    assert response.json()["approved_commission_ids"] == [str(second.id)]
    assert response.json()["failed_count"] == 2


@pytest.mark.parametrize("body", [
    {"commissions": []},
    {},
    {"commissions": [{"commission_id": str(uuid.uuid4())}]},  # no amount to check against
])
def test_a_batch_must_name_commissions_with_the_amounts_reviewed(client, db_session, body):
    _, headers = seed_three(db_session)
    assert client.post(BATCH, headers=headers, json=body).status_code == 422


def test_a_batch_is_limited_and_cannot_repeat_a_commission(client, db_session):
    (first, *_), headers = seed_three(db_session)
    item = review(first)["commissions"][0]
    assert client.post(BATCH, headers=headers, json={"commissions": [item, item]}).status_code == 422
    too_many = [
        {"commission_id": str(uuid.uuid4()), "expected_amount_minor_units": 1} for _ in range(COMMISSION_BATCH_LIMIT + 1)
    ]
    assert client.post(BATCH, headers=headers, json={"commissions": too_many}).status_code == 422
    assert status_of(db_session, first) == "pending"


def test_the_approve_everything_endpoint_is_gone_and_batches_need_an_admin(client, db_session):
    (first, *_), headers = seed_three(db_session)
    assert client.post("/api/v1/admin/commissions/approve-all", headers=headers).status_code in (404, 405)
    assert status_of(db_session, first) == "pending"

    agent = db_session.scalar(select(User).where(User.role == "agent"))
    assert client.post(BATCH, headers=access_headers(agent, db_session), json=review(first)).status_code == 403
    assert client.post(BATCH, json=review(first)).status_code == 401
    assert status_of(db_session, first) == "pending"


# -- operator CLI -------------------------------------------------------------

def use_test_session(db_session):
    return patch.object(admin_cli, "SessionLocal", lambda: contextlib.nullcontext(db_session))


@pytest.mark.parametrize("answer, approved", [("no", False), ("", False), ("approve", True), (" Approve ", True)])
def test_cli_approve_all_shows_the_total_and_waits_for_confirmation(db_session, capsys, answer, approved):
    (first, second, third), _ = seed_three(db_session)

    with use_test_session(db_session), patch("builtins.input", return_value=answer):
        admin_cli.cmd_approve(approve_all=True)

    shown = capsys.readouterr().out
    assert "3 in INR totalling 6.00" in shown  # 100 + 200 + 300 paise
    expected = "approved" if approved else "pending"
    assert [status_of(db_session, row) for row in (first, second, third)] == [expected] * 3
    assert ("Cancelled" in shown) is not approved


def test_cli_approve_all_can_skip_the_prompt_for_scripts(db_session):
    (first, *_), _ = seed_three(db_session)
    with use_test_session(db_session), patch("builtins.input", side_effect=AssertionError("must not prompt")):
        admin_cli.cmd_approve(approve_all=True, assume_yes=True)
    assert status_of(db_session, first) == "approved"


def test_cli_approve_all_with_nothing_pending_does_not_prompt(db_session, capsys):
    financial_profiles(db_session)
    with use_test_session(db_session), patch("builtins.input", side_effect=AssertionError("must not prompt")):
        admin_cli.cmd_approve(approve_all=True)
    assert "No pending commissions" in capsys.readouterr().out


def test_cli_can_create_and_promote_super_admins(db_session):
    with patch.object(admin_cli, "SessionLocal", _begin(db_session)):
        created = admin_cli.provision_admin("Boss", email="boss@example.com", password="correct horse battery", super_admin=True)
        ordinary = admin_cli.provision_admin("Clerk", email="clerk@example.com", password="correct horse battery")
        promoted = admin_cli.provision_admin("Clerk", email="clerk@example.com", super_admin=True)
        kept = admin_cli.provision_admin("Clerk", email="clerk@example.com")  # re-provisioning never demotes

    flags = dict(db_session.execute(select(User.email, User.is_super_admin)).all())
    assert flags == {"boss@example.com": True, "clerk@example.com": True}
    assert "super administrator" in created and "super administrator" in promoted and "super administrator" in kept
    assert "super administrator" not in ordinary


def _begin(db_session):
    """Stand in for SessionLocal.begin(), reusing the test session and committing on success."""
    class Begin:
        def begin(self):
            @contextlib.contextmanager
            def scope():
                yield db_session
                db_session.commit()
            return scope()
    return Begin()
