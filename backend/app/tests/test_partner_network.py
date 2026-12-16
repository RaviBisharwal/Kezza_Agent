"""The partner network: a sponsor sees only the partners who joined with their own code."""

from sqlalchemy import select

from app.models.agent import Agent
from app.models.patient import Patient
from app.models.referral import Referral
from app.models.user import User
from app.tests.test_lead_date import access_headers

NETWORK = "/api/v1/referrals/network"
MY_CODE = "/api/v1/referrals/my-code"


def partner(db, phone, code, *, sponsor=None, name="Partner", status="active"):
    user = User(full_name=name, phone_e164=phone, role="agent")
    db.add(user)
    db.flush()
    agent = Agent(user_id=user.id, agent_code=code, status=status, sponsor_agent_id=sponsor.id if sponsor else None)
    db.add(agent)
    db.flush()
    return user, agent


def lead(db, agent, phone, status="registered"):
    db.add(Referral(patient_name="Lead patient", patient_phone_e164=phone, referring_agent_id=agent.id, status=status))


def network_accounts(db):
    sponsor_user, sponsor = partner(db, "+919845500001", "AGT-NETSPONSOR", name="Sponsor Partner")
    _, first = partner(db, "+919845500002", "AGT-NETFIRST", sponsor=sponsor, name="First Recruit")
    _, second = partner(db, "+919845500003", "AGT-NETSECOND", sponsor=sponsor, name="Second Recruit", status="pending_verification")
    # A recruit of a recruit belongs to the first recruit's network, not the sponsor's.
    partner(db, "+919845500004", "AGT-NETGRANDCHILD", sponsor=first, name="Second Level")
    other_user, _ = partner(db, "+919845500005", "AGT-NETOTHER", name="Unrelated Partner")
    lead(db, first, "+919845500011", status="converted")
    lead(db, first, "+919845500012")
    lead(db, sponsor, "+919845500013", status="converted")
    db.commit()
    return sponsor_user, other_user


def test_sponsor_sees_direct_recruits_with_their_counts(client, db_session):
    sponsor_user, _ = network_accounts(db_session)

    response = client.get(NETWORK, headers=access_headers(sponsor_user, db_session))

    assert response.status_code == 200
    members = {member["agent_code"]: member for member in response.json()}
    assert set(members) == {"AGT-NETFIRST", "AGT-NETSECOND"}
    first = members["AGT-NETFIRST"]
    assert (first["full_name"], first["status"], first["total_referrals"], first["converted_count"]) == ("First Recruit", "active", 2, 1)
    second = members["AGT-NETSECOND"]
    assert (second["status"], second["total_referrals"], second["converted_count"]) == ("pending_verification", 0, 0)
    assert all(set(member) == {"agent_code", "full_name", "status", "joined_at", "total_referrals", "converted_count"} for member in members.values())


def test_other_partners_cannot_see_someone_elses_network(client, db_session):
    _, other_user = network_accounts(db_session)

    response = client.get(NETWORK, headers=access_headers(other_user, db_session))

    assert response.status_code == 200
    assert response.json() == []


def test_a_partner_sees_only_the_code_they_joined_with(client, db_session):
    sponsor_user, other_user = network_accounts(db_session)
    recruit = db_session.scalar(select(User).join(Agent, Agent.user_id == User.id).where(Agent.agent_code == "AGT-NETFIRST"))

    joined = client.get(MY_CODE, headers=access_headers(recruit, db_session))

    assert joined.status_code == 200
    assert joined.json()["sponsor_code"] == "AGT-NETSPONSOR"
    assert sponsor_user.full_name not in joined.text and sponsor_user.phone_e164 not in joined.text
    for direct in (sponsor_user, other_user):
        response = client.get(MY_CODE, headers=access_headers(direct, db_session))
        assert response.status_code == 200 and response.json()["sponsor_code"] is None


def test_patients_admins_and_anonymous_callers_are_refused(client, db_session):
    network_accounts(db_session)
    patient_user = User(full_name="Network Patient", phone_e164="+919845500021", role="patient")
    admin_user = User(full_name="Network Admin", phone_e164="+919845500022", role="admin")
    db_session.add_all([patient_user, admin_user])
    db_session.flush()
    db_session.add(Patient(user_id=patient_user.id))
    db_session.commit()

    assert client.get(NETWORK, headers=access_headers(patient_user, db_session)).status_code == 403
    assert client.get(NETWORK, headers=access_headers(admin_user, db_session)).status_code == 403
    assert client.get(NETWORK).status_code == 401
