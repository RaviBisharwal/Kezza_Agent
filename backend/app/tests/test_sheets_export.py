import json
from datetime import date, datetime, timedelta, timezone

from requests import Response

from app.models.agent import Agent
from app.models.referral import Referral
from app.models.referral_sheet_export import ReferralSheetExport
from app.models.user import User
from app.services.sheets_export import SheetDestination, SheetsWriter, export_next


def response(status, body=None):
    result = Response()
    result.status_code = status
    result._content = json.dumps(body or {}).encode()
    return result


def test_only_consented_referrals_sync_and_retry_does_not_duplicate(db_session):
    user = User(full_name="Test Agent", phone_e164="+919800000817", role="agent")
    db_session.add(user)
    db_session.flush()
    agent = Agent(user_id=user.id, agent_code="AGT-SHEETS-TEST")
    db_session.add(agent)
    db_session.flush()
    opted_in = Referral(
        patient_name="=Literal Name", patient_phone_e164="+919800000818",
        referral_date=date(2026, 11, 22), referring_agent_id=agent.id,
        service_interest="=Literal service", sheet_export_consented_at=datetime.now(timezone.utc),
    )
    opted_out = Referral(
        patient_name="Not exported", patient_phone_e164="+919800000819", referring_agent_id=agent.id,
    )
    db_session.add_all([opted_in, opted_out])
    db_session.commit()

    rows = []
    markers = {}

    def send(method, url, **kwargs):
        if method == "GET":
            return response(200, markers[int(url.rsplit("/", 1)[1])])
        append, marker_request = kwargs["json"]["requests"]
        marker = marker_request["createDeveloperMetadata"]["developerMetadata"]
        if marker["metadataId"] in markers:
            return response(400)
        values = append["appendCells"]["rows"][0]["values"]
        rows.append([cell["userEnteredValue"]["stringValue"] for cell in values])
        markers[marker["metadataId"]] = marker
        # Google applied the batch but the worker could not observe success.
        return response(504)

    writer = SheetsWriter(SheetDestination("sample-private-sheet", 42), send)
    assert export_next(db_session, writer) is True
    delivery = db_session.get(ReferralSheetExport, opted_in.id)
    assert delivery is not None and delivery.exported_at is None
    assert delivery.attempts == 1 and delivery.retry_at is not None
    assert not export_next(db_session, writer)
    assert db_session.get(ReferralSheetExport, opted_out.id) is None

    delivery.retry_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    db_session.commit()
    assert export_next(db_session, writer) is True
    assert delivery.exported_at is not None and delivery.attempts == 2
    assert not export_next(db_session, writer)
    assert rows == [[str(opted_in.id), "2026-11-22", "=Literal Name", "+919800000818", "=Literal service", "AGT-SHEETS-TEST"]]


def test_unpinned_sheet_link_uses_first_grid_tab_and_caches_its_id():
    import uuid

    calls = []

    def send(method, url, **kwargs):
        calls.append(method)
        if method == "GET":
            return response(200, {"sheets": [
                {"properties": {"sheetId": 1, "index": 0, "sheetType": "OBJECT"}},
                {"properties": {"sheetId": 35, "index": 2, "sheetType": "GRID"}},
                {"properties": {"sheetId": 17, "index": 1, "sheetType": "GRID"}},
            ]})
        append = kwargs["json"]["requests"][0]["appendCells"]
        assert append["sheetId"] == 17
        return response(200, {})

    writer = SheetsWriter(SheetDestination("sample-private-sheet", None), send)
    for _ in range(2):
        writer.append_lead(uuid.uuid4(), ["Test lead"])
    assert calls == ["GET", "POST", "POST"]
