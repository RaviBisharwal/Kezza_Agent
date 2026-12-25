"""Administrative CLI for Kezza platform operations.

Supports:
- Provisioning admin users with email & password (stored securely as PBKDF2-SHA256)
- Resetting admin passwords and enrolling authenticator apps
- Provisioning agent access for a verified-by-OTP phone number
- Reviewing pending agent commissions
- Approving single or all pending commissions
- Reconciling missing approval requests for verified referral treatments
- Recording verified treatment payments (which automatically calculates commissions)
"""

import argparse
import base64
import getpass
import logging
import re
import secrets
import sys
import uuid
from decimal import Decimal
from pathlib import Path
from typing import Optional

# Ensure backend directory is on sys.path for direct script execution
_backend_dir = str(Path(__file__).resolve().parent.parent)
if _backend_dir not in sys.path:
    sys.path.insert(0, _backend_dir)

from sqlalchemy import func, select
from sqlalchemy.exc import SQLAlchemyError

from app.database import SessionLocal
from app.models.patient import Patient
from app.models.user import User
from app.schemas.auth import ADMIN_NEW_PASSWORD_MIN_LENGTH, INDIAN_MOBILE_PATTERN, to_indian_e164
from app.services.admin_credentials import (
    encrypt_totp_secret,
    find_totp_step,
    get_admin_for_update,
    hash_password,
    new_totp_secret,
    validate_new_admin_password,
    verify_password,
)
from app.services.admin_service import (
    approve_all_pending_commissions,
    approve_commission,
    list_pending_commissions,
    pending_commission_totals,
)
from app.services.auth_service import add_agent_profile, clear_admin_lockout, get_user_by_phone, lock_otp_phone
from app.services.payment_service import process_treatment_payment
from app.services.referral_lock import lock_referral_phone
from app.services.session_service import revoke_user_sessions

PHONE_PATTERN = re.compile(INDIAN_MOBILE_PATTERN)
logger = logging.getLogger(__name__)


def _require_private_terminal() -> None:
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise ValueError("Use a private interactive terminal to manage administrator credentials")


def _prompt_admin_password(email: Optional[str]) -> Optional[str]:
    """Prompt for email-login credentials without exposing them in shell history."""
    if not email:
        return None
    _require_private_terminal()
    password = getpass.getpass(f"New administrator password ({ADMIN_NEW_PASSWORD_MIN_LENGTH}+ characters): ")
    confirmation = getpass.getpass("Confirm administrator password: ")
    if password != confirmation:
        raise ValueError("Passwords do not match")
    validate_new_admin_password(password, email.strip().lower())
    return password


def _placeholder_admin_phone() -> str:
    """A unique value for the required phone column of an admin who signs in by email.

    A leading 0 after +91 is not a valid Indian mobile number, so this can never be
    dialled or requested through the OTP endpoints, and no stranger owns it.
    """
    return f"+910{secrets.randbelow(10**10):010d}"


