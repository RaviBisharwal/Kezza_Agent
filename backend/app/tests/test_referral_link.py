from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient

from app.config import DEV_OTP_CODE


def test_shared_referral_link_attributes_patient_and_keeps_existing_lead(client: TestClient):
    def register(phone: str, name: str, role: str, referral_code: str | None = None):
        assert client.post("/api/v1/auth/otp/request", json={"phone_e164": phone}).status_code == 200
        verify = client.post("/api/v1/auth/otp/verify", json={"phone_e164": phone, "otp_code": DEV_OTP_CODE})
        assert verify.status_code == 200
        response = client.post("/api/v1/auth/register", json={
            "phone_e164": phone, "full_name": name, "role": role, "referral_code": referral_code,
            "registration_token": verify.json()["registration_token"],
        })
        assert response.status_code == 200
        return response.json()

    agent = register("+919821110081", "Referral agent", "agent")
    agent_headers = {"Authorization": f"Bearer {agent['access_token']}"}
    summary = client.get("/api/v1/referrals/my-code", headers=agent_headers)
    assert summary.status_code == 200
    link = urlsplit(summary.json()["referral_link"])
    assert (link.scheme, link.netloc, link.path, link.fragment) == ("kezzamobile", "login", "", "")
    code, = parse_qs(link.query, strict_parsing=True)["ref"]
    assert code == agent["user"]["agent_code"]

    lead_phone = "+919821110082"
    lead = client.post("/api/v1/referrals/lead", headers=agent_headers, json={
        "patient_name": "Pre-entered patient", "patient_phone_e164": lead_phone, "service_interest": "Hair care",
    })
    assert lead.status_code == 200
    lead_id = lead.json()["id"]

    for name, phone in (("Registered patient", lead_phone), ("New link patient", "+919821110083")):
        patient = register(phone, name, "patient", code)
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
