"""Patients use Kezza Coins on clinic bills: an admin records it at billing and can reverse it."""

import uuid

from sqlalchemy import select

from app.models.domain_audit_event import DomainAuditEvent
from app.models.patient_redemption import PatientRedemption
from app.models.points import PointsLedger
from app.models.user import User
from app.services.patient_redemption_service import max_points_for_bill, redeemable_points
from app.services.wallet_service import get_patient_wallet
from app.tests.test_financial_regressions import financial_profiles
from app.tests.test_lead_date import access_headers

REDEEM = "/api/v1/admin/patients/{}/redemptions"
REVERSE = "/api/v1/admin/patients/{}/redemptions/{}/reverse"
OVERVIEW = "/api/v1/admin/overview"
DASHBOARD = "/api/v1/patients/me/dashboard"


def wallet_with(db, points):
    patient, agent, admin, branch = financial_profiles(db)
    db.add(PointsLedger(patient_id=patient.id, points=points, balance_after=points, event_type="manual_adjustment",
                        description="Admin grant: opening coins"))
    db.commit()
    return patient, admin


def redeem(client, patient, headers, **fields):
    body = {"points": 10_000, "bill_amount_rupees": "1000.00", "bill_reference": "RCPT-1",
            "request_id": str(uuid.uuid4()), **fields}
    return client.post(REDEEM.format(patient.id), headers=headers, json=body)


def balance(db, patient):
    return get_patient_wallet(patient.id, db)["total_points"]


def entries(db, patient, event_type):
    return db.scalars(select(PointsLedger).where(
        PointsLedger.patient_id == patient.id, PointsLedger.event_type == event_type,
    )).all()


def test_the_limits_round_down_to_whole_rupees():
    assert redeemable_points(4_999) == 0
    assert redeemable_points(5_010) == 5_000
    assert redeemable_points(-100) == 0
    # Half of ₹300 is ₹150, which is 3,750 coins; half of ₹100.01 rounds down to ₹50.
    assert max_points_for_bill(30_000) == 3_750
    assert max_points_for_bill(10_001) == 1_250


def test_an_admin_uses_coins_on_a_bill_and_everyone_sees_the_same_totals(client, db_session):
    patient, admin = wallet_with(db_session, 20_000)
    headers = access_headers(admin, db_session)

    response = redeem(client, patient, headers)
    assert response.status_code == 200, response.text
    receipt = response.json()
    assert receipt["status"] == "redeemed"
    assert (receipt["points"], receipt["credit_minor_units"], receipt["bill_minor_units"], receipt["payable_minor_units"]) == (
        10_000, 40_000, 100_000, 60_000,
    )
    assert receipt["bill_reference"] == "RCPT-1"
    assert receipt["recorded_by"] == "Admin Name"
    assert receipt["total_points"] == 10_000

    [entry] = entries(db_session, patient, "redemption")
    assert (entry.points, entry.balance_after, entry.created_by_user_id) == (-10_000, 10_000, admin.id)
    wallet = get_patient_wallet(patient.id, db_session)
    assert wallet["total_points"] == 10_000
    assert wallet["redeemable_points"] == 10_000
    assert wallet["redemption_rules"] == {"min_points": 5_000, "point_step": 25, "max_bill_percent": 50, "points_per_rupee": 25}
    assert sorted(entry["event_type"] for entry in wallet["ledger"]) == ["manual_adjustment", "redemption"]

    listing = client.get(REDEEM.format(patient.id), headers=headers)
    assert listing.status_code == 200, listing.text
    assert listing.json()["total_points"] == 10_000
    assert [row["redemption_id"] for row in listing.json()["redemptions"]] == [receipt["redemption_id"]]

    patient_user = db_session.get(User, patient.user_id)
    dashboard = client.get(DASHBOARD, headers=access_headers(patient_user, db_session)).json()
    assert (dashboard["earned_points"], dashboard["redeemed_points"], dashboard["total_points"]) == (20_000, 10_000, 10_000)
    overview = client.get(OVERVIEW, headers=headers).json()
    assert (overview["loyalty_points_issued"], overview["loyalty_points_redeemed"], overview["loyalty_points_available"]) == (
        20_000, 10_000, 10_000,
    )
    assert db_session.scalar(select(DomainAuditEvent.actor_user_id).where(
        DomainAuditEvent.action == "patient.coins_redeemed",
        DomainAuditEvent.entity_id == uuid.UUID(receipt["redemption_id"]),
    )) == admin.id