def provision_admin(
    name: str,
    email: Optional[str] = None,
    password: Optional[str] = None,
    phone_e164: Optional[str] = None,
    promote_existing: bool = False,
    super_admin: bool = False,
) -> str:
    full_name = name.strip()
    if not 1 <= len(full_name) <= 150:
        raise ValueError("Administrator name must contain 1 to 150 characters")

    clean_email = email.strip().lower() if email else None
    clean_phone = to_indian_e164(phone_e164) if phone_e164 else None

    if not clean_email and not clean_phone:
        raise ValueError("Either an administrator email or phone number is required")
    if clean_email and (not 3 <= len(clean_email) <= 255 or "@" not in clean_email):
        raise ValueError("Enter a valid administrator email address up to 255 characters")

    if clean_phone and not PHONE_PATTERN.fullmatch(clean_phone):
        raise ValueError(
            "Phone number must be an Indian mobile number: 10 digits, or +91 and the 10 digits, for example +919876543210"
        )

    if password is not None:
        validate_new_admin_password(password, clean_email)

    hashed_pw = hash_password(password) if password else None

    with SessionLocal.begin() as db:
        if clean_phone:
            lock_otp_phone(clean_phone, db)
        email_matches = []
        if clean_email:
            email_matches = db.scalars(
                select(User).where(func.lower(User.email) == clean_email).with_for_update()
            ).all()
        phone_user = None
        if clean_phone:
            phone_user = db.scalar(
                select(User).where(User.phone_e164 == clean_phone).with_for_update()
            )

        admins = [match for match in email_matches if match.role == "admin"]
        matches = admins or email_matches
        if len(matches) > 1:
            raise ValueError("This email is shared by multiple accounts. Resolve the account records before provisioning.")
        email_user = matches[0] if matches else None
        if email_user and phone_user and email_user.id != phone_user.id:
            raise ValueError("The supplied email and phone belong to different accounts.")
        user = email_user or phone_user

        if user:
            if user.role != "admin" and not promote_existing:
                raise ValueError(
                    f"This account ({clean_email or clean_phone}) is currently role '{user.role}'. "
                    "Pass --promote-existing to grant administrator privileges."
                )
            auth_changed = bool(
                hashed_pw or user.role != "admin" or not user.is_active
                or (clean_email and clean_email != user.email)
                or (clean_phone and clean_phone != user.phone_e164)
                or (super_admin and not user.is_super_admin)
            )
            if auth_changed:
                revoke_user_sessions(db, user.id)
            user.role = "admin"
            user.full_name = full_name
            if clean_email:
                user.email = clean_email
            if clean_phone:
                user.phone_e164 = clean_phone
            if hashed_pw:
                user.password_hash = hashed_pw
                clear_admin_lockout(user)
            if super_admin:
                user.is_super_admin = True
            user.is_active = True
            identifier = user.email or user.phone_e164
            return f"Updated {'super administrator' if user.is_super_admin else 'administrator'}: {identifier} ({full_name})"
        else:
            assigned_phone = clean_phone or _placeholder_admin_phone()
            user = User(
                phone_e164=assigned_phone,
                full_name=full_name,
                email=clean_email,
                password_hash=hashed_pw,
                role="admin",
                is_super_admin=super_admin,
                is_active=True,
            )
            db.add(user)
            identifier = clean_email or assigned_phone
            return f"Successfully provisioned {'super administrator' if super_admin else 'administrator'}: {identifier} ({full_name})"


def reset_admin_password(email: str, password: str) -> None:
    clean_email = email.strip().lower()
    validate_new_admin_password(password, clean_email)
    password_hash = hash_password(password)
    with SessionLocal.begin() as db:
        user = get_admin_for_update(clean_email, db)
        if user is None:
            raise ValueError("No unique administrator matches this email")
        if user.password_hash and verify_password(password, user.password_hash):
            raise ValueError("Choose a password different from the current password")
        user.password_hash = password_hash
        clear_admin_lockout(user)
        revoke_user_sessions(db, user.id)
        user_id = user.id
    logger.warning("event=admin_password_reset user_id=%s", user_id)


def enroll_admin_mfa(email: str, secret: bytes, code: str, *, replace: bool = False) -> None:
    matched_step = find_totp_step(secret, code)
    if matched_step is None:
        raise ValueError("The authenticator code did not match. Start enrollment again")
    with SessionLocal.begin() as db:
        user = get_admin_for_update(email.strip().lower(), db)
        if not user or not user.is_active or not user.password_hash:
            raise ValueError("Enroll an active administrator with a password")
        if user.admin_totp_secret and not replace:
            raise ValueError("An authenticator is already enrolled. Use --replace for verified recovery")
        user.admin_totp_secret = encrypt_totp_secret(user.id, secret)
        user.admin_totp_last_step = matched_step
        clear_admin_lockout(user)
        revoke_user_sessions(db, user.id)
        user_id = user.id
    logger.warning("event=admin_mfa_enrolled user_id=%s replaced=%s", user_id, replace)


def cmd_enroll_admin_mfa(email: str, *, replace: bool = False) -> None:
    _require_private_terminal()
    secret = new_totp_secret()
    print(f"Add a time-based account named Kezza ({email}) in the administrator's authenticator app.")
    print(f"Authenticator setup key: {base64.b32encode(secret).decode('ascii')}")
    code = getpass.getpass("Enter the six-digit code shown by the authenticator: ")
    enroll_admin_mfa(email, secret, code, replace=replace)
    print("Authenticator enrolled. Sign in with a fresh code.")


