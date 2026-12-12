"""Leads added before referral coins started get their 100-coin bonus once, from a preview-first command."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select

from app.models.agent_reward import AgentRewardCredit
from app.models.domain_audit_event import DomainAuditEvent
from app.models.referral import Referral
from app.services.agent_reward_service import BACKFILL_REASON, add_referral_bonus, backfill_referral_bonuses
from app.tests.test_partner_network import partner


def old_leads(db):
    _, early = partner(db, "+919845700001", "AGT-EARLY")
    self_user, self_agent = partner(db, "+919845700002", "AGT-SELFONLY")
    _, suspended = partner(db, "+919845700003", "AGT-SUSPENDED", status="suspended")
    leads = [
        Referral(patient_name="Early lead", patient_phone_e164="+919845700011", referring_agent_id=early.id, status="converted"),
        Referral(patient_name="Already rewarded", patient_phone_e164="+919845700012", referring_agent_id=early.id, status="registered"),
        # A partner's own number never earns a referral bonus.
        Referral(patient_name="Own number", patient_phone_e164=self_user.phone_e164, referring_agent_id=self_agent.id, status="registered"),
        Referral(patient_name="Suspended partner lead", patient_phone_e164="+919845700013", referring_agent_id=suspended.id, status="registered"),
    ]
    db.add_all(leads)
    db.flush()
    add_referral_bonus(leads[1], db)
    db.commit()
    return leads[0]


def test_backfill_previews_then_grants_missing_referral_coins_once(db_session):
    eligible = old_leads(db_session)

    preview = backfill_referral_bonuses(db_session)

    assert [(lead["referral_id"], lead["agent_code"], lead["coins"]) for lead in preview] == [(str(eligible.id), "AGT-EARLY", 100)]
    assert db_session.scalar(select(func.count(AgentRewardCredit.id))) == 1

    granted = backfill_referral_bonuses(db_session, apply=True)

    assert granted == preview
    credit = db_session.scalar(select(AgentRewardCredit).where(AgentRewardCredit.reason == BACKFILL_REASON))
    assert (credit.referral_id, credit.kind, credit.amount_hundredths) == (eligible.id, "referral", 10_000)
    expires_at = credit.expires_at.replace(tzinfo=credit.expires_at.tzinfo or timezone.utc)
    assert timedelta(days=88) < expires_at - datetime.now(timezone.utc) < timedelta(days=93)
    event = db_session.scalar(select(DomainAuditEvent).where(DomainAuditEvent.action == "agent_reward.backfilled"))
    assert (event.entity_id, event.actor_kind, event.actor_user_id) == (credit.id, "operator", None)
    assert backfill_referral_bonuses(db_session, apply=True) == []
    assert db_session.scalar(select(func.count(AgentRewardCredit.id))) == 2