def test_the_rules_are_checked_before_any_coins_move(client, db_session):
    patient, admin = wallet_with(db_session, 6_000)
    headers = access_headers(admin, db_session)

    for fields, detail in (
        ({"points": 4_975}, "Use at least 5,000 coins"),
        ({"points": 5_010}, "Use coins in steps of 25, so the discount is in whole rupees"),
        # Half of a ₹300 bill is 3,750 coins.
        ({"points": 5_000, "bill_amount_rupees": "300"}, "Coins can pay at most 50% of a bill"),
    ):
        response = redeem(client, patient, headers, **fields)
        assert response.status_code == 422, response.text
        assert response.json()["detail"] == detail

    short = redeem(client, patient, headers, points=7_000)
    assert short.status_code == 409, short.text
    assert short.json()["detail"] == "The wallet has 6,000 coins now. Review the redemption again."
    for fields in ({"request_id": None}, {"bill_amount_rupees": "0"}, {"bill_amount_rupees": "10.555"}, {"points": "5000"}):
        assert redeem(client, patient, headers, **fields).status_code == 422
    assert entries(db_session, patient, "redemption") == []
    assert balance(db_session, patient) == 6_000


def test_only_an_admin_redeems_and_only_from_an_active_wallet(client, db_session):
    patient, admin = wallet_with(db_session, 20_000)
    patient_user = db_session.get(User, patient.user_id)
    assert redeem(client, patient, {}).status_code == 401
    assert redeem(client, patient, access_headers(patient_user, db_session)).status_code == 403
    assert client.get(REDEEM.format(patient.id), headers=access_headers(patient_user, db_session)).status_code == 403

    headers = access_headers(admin, db_session)
    assert redeem(client, type("Missing", (), {"id": uuid.uuid4()}), headers).status_code == 404
    patient_user.is_active = False
    db_session.commit()
    assert redeem(client, patient, headers).status_code == 404
    assert client.get(REDEEM.format(patient.id), headers=headers).status_code == 404
    assert entries(db_session, patient, "redemption") == []


def test_repeating_a_redemption_spends_once(client, db_session):
    patient, admin = wallet_with(db_session, 30_000)
    headers = access_headers(admin, db_session)
    request_id = str(uuid.uuid4())

    first = redeem(client, patient, headers, request_id=request_id)
    replay = redeem(client, patient, headers, request_id=request_id)
    assert first.status_code == replay.status_code == 200
    assert replay.json()["redemption_id"] == first.json()["redemption_id"]
    assert balance(db_session, patient) == 20_000

    changed = redeem(client, patient, headers, request_id=request_id, points=12_500)
    assert changed.status_code == 409
    assert changed.json()["detail"] == "This request was already used for a different redemption. Review it again."
    assert len(entries(db_session, patient, "redemption")) == 1


def test_a_reversal_returns_the_coins_once_and_keeps_the_history(client, db_session):
    patient, admin = wallet_with(db_session, 20_000)
    headers = access_headers(admin, db_session)
    receipt = redeem(client, patient, headers).json()
    redemption_id = receipt["redemption_id"]
    path = REVERSE.format(patient.id, redemption_id)

    assert client.post(path, headers=headers, json={"reason": "  "}).status_code == 422
    assert client.post(REVERSE.format(uuid.uuid4(), redemption_id), headers=headers,
                       json={"reason": "Wrong patient"}).status_code == 404

    reversed_ = client.post(path, headers=headers, json={"reason": "Wrong patient"})
    assert reversed_.status_code == 200, reversed_.text
    body = reversed_.json()
    assert (body["status"], body["reversal_reason"], body["reversed_by"], body["total_points"]) == (
        "reversed", "Wrong patient", "Admin Name", 20_000,
    )
    # A repeated click returns the same receipt; a different reversal is refused.
    assert client.post(path, headers=headers, json={"reason": "Wrong patient"}).json()["total_points"] == 20_000
    again = client.post(path, headers=headers, json={"reason": "Another reason"})
    assert again.status_code == 409
    assert again.json()["detail"] == "This redemption was already reversed"

    [spent] = entries(db_session, patient, "redemption")
    [returned] = entries(db_session, patient, "redemption_reversal")
    assert (returned.points, returned.balance_after, returned.reversal_of_id) == (10_000, 20_000, spent.id)
    row = db_session.get(PatientRedemption, uuid.UUID(redemption_id))
    assert (row.status, row.reversal_entry_id) == ("reversed", returned.id)

    patient_user = db_session.get(User, patient.user_id)
    dashboard = client.get(DASHBOARD, headers=access_headers(patient_user, db_session)).json()
    assert (dashboard["earned_points"], dashboard["redeemed_points"], dashboard["total_points"]) == (20_000, 0, 20_000)
    overview = client.get(OVERVIEW, headers=headers).json()
    assert (overview["loyalty_points_issued"], overview["loyalty_points_redeemed"], overview["loyalty_points_available"]) == (
        20_000, 0, 20_000,
    )
    history = client.get(REDEEM.format(patient.id), headers=headers).json()["redemptions"]
    assert [(row["status"], row["reversal_reason"]) for row in history] == [("reversed", "Wrong patient")]