def provision_agent(name: str, phone_e164: str) -> None:
    full_name = name.strip()
    phone = to_indian_e164(phone_e164)
    if not 1 <= len(full_name) <= 150:
        raise ValueError("Agent name must contain 1 to 150 characters")
    if not PHONE_PATTERN.fullmatch(phone):
        raise ValueError("Agent phone must be an Indian mobile number: 10 digits, or +91 and the 10 digits")
    with SessionLocal.begin() as db:
        lock_otp_phone(phone, db)
        lock_referral_phone(db, phone)
        if get_user_by_phone(phone, db, for_update=True):
            raise ValueError("This phone number already belongs to an account")
        user = User(phone_e164=phone, full_name=full_name, role="agent", is_active=True)
        db.add(user)
        db.flush()
        add_agent_profile(user, db)
        user_id = user.id
    logger.warning("event=agent_provisioned user_id=%s", user_id)


def _get_admin_id(db, admin_phone: Optional[str] = None) -> uuid.UUID:
    """Find the specified admin or the first active admin user."""
    if admin_phone:
        admin_user = db.scalar(
            select(User).where(User.phone_e164 == to_indian_e164(admin_phone), User.role == "admin", User.is_active.is_(True))
        )
        if not admin_user:
            raise ValueError("An active administrator with that phone number was not found.")
        return admin_user.id

    admin_user = db.scalar(
        select(User).where(User.role == "admin", User.is_active.is_(True)).order_by(User.created_at.asc())
    )
    if not admin_user:
        raise ValueError(
            "No active administrator found. Please run 'provision' first to create an admin account."
        )
    return admin_user.id


def cmd_list_pending() -> None:
    """Print all commissions awaiting admin approval."""
    with SessionLocal() as db:
        pending = list_pending_commissions(db)

    if not pending:
        print("\nNo pending commissions found. All commissions are up to date.")
        return

    print(f"\nFound {len(pending)} commission(s) pending admin approval:\n")
    print(f"{'ID':<38} {'Agent':<20} {'Patient':<20} {'Treatment':<24} {'Commission (INR)':<18} {'Tier':<14}")
    print("-" * 140)
    for c in pending:
        agent_str = f"{c['agent_name'][:12]} ({c['agent_code']})"
        patient_str = f"{c['patient_name'][:12]} ({c['patient_phone_e164'][-4:]})"
        comm_inr = f"₹{c['amount_minor_units'] / 100:,.2f}"
        tier_str = f"{c['tier_percent']}% ({c['tier_name']})"
        print(f"{c['commission_id']:<38} {agent_str:<20} {patient_str:<20} {c['treatment_name'][:22]:<24} {comm_inr:<18} {tier_str:<14}")
    print()


def cmd_approve(
    commission_id: Optional[str] = None, approve_all: bool = False, admin_phone: Optional[str] = None,
    assume_yes: bool = False,
) -> None:
    """Approve one or all pending commissions."""
    with SessionLocal() as db:
        admin_id = _get_admin_id(db, admin_phone)

        if approve_all:
            totals = pending_commission_totals(db)
            if not totals:
                print("\nNo pending commissions to approve.")
                return
            summary = "; ".join(
                f"{count} in {currency} totalling {total / 100:,.2f}" for currency, (count, total) in sorted(totals.items())
            )
            print(f"\nThis approves every pending commission, including any beyond the first 100 that 'pending' lists: {summary}.")
            if not assume_yes and input("Type 'approve' to continue: ").strip().lower() != "approve":
                print("Cancelled. Nothing was approved.")
                return
            result = approve_all_pending_commissions(admin_id, db)
            print(f"\nBatch approval completed: {result['approved_count']} commission(s) approved.")
            return

        if not commission_id:
            raise ValueError("Specify either --id <commission_id> or --all.")

        comm_uuid = uuid.UUID(commission_id.strip())
        result = approve_commission(comm_uuid, admin_id, db)
        print(f"\nSuccessfully approved commission {result['commission_id']} (Status: {result['status']}).")


