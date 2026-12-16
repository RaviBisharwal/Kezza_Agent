from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi.testclient import TestClient

from app import config
from app.config import DEV_OTP_CODE


def _register(client: TestClient, phone: str, name: str, role: str, referral_code: str | None = None):
    assert client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 200
    verify = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": DEV_OTP_CODE})
    assert verify.status_code == 200
    return client.post("/api/v1/auth/register", json={
        "phone_e164": phone, "full_name": name, "role": role, "referral_code": referral_code,
        "registration_token": verify.json()["registration_token"],
    })


def _registered(client: TestClient, *args) -> dict:
    response = _register(client, *args)
    assert response.status_code == 200
    return response.json()


@pytest.mark.parametrize(("app_url", "expected"), [
    ("https://app.example.com", ("https", "app.example.com", "/join")),
    ("http://192.168.1.20:8081", ("http", "192.168.1.20:8081", "/join")),
    # Without a web address the link opens the installed app through its own scheme.
    ("", ("kezza-agent", "join", "")),
])
def test_referral_link_opens_this_app_with_the_partner_code(client: TestClient, monkeypatch, app_url, expected):
    monkeypatch.setattr("app.services.referral_service.APP_PUBLIC_URL", app_url)
    agent = _registered(client, "+919821110080", "Referral agent", "agent")
    summary = client.get("/api/v1/referrals/my-code", headers={"Authorization": f"Bearer {agent['access_token']}"})
    assert summary.status_code == 200
    link = urlsplit(summary.json()["referral_link"])
    assert (link.scheme, link.netloc, link.path, link.fragment) == (*expected, "")
    assert parse_qs(link.query, strict_parsing=True) == {"code": [agent["user"]["agent_code"]]}


def test_app_address_must_be_an_allowed_web_origin(monkeypatch):
    monkeypatch.setattr(config, "WEB_ALLOWED_ORIGINS", ("http://192.168.1.20:8081",))
    for allowed in ("", "http://192.168.1.20:8081"):
        monkeypatch.setattr(config, "APP_PUBLIC_URL", allowed)
        config.validate_http_settings()
    for refused in ("http://192.168.1.21:8081", "http://192.168.1.20:8081/", "http://192.168.1.20:8081/join"):
        monkeypatch.setattr(config, "APP_PUBLIC_URL", refused)
        with pytest.raises(RuntimeError, match="APP_PUBLIC_URL"):
            config.validate_http_settings()


def test_shared_referral_link_attributes_patient_and_keeps_existing_lead(client: TestClient):
    agent = _registered(client, "+919821110081", "Referral agent", "agent")
    agent_headers = {"Authorization": f"Bearer {agent['access_token']}"}
    summary = client.get("/api/v1/referrals/my-code", headers=agent_headers)
    assert summary.status_code == 200
    code, = parse_qs(urlsplit(summary.json()["referral_link"]).query, strict_parsing=True)["code"]
    assert code == agent["user"]["agent_code"]

    lead_phone = "+919821110082"
    lead = client.post("/api/v1/referrals/lead", headers=agent_headers, json={
        "patient_name": "Pre-entered patient", "patient_phone_e164": lead_phone, "service_interest": "Hair care",
    })
    assert lead.status_code == 200
    lead_id = lead.json()["id"]

    for name, phone in (("Registered patient", lead_phone), ("New link patient", "+919821110083")):
        patient = _registered(client, phone, name, "patient", code)
        patient_headers = {"Authorization": f"Bearer {patient['access_token']}"}
        attribution = client.get("/api/v1/referrals/patient-attribution", headers=patient_headers)
        assert attribution.status_code == 200
        assert attribution.json()["referring_agent_code"] == code

    referrals = client.get("/api/v1/referrals", headers=agent_headers)
    assert referrals.status_code == 200
    rows = referrals.json()
    assert len(rows) == 2
    saved_lead = next(row for row in rows if row["id"] == lead_id)
    assert saved_lead["patient_name"] == "Pre-entered patient"
    assert saved_lead["service_interest"] == "Hair care"


def test_patient_already_referred_by_another_partner_can_join_without_the_code(client: TestClient):
    first = _registered(client, "+919821110084", "First partner", "agent")
    second = _registered(client, "+919821110085", "Second partner", "agent")
    phone = "+919821110086"
    lead = client.post("/api/v1/referrals/lead", headers={"Authorization": f"Bearer {first['access_token']}"}, json={
        "patient_name": "Referred patient", "patient_phone_e164": phone, "service_interest": "Hair care",
    })
    assert lead.status_code == 200

    client.post("/api/v1/auth/otp/request", json={"phone_e164": phone})
    verify = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": DEV_OTP_CODE})
    details = {
        "phone_e164": phone, "full_name": "Referred patient", "role": "patient",
        "registration_token": verify.json()["registration_token"],
    }
    refused = client.post("/api/v1/auth/register", json={**details, "referral_code": second["user"]["agent_code"]})
    assert refused.status_code == 400
    assert "Remove the referral code" in refused.json()["detail"]

    # The same verification still works once the code is removed, and the first partner keeps the referral.
    joined = client.post("/api/v1/auth/register", json=details)
    assert joined.status_code == 200
    attribution = client.get("/api/v1/referrals/patient-attribution", headers={"Authorization": f"Bearer {joined.json()['access_token']}"})
    assert attribution.json()["referring_agent_code"] == first["user"]["agent_code"]
