"""Deliver every referral to a configured Google Sheet."""

import asyncio
import logging
import os
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
from itertools import count
from typing import Callable
from uuid import UUID
from zoneinfo import ZoneInfo

from requests import Response
from requests.exceptions import RequestException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import APP_ENV
from app.database import SessionLocal
from app.models.agent import Agent
from app.models.referral import Referral
from app.models.referral_sheet_export import ReferralSheetExport
from app.models.user import DELETED_PHONE_PREFIX, User

logger = logging.getLogger(__name__)
SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets"
MARKER_KEY = "kezza_referral_v1"
REFERRALS_TABLE = "Kezza Referrals"
REFERRAL_HEADERS = (
    "S.No.", "Referral agent name", "Patient name", "Mobile no.", "Treatment required", "Visit date", "Date added",
)
REFERRAL_COLUMN_TYPES = ("DOUBLE", "TEXT", "TEXT", "TEXT", "TEXT", "DATE", "DATE")
SHEETS_DATE_EPOCH = date(1899, 12, 30)
IST = ZoneInfo("Asia/Kolkata")


@dataclass(frozen=True)
class SheetDestination:
    spreadsheet_id: str
    tab_id: int | None

    @classmethod
    def configured(cls):
        if APP_ENV == "test" or os.getenv("GOOGLE_SHEETS_EXPORT_ENABLED", "").lower().strip() != "true":
            return None
        spreadsheet = os.getenv("GOOGLE_SHEETS_SPREADSHEET_ID", "").strip()
        tab = os.getenv("GOOGLE_SHEETS_TAB_ID", "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,160}", spreadsheet):
            raise ValueError("Set a valid Google Sheets spreadsheet ID.")
        if not tab:
            return cls(spreadsheet, None)
        if not re.fullmatch(r"[0-9]{1,10}", tab):
            raise ValueError("Set a numeric Google Sheets tab ID.")
        tab_id = int(tab)
        if tab_id > 2_147_483_647:
            raise ValueError("The Google Sheets tab ID is out of range.")
        return cls(spreadsheet, tab_id)


class SheetsDeliveryError(Exception):
    """An error safe to report without response bodies or patient information."""


def marker_id(referral_id: UUID, attempt: int) -> int:
    digest = sha256(referral_id.bytes + bytes([attempt])).digest()
    return int.from_bytes(digest[:4], "big") % 2_147_483_647 + 1


def _date_added(referral: Referral) -> date:
    created_at = referral.created_at
    if created_at is None:
        return referral.referral_date
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=timezone.utc)
    return created_at.astimezone(IST).date()


def _date_cell(value: date | None) -> dict:
    if value is None:
        return {}
    return {
        "userEnteredValue": {"numberValue": (value - SHEETS_DATE_EPOCH).days},
        "userEnteredFormat": {"numberFormat": {"type": "DATE", "pattern": "dd mmm yyyy"}},
    }