def cmd_reconcile_commissions(*, apply: bool = False) -> None:
    """Preview or queue missing commission requests without printing patient data."""
    from app.services.payment_service import reconcile_referral_commissions

    try:
        with SessionLocal() as db:
            result = reconcile_referral_commissions(db, apply=apply)
    except SQLAlchemyError:
        raise ValueError("Commission reconciliation could not complete. Check the database connection and migration status.") from None

    treatment_rupees = Decimal(result["treatment_minor_units"]) / 100
    commission_rupees = Decimal(result["commission_minor_units"]) / 100
    action = "Queued for approval" if apply else "Eligible for approval"
    print(f"{action}: {result['requests']} commission request(s)")
    print(f"Verified treatment total: ₹{treatment_rupees:,.2f}")
    print(f"Commission total: ₹{commission_rupees:,.2f}")
    print(f"Payments with existing treatment reviews preserved: {result['existing_review_payments']}")
    if not apply:
        print("Preview only. Run reconcile-commissions --apply to queue the requests.")


def cmd_backfill_referral_coins(*, apply: bool = False) -> None:
    """Preview or grant missing referral bonuses, printing partner codes only."""
    from app.services.agent_reward_service import backfill_referral_bonuses

    try:
        with SessionLocal() as db:
            leads = backfill_referral_bonuses(db, apply=apply)
    except SQLAlchemyError:
        raise ValueError("The referral coin back-fill could not complete. Check the database connection and migration status.") from None

    for lead in leads:
        print(f"{lead['agent_code']}  lead added {lead['lead_added']}  +{lead['coins']} coins")
    action = "Granted" if apply else "Eligible"
    print(f"{action}: {len(leads)} lead(s), {sum(lead['coins'] for lead in leads):,} referral coins")
    if not apply:
        print("Preview only. Run backfill-referral-coins --apply to grant the coins.")


def cmd_record_payment(
    patient_phone: str,
    treatment_name: str,
    amount_rupees: Decimal,
    payment_reference: Optional[str] = None,
    branch_id: Optional[str] = None,
) -> None:
    """Record a treatment payment, automatically calculating agent commission."""
    patient_phone = to_indian_e164(patient_phone)
    if not payment_reference:
        payment_reference = f"INV-{secrets.token_hex(4).upper()}"

    with SessionLocal() as db:
        patient_user = db.scalar(select(User).where(User.phone_e164 == patient_phone))
        if not patient_user:
            raise ValueError(f"User with phone {patient_phone} not found.")

        patient = db.scalar(select(Patient).where(Patient.user_id == patient_user.id))
        if not patient:
            patient = Patient(user_id=patient_user.id)
            db.add(patient)
            db.flush()

        branch_uuid = uuid.UUID(branch_id) if branch_id else None

        result = process_treatment_payment(
            patient_id=patient.id,
            treatment_name=treatment_name.strip(),
            amount_rupees=amount_rupees,
            payment_reference=payment_reference,
            branch_id=branch_uuid,
            db=db,
        )

    print("\nPayment processed successfully:")
    print(f"  Payment ID:          {result['payment_id']}")
    print(f"  Treatment:           {result['treatment_name']}")
    print(f"  Amount Collected:    ₹{result['amount_minor_units'] / 100:,.2f} ({result['currency']})")
    print(f"  Patient Points:      +{result['points_earned']} (Balance: {result['new_points_balance']})")
    print(f"  Referral Converted:  {'Yes' if result['referral_converted'] else 'No (or already converted)'}")

    if result["agent_commission_minor_units"] is not None:
        comm_inr = result["agent_commission_minor_units"] / 100
        print(f"  Agent Commission:    ₹{comm_inr:,.2f} (Status: pending admin approval)")
        print("\nNotice: The commission is automatically calculated and placed in 'pending' status.")
        print("To approve it, run: python -m app.admin_cli approve --all")
    else:
        print("  Agent Commission:    None (Patient was not attributed to an agent referral)")
    print()


