"""Deliver opted-in referrals to a configured Google Sheet."""

import asyncio
import logging
import os
import re
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from typing import Callable
from uuid import UUID

from requests import Response
from requests.exceptions import RequestException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.config import APP_ENV
from app.database import SessionLocal
from app.models.agent import Agent
from app.models.referral import Referral
from app.models.referral_sheet_export import ReferralSheetExport

logger = logging.getLogger(__name__)
SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets"
MARKER_KEY = "kezza_referral_v1"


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


class SheetsWriter:
    def __init__(self, destination: SheetDestination, send: Callable[..., Response]):
        self.destination = destination
        self.send = send
        self.base = f"https://sheets.googleapis.com/v4/spreadsheets/{destination.spreadsheet_id}"

    def _tab_id(self) -> int:
        if self.destination.tab_id is None:
            response = self.send("GET", self.base, params={"fields": "sheets(properties(sheetId,index,sheetType))"})
            if response.status_code != 200:
                raise SheetsDeliveryError(f"Google HTTP {response.status_code}")
            try:
                tabs = [item["properties"] for item in response.json()["sheets"]]
                first = min((tab for tab in tabs if tab.get("sheetType") == "GRID"), key=lambda tab: tab.get("index", 0))
                tab_id = int(first["sheetId"])
            except (KeyError, TypeError, ValueError) as error:
                raise SheetsDeliveryError("The spreadsheet has no usable grid tab.") from error
            self.destination = SheetDestination(self.destination.spreadsheet_id, tab_id)
        return self.destination.tab_id

    def append_lead(self, referral_id: UUID, values: list[str]) -> None:
        tab_id = self._tab_id()
        for attempt in range(4):
            marker = marker_id(referral_id, attempt)
            response = self.send("POST", f"{self.base}:batchUpdate", json={
                "requests": [
                    {"appendCells": {
                        "sheetId": tab_id,
                        "rows": [{"values": [{"userEnteredValue": {"stringValue": value}} for value in values]}],
                        "fields": "userEnteredValue",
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
                raise SheetsDeliveryError(f"Google HTTP {response.status_code}")

            existing = self.send("GET", f"{self.base}/developerMetadata/{marker}")
            if not 200 <= existing.status_code < 300:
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
        select(Referral, Agent.agent_code, ReferralSheetExport)
        .join(Agent, Agent.id == Referral.referring_agent_id)
        .outerjoin(ReferralSheetExport, ReferralSheetExport.referral_id == Referral.id)
        .where(
            Referral.sheet_export_consented_at.is_not(None),
            ReferralSheetExport.exported_at.is_(None),
            or_(ReferralSheetExport.retry_at.is_(None), ReferralSheetExport.retry_at <= now),
        )
        .order_by(Referral.sheet_export_consented_at, Referral.id)
        .limit(1)
        .with_for_update(of=Referral, skip_locked=True, key_share=True)
    ).first()
    if row is None:
        return False

    referral, agent_code, delivery = row
    if delivery is None:
        delivery = ReferralSheetExport(referral_id=referral.id, attempts=0)
        db.add(delivery)
    delivery.attempts += 1
    try:
        writer.append_lead(referral.id, [
            str(referral.id), referral.referral_date.isoformat(), referral.patient_name,
            referral.patient_phone_e164, referral.service_interest or "", agent_code,
        ])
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
        with SessionLocal() as db:
            return export_next(db, writer)

    try:
        while not stop.is_set():
            try:
                delay = 2 if await asyncio.to_thread(deliver) else 15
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
