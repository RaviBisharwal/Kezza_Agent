import json
import uuid
from datetime import date, datetime, timedelta, timezone

import pytest
from requests import Response
from sqlalchemy import select

from app.config import DEV_OTP_CODE
from app.models.agent import Agent
from app.models.referral import Referral
from app.models.referral_sheet_export import ReferralSheetExport
from app.models.user import User
from app.services.sheets_export import (
    REFERRAL_HEADERS, SheetDestination, SheetsDeliveryError, SheetsWriter, export_next,
)


def response(status, body=None):
    result = Response()
    result.status_code = status
    result._content = json.dumps(body or {}).encode()
    return result


def referral_tab(headers=REFERRAL_HEADERS):
    return {
        "properties": {"sheetId": 42, "title": "Kezza Referrals", "sheetType": "GRID"},
        "tables": [{
            "tableId": "referral-table", "name": "Kezza Referrals", "range": {"endColumnIndex": 7},
            "columnProperties": [{"columnIndex": index, "columnName": name} for index, name in enumerate(headers)],
        }],
    }


def test_retry_after_a_lost_response_does_not_duplicate_the_row(db_session):
    user = User(full_name="Test Agent", phone_e164="+919800000817", role="agent")
    db_session.add(user)
    db_session.flush()
    agent = Agent(user_id=user.id, agent_code="AGT-SHEETS-TEST")
    db_session.add(agent)
    db_session.flush()
    lead = Referral(
        patient_name="=Literal Name", patient_phone_e164="+919800000818",
        referral_date=date(2026, 11, 22), referring_agent_id=agent.id,
        created_at=datetime(2026, 11, 23, 19, 0),
        visit_date=date(2026, 12, 15),
        service_interest="=Literal service", sheet_export_consented_at=datetime.now(timezone.utc),
    )
    db_session.add(lead)
    db_session.commit()

    rows = []
    markers = {}

    def send(method, url, **kwargs):
        if method == "GET" and "params" in kwargs:
            return response(200, {"sheets": [referral_tab()]})
        if method == "GET":
            return response(200, markers[int(url.rsplit("/", 1)[1])])
        append, marker_request = kwargs["json"]["requests"]
        marker = marker_request["createDeveloperMetadata"]["developerMetadata"]
        if marker["metadataId"] in markers:
            return response(400)
        assert append["appendCells"]["tableId"] == "referral-table"
        values = append["appendCells"]["rows"][0]["values"]
        rows.append(values)
        markers[marker["metadataId"]] = marker
        # Google applied the batch but the worker could not observe success.
        return response(504)

    writer = SheetsWriter(SheetDestination("sample-private-sheet", 42), send)
    assert export_next(db_session, writer) is True
    delivery = db_session.get(ReferralSheetExport, lead.id)
    assert delivery is not None and delivery.exported_at is None
    assert delivery.attempts == 1 and delivery.retry_at is not None
    assert not export_next(db_session, writer)

    delivery.retry_at = datetime.now(timezone.utc) - timedelta(seconds=1)
    db_session.commit()
    assert export_next(db_session, writer) is True
    assert delivery.exported_at is not None and delivery.attempts == 2
    assert not export_next(db_session, writer)
    assert len(rows) == 1
    assert [cell["userEnteredValue"] for cell in rows[0]] == [
        {"formulaValue": "=ROW()-1"}, {"stringValue": "Test Agent"}, {"stringValue": "=Literal Name"},
        {"stringValue": "+919800000818"}, {"stringValue": "=Literal service"}, {"numberValue": 46371},
        {"numberValue": 46350},
    ]
    assert rows[0][5]["userEnteredFormat"]["numberFormat"]["type"] == "DATE"
    assert rows[0][6]["userEnteredFormat"]["numberFormat"]["type"] == "DATE"