def main() -> None:
    parser = argparse.ArgumentParser(description="Kezza Administrative & Commission Management CLI")
    subparsers = parser.add_subparsers(dest="command", help="Administrative command")

    # 1. Provision (Supports email + password)
    p_prov = subparsers.add_parser("provision", help="Provision or update an administrator account")
    p_prov.add_argument("--name", default="Super Admin", help="Admin display name")
    p_prov.add_argument("--email", default=None, help="Administrator email (e.g. admin@kezza.com)")
    p_prov.add_argument("--phone", default=None, help="Admin mobile: 10 digits or +91...")
    p_prov.add_argument("--promote-existing", action="store_true", help="Promote an existing account to admin")
    p_prov.add_argument(
        "--super-admin", action="store_true",
        help="Make the administrator a super admin, who alone can credit patient and agent points",
    )
    p_reset = subparsers.add_parser("reset-password", help="Reset an administrator password and revoke existing sessions")
    p_reset.add_argument("--email", required=True, help="Administrator email")
    p_mfa = subparsers.add_parser("enroll-mfa", help="Enroll an administrator's authenticator app")
    p_mfa.add_argument("--email", required=True, help="Administrator email")
    p_mfa.add_argument("--replace", action="store_true", help="Replace an enrolled authenticator after identity verification")
    p_agent = subparsers.add_parser("provision-agent", help="Allow an agent account to sign in using its phone")
    p_agent.add_argument("--phone", required=True, help="Agent mobile: 10 digits or +91...")
    p_agent.add_argument("--name", required=True, help="Agent display name")

    # 2. List pending commissions
    subparsers.add_parser("pending", help="List all pending commissions")

    # 3. Approve commission
    p_app = subparsers.add_parser("approve", help="Approve pending commissions")
    p_app.add_argument("--id", help="UUID of the commission to approve")
    p_app.add_argument("--all", action="store_true", help="Approve all pending commissions after showing their count and total")
    p_app.add_argument("--yes", action="store_true", help="With --all, skip the confirmation prompt")
    p_app.add_argument("--admin-phone", default=None, help="Mobile number of the admin approving: 10 digits or +91...")

    p_reconcile = subparsers.add_parser("reconcile-commissions", help="Preview missing approval requests for verified referral treatments")
    p_reconcile.add_argument("--apply", action="store_true", help="Save the requests in the pending approval queue")

    p_backfill = subparsers.add_parser("backfill-referral-coins", help="Preview referral coins missing from leads added before the bonus started")
    p_backfill.add_argument("--apply", action="store_true", help="Grant the missing referral coins")

    # 4. Record payment (triggers automatic commission calculation)
    p_pay = subparsers.add_parser("record-payment", help="Record patient payment & auto-calculate commission")
    p_pay.add_argument("--patient-phone", required=True, help="Patient mobile: 10 digits or +91...")
    p_pay.add_argument("--treatment", required=True, help="Treatment name (e.g. 'Dental Cleaning')")
    p_pay.add_argument("--amount", required=True, type=Decimal, help="Payment amount in Rupees (e.g. 50000)")
    p_pay.add_argument("--reference", default=None, help="Unique invoice/payment reference")

    # Legacy fallback: support python -m app.admin_cli --phone ... --name ...
    parser.add_argument("--phone", help="Legacy admin provision phone")
    parser.add_argument("--name", help="Legacy admin provision name")
    parser.add_argument("--email", default=None, help="Legacy admin email")
    parser.add_argument("--promote-existing", action="store_true", help="Legacy promote existing")

    args = parser.parse_args()

    try:
        if args.command == "provision":
            password = _prompt_admin_password(args.email)
            print(provision_admin(
                name=args.name,
                email=args.email,
                password=password,
                phone_e164=args.phone,
                promote_existing=args.promote_existing,
                super_admin=args.super_admin,
            ))
        elif args.command == "reset-password":
            reset_admin_password(args.email, _prompt_admin_password(args.email))
            print("Administrator password reset and existing sessions revoked.")
        elif args.command == "enroll-mfa":
            cmd_enroll_admin_mfa(args.email, replace=args.replace)
        elif args.command == "provision-agent":
            provision_agent(args.name, args.phone)
            print("Agent provisioned. They can sign in with a verification code.")
        elif args.command == "pending":
            cmd_list_pending()
        elif args.command == "approve":
            cmd_approve(args.id, args.all, args.admin_phone, args.yes)
        elif args.command == "reconcile-commissions":
            cmd_reconcile_commissions(apply=args.apply)
        elif args.command == "backfill-referral-coins":
            cmd_backfill_referral_coins(apply=args.apply)
        elif args.command == "record-payment":
            cmd_record_payment(args.patient_phone, args.treatment, args.amount, args.reference)
        elif args.phone or args.email:
            password = _prompt_admin_password(args.email)
            print(provision_admin(
                name=args.name or "Admin",
                email=args.email,
                password=password,
                phone_e164=args.phone,
                promote_existing=args.promote_existing,
            ))
        else:
            parser.print_help()
            sys.exit(1)
    except Exception as exc:
        print(f"\nError: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