class SheetsWriter:
    def __init__(self, destination: SheetDestination, send: Callable[..., Response]):
        self.destination = destination
        self.send = send
        self.base = f"https://sheets.googleapis.com/v4/spreadsheets/{destination.spreadsheet_id}"
        self.table_id: str | None = None

    def _create_referral_table(self, sheets: list[dict]) -> str:
        used_ids = {sheet["properties"]["sheetId"] for sheet in sheets}
        sheet_id = next(candidate for candidate in count() if candidate not in used_ids)
        requests = [{"addSheet": {"properties": {
            "sheetId": sheet_id,
            "title": REFERRALS_TABLE,
            "index": 0,  # The spreadsheet opens on its first tab.
            "gridProperties": {"rowCount": 100, "columnCount": len(REFERRAL_HEADERS), "frozenRowCount": 1},
        }}}, {"addTable": {"table": {
            "name": REFERRALS_TABLE,
            "range": {"sheetId": sheet_id, "startRowIndex": 0, "endRowIndex": 2,
                      "startColumnIndex": 0, "endColumnIndex": len(REFERRAL_HEADERS)},
            "columnProperties": [
                {"columnIndex": index, "columnName": label, "columnType": column_type}
                for index, (label, column_type) in enumerate(zip(REFERRAL_HEADERS, REFERRAL_COLUMN_TYPES))
            ],
        }}}]
        for index, width in enumerate((64, 180, 180, 146, 330, 112, 112)):
            requests.append({"updateDimensionProperties": {
                "range": {"sheetId": sheet_id, "dimension": "COLUMNS", "startIndex": index, "endIndex": index + 1},
                "properties": {"pixelSize": width}, "fields": "pixelSize",
            }})
        response = self.send("POST", f"{self.base}:batchUpdate", json={"requests": requests})
        if not 200 <= response.status_code < 300:
            raise SheetsDeliveryError(f"Could not create Kezza Referrals table (Google HTTP {response.status_code}).")
        return response.json()["replies"][1]["addTable"]["table"]["tableId"]

    def ensure_table(self) -> str:
        if self.table_id is not None:
            return self.table_id
        response = self.send("GET", self.base, params={
            "fields": (
                "sheets(properties(sheetId,title,sheetType),"
                "tables(tableId,name,range,columnProperties(columnIndex,columnName)))"
            ),
        })
        if response.status_code != 200:
            raise SheetsDeliveryError(f"Google HTTP {response.status_code}")
        try:
            sheets = response.json()["sheets"]
            pinned = self.destination.tab_id
            target = next((sheet for sheet in sheets if (
                sheet["properties"]["sheetId"] == pinned if pinned is not None
                else sheet["properties"]["title"] == REFERRALS_TABLE
            )), None)
            if target is None and pinned is None:
                if any(table["name"] == REFERRALS_TABLE for sheet in sheets for table in sheet.get("tables", [])):
                    raise SheetsDeliveryError("The Kezza Referrals table is on another tab. Set GOOGLE_SHEETS_TAB_ID for that tab.")
                table_id = self._create_referral_table(sheets)
            else:
                if target is None or target["properties"]["sheetType"] != "GRID":
                    raise SheetsDeliveryError("The configured Kezza Referrals tab is unavailable.")
                table = next((table for table in target.get("tables", []) if table["name"] == REFERRALS_TABLE), None)
                if table is None:
                    raise SheetsDeliveryError("Add the Kezza Referrals table to the configured tab before exporting.")
                grid = table["range"]
                columns = sorted(table["columnProperties"], key=lambda column: column.get("columnIndex", 0))
                if (grid.get("startRowIndex", 0) != 0 or grid.get("startColumnIndex", 0) != 0
                        or grid.get("endColumnIndex") != len(REFERRAL_HEADERS)
                        or tuple(column["columnName"] for column in columns) != REFERRAL_HEADERS):
                    raise SheetsDeliveryError("The Kezza Referrals table does not have the expected seven columns at A1:G1.")
                table_id = table["tableId"]
            if not isinstance(table_id, str) or not table_id:
                raise ValueError("Missing table ID")
        except (IndexError, KeyError, TypeError, ValueError) as error:
            raise SheetsDeliveryError("Google returned incomplete spreadsheet table metadata.") from error
        self.table_id = table_id
        return table_id

    def append_lead(
        self, referral_id: UUID, agent_name: str, patient_name: str, phone: str, treatment: str,
        visit_date: date | None, date_added: date,
    ) -> None:
        table_id = self.ensure_table()
        cells = [{"userEnteredValue": {"formulaValue": "=ROW()-1"}}]
        for value in (agent_name, patient_name, phone, treatment):
            cells.append({"userEnteredValue": {"stringValue": value}})
        cells[4]["userEnteredFormat"] = {"wrapStrategy": "WRAP"}
        cells.extend((_date_cell(visit_date), _date_cell(date_added)))
        for attempt in range(4):
            marker = marker_id(referral_id, attempt)
            response = self.send("POST", f"{self.base}:batchUpdate", json={
                "requests": [
                    {"appendCells": {
                        "tableId": table_id,
                        "rows": [{"values": cells}],
                        "fields": "userEnteredValue,userEnteredFormat",
                    }},
                    {"createDeveloperMetadata": {"developerMetadata": {
                        "metadataId": marker,
                        "metadataKey": MARKER_KEY,
                        "metadataValue": str(referral_id),
                        "location": {"spreadsheet": True},
                        "visibility": "PROJECT",
                    }}},
                ],
            })
            if 200 <= response.status_code < 300:
                return
            if response.status_code not in (400, 409):
                self.table_id = None
                raise SheetsDeliveryError(f"Google HTTP {response.status_code}")

            existing = self.send("GET", f"{self.base}/developerMetadata/{marker}")
            if not 200 <= existing.status_code < 300:
                self.table_id = None
                raise SheetsDeliveryError(f"Google HTTP {response.status_code}")
            try:
                metadata = existing.json()
            except ValueError:
                raise SheetsDeliveryError("Invalid Google metadata response") from None
            if not isinstance(metadata, dict) or metadata.get("metadataId") != marker:
                raise SheetsDeliveryError("Invalid Google metadata response")
            if metadata.get("metadataKey") == MARKER_KEY and metadata.get("metadataValue") == str(referral_id):
                # The first request applied but its response was lost.
                return
            # This ID belongs to a different row. Try the next deterministic ID.
        raise SheetsDeliveryError("Google metadata ID conflict")