def test_every_lead_syncs_oldest_first(client, db_session):
    def register(phone, name, role, code=None):
        assert client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 200
        proof = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": DEV_OTP_CODE}).json()
        created = client.post("/api/v1/auth/register", json={
            "phone_e164": phone, "full_name": name, "role": role, "referral_code": code,
            "registration_token": proof["registration_token"],
        })
        assert created.status_code == 200, created.text
        return created.json()

    partner = register("+919800000820", "Test Partner", "agent")
    # A patient who signs up with the partner's code becomes a lead without the partner's form.
    register("+919800000821", "Joined with the code", "patient", partner["user"]["agent_code"])
    added = client.post("/api/v1/referrals/lead", headers={"Authorization": f"Bearer {partner['access_token']}"}, json={
        "patient_name": "Added in the app", "patient_phone_e164": "+919800000822", "service_interest": "Hair care",
    })
    assert added.status_code == 200
    # A row written straight to the table, as a database tool does, carries no consent times.
    joined, in_app = db_session.scalars(select(Referral).order_by(Referral.patient_phone_e164)).all()
    typed = Referral(patient_name="Typed into the table", patient_phone_e164="+919800000823", referring_agent_id=joined.referring_agent_id)
    db_session.add(typed)
    for lead, hour in ((typed, 9), (joined, 10), (in_app, 11)):
        lead.created_at = datetime(2026, 12, 1, hour)
    db_session.commit()

    rows = []

    def send(method, _url, **kwargs):
        if method == "GET":
            return response(200, {"sheets": [referral_tab()]})
        rows.append(kwargs["json"]["requests"][0]["appendCells"]["rows"][0]["values"])
        return response(200, {})

    writer = SheetsWriter(SheetDestination("sample-private-sheet", 42), send)
    while export_next(db_session, writer):
        pass
    assert [row[2]["userEnteredValue"]["stringValue"] for row in rows] == ["Typed into the table", "Joined with the code", "Added in the app"]
    assert {row[1]["userEnteredValue"]["stringValue"] for row in rows} == {"Test Partner"}
    assert rows[1][4]["userEnteredValue"] == {"stringValue": ""} and rows[1][5] == {}


def test_unpinned_export_creates_a_separate_native_table_and_caches_its_id():
    calls = []

    def send(method, url, **kwargs):
        calls.append(method)
        if method == "GET":
            assert kwargs["params"] == {
                "fields": "sheets(properties(sheetId,title,sheetType),tables(tableId,name,range,columnProperties(columnIndex,columnName)))",
            }
            return response(200, {"sheets": [
                {"properties": {"sheetId": 17, "title": "Existing worksheet", "sheetType": "GRID"}},
            ]})
        requests = kwargs["json"]["requests"]
        if "addSheet" in requests[0]:
            assert requests[0]["addSheet"]["properties"]["title"] == "Kezza Referrals"
            assert requests[0]["addSheet"]["properties"]["index"] == 0
            table = requests[1]["addTable"]["table"]
            assert table["name"] == "Kezza Referrals"
            assert table["range"] == {"sheetId": 0, "startRowIndex": 0, "endRowIndex": 2, "startColumnIndex": 0, "endColumnIndex": 7}
            assert [(column["columnName"], column["columnType"]) for column in table["columnProperties"]] == [
                ("S.No.", "DOUBLE"), ("Referral agent name", "TEXT"), ("Patient name", "TEXT"),
                ("Mobile no.", "TEXT"), ("Treatment required", "TEXT"), ("Visit date", "DATE"),
                ("Date added", "DATE"),
            ]
            return response(200, {"replies": [{}, {"addTable": {"table": {"tableId": "new-table"}}}]})
        append = requests[0]["appendCells"]
        assert append["tableId"] == "new-table"
        assert append["rows"][0]["values"][5] == {}
        return response(200, {})

    writer = SheetsWriter(SheetDestination("sample-private-sheet", None), send)
    assert writer.ensure_table() == "new-table"
    for _ in range(2):
        writer.append_lead(uuid.uuid4(), "Test Agent", "Test Patient", "+919800000818", "Consultation", None, date(2026, 12, 1))
    assert calls == ["GET", "POST", "POST", "POST"]


def test_incompatible_existing_table_pauses_delivery_before_sending_patient_data():
    def send(method, url, **kwargs):
        assert method == "GET"
        return response(200, {"sheets": [referral_tab(("Old ID", "Old Name"))]})

    writer = SheetsWriter(SheetDestination("sample-private-sheet", 42), send)
    with pytest.raises(SheetsDeliveryError, match="expected seven columns"):
        writer.append_lead(uuid.uuid4(), "Test Agent", "Test Patient", "+919800000818", "Consultation", None, date(2026, 12, 1))
