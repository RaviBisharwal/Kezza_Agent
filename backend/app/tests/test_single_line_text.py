"""Text that is only spaces is empty text, whatever minimum length a field asks for."""
import uuid

import pytest
from sqlalchemy import select

from app.models.branch import Branch
from app.models.referral import Referral
from app.schemas.admin import AdminPointsGrantSchema, AdminRedemptionReversalSchema
from app.schemas.payments import AdminReferralTreatmentEditSchema
from app.tests.test_lead_date import lead_accounts, lead_payload

SPACES = " " * 8


def test_agents_cannot_save_a_referral_without_a_name_or_treatment(client, db_session):
    agent, _ = lead_accounts(db_session)
    for field in ("patient_name", "service_interest"):
        response = client.post("/api/v1/referrals/lead", headers=agent, json=lead_payload(**{field: SPACES}))
        assert response.status_code == 422, field
    assert db_session.scalar(select(Referral)) is None

    saved = client.post("/api/v1/referrals/lead", headers=agent, json=lead_payload(patient_name="  Asha Verma  "))
    assert saved.status_code == 200, saved.text
    assert db_session.scalar(select(Referral.patient_name)) == "Asha Verma"


def test_a_branch_needs_a_name_and_a_city(client, db_session):
    _, admin = lead_accounts(db_session)
    branches = len(db_session.scalars(select(Branch)).all())
    branch = {"name": "Kezza Jaipur", "city": "Jaipur", "code": "JPR-09"}
    for field in ("name", "city"):
        assert client.post("/api/v1/admin/branches", headers=admin, json={**branch, field: SPACES}).status_code == 422, field
    assert len(db_session.scalars(select(Branch)).all()) == branches


@pytest.mark.parametrize(("schema", "values"), [
    (AdminRedemptionReversalSchema, {}),
    (AdminPointsGrantSchema, {"points": 10, "request_id": uuid.uuid4()}),
    (AdminReferralTreatmentEditSchema, {"amount_rupees": "100.00", "expected_amount_minor_units": 5_000}),
])
def test_audit_reasons_count_only_what_is_written(schema, values):
    for reason in (SPACES, "  a  "):
        with pytest.raises(ValueError, match="reason"):
            schema(reason=reason, **values)
    assert schema(reason="  Counted twice  ", **values).reason == "Counted twice"


def test_control_characters_inside_the_text_are_still_refused():
    with pytest.raises(ValueError, match="control characters"):
        AdminRedemptionReversalSchema(reason="Counted\ntwice")