def export_next(db: Session, writer: SheetsWriter) -> bool:
    now = datetime.now(timezone.utc)
    row = db.execute(
        select(Referral, User.full_name, ReferralSheetExport)
        .join(Agent, Agent.id == Referral.referring_agent_id)
        .join(User, User.id == Agent.user_id)
        .outerjoin(ReferralSheetExport, ReferralSheetExport.referral_id == Referral.id)
        .where(
            ReferralSheetExport.exported_at.is_(None),
            # A patient who deleted their account before the export has no details left to send.
            ~Referral.patient_phone_e164.startswith(DELETED_PHONE_PREFIX),
            or_(ReferralSheetExport.retry_at.is_(None), ReferralSheetExport.retry_at <= now),
        )
        .order_by(Referral.created_at, Referral.id)
        .limit(1)
        .with_for_update(of=Referral, skip_locked=True, key_share=True)
    ).first()
    if row is None:
        return False

    referral, agent_name, delivery = row
    if delivery is None:
        delivery = ReferralSheetExport(referral_id=referral.id, attempts=0)
        db.add(delivery)
    delivery.attempts += 1
    try:
        writer.append_lead(
            referral.id, agent_name, referral.patient_name, referral.patient_phone_e164,
            referral.service_interest or "", referral.visit_date, _date_added(referral),
        )
    except SheetsDeliveryError as error:
        delay = min(3600, 30 * 2 ** min(delivery.attempts - 1, 7))
        delivery.retry_at = datetime.now(timezone.utc) + timedelta(seconds=delay)
        logger.warning("A Google Sheets lead export is scheduled to retry (%s).", error)
    else:
        delivery.exported_at = datetime.now(timezone.utc)
        delivery.retry_at = None
    db.commit()
    return True


def _open_writer(destination: SheetDestination):
    # Keep Google authentication optional when export is disabled.
    from google.auth import default
    from google.auth.exceptions import GoogleAuthError
    from google.auth.transport.requests import AuthorizedSession

    credentials, _ = default(scopes=[SHEETS_SCOPE])
    session = AuthorizedSession(credentials, refresh_timeout=5)

    def send(method: str, url: str, **kwargs):
        try:
            return session.request(method, url, timeout=(4, 10), allow_redirects=False, **kwargs)
        except (RequestException, GoogleAuthError):
            raise SheetsDeliveryError("Connection or authorization error") from None

    return SheetsWriter(destination, send), session


async def run_export_loop(destination: SheetDestination, stop: asyncio.Event):
    writer = session = None

    def deliver():
        nonlocal writer, session
        if writer is None:
            writer, session = _open_writer(destination)
        writer.ensure_table()
        with SessionLocal() as db:
            return export_next(db, writer)

    try:
        while not stop.is_set():
            try:
                delay = 2 if await asyncio.to_thread(deliver) else 15
            except SheetsDeliveryError as error:
                logger.warning("Google Sheets lead export is unavailable (%s).", error)
                delay = 30
            except Exception as error:
                # Database and credential configuration outages must not prevent lead capture.
                logger.warning("Google Sheets lead export is unavailable (%s).", type(error).__name__)
                delay = 30
            try:
                await asyncio.wait_for(stop.wait(), timeout=delay)
            except asyncio.TimeoutError:
                continue
    finally:
        if session is not None:
            session.close()
