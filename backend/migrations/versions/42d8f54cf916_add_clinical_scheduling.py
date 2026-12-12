"""Add branch-scoped doctor schedules, appointments, and clinical staff."""

import sqlalchemy as sa
from alembic import op

revision = "42d8f54cf916"
down_revision = "a5f73d1984bc"
branch_labels = None
depends_on = None

_AUDIT_OLD = (
    "(actor_kind IN ('admin', 'agent') AND actor_user_id IS NOT NULL) OR "
    "(actor_kind IN ('payment_integration', 'operator') AND actor_user_id IS NULL)"
)
_AUDIT_NEW = _AUDIT_OLD.replace("'admin', 'agent'", "'admin', 'agent', 'patient', 'clinic_staff'")
_BOOKED = sa.text("status IN ('requested', 'confirmed', 'rescheduled')")


def upgrade() -> None:
    op.create_table(
        "doctors",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("branch_id", sa.Uuid(), sa.ForeignKey("branches.id"), nullable=False),
        sa.Column("name", sa.String(150), nullable=False),
        sa.Column("specialization", sa.String(120), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.UniqueConstraint("id", "branch_id", name="uq_doctor_branch_identity"),
    )
    op.create_index("ix_doctors_branch_id", "doctors", ["branch_id"])
    op.create_table(
        "consultation_slots",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("doctor_id", sa.Uuid(), sa.ForeignKey("doctors.id"), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.CheckConstraint("ends_at > starts_at", name="ck_consultation_slot_time"),
    )
    op.create_index("uq_consultation_slot_doctor_start", "consultation_slots", ["doctor_id", "starts_at"],
                    unique=True, postgresql_where=sa.text("is_active"))
    op.create_table(
        "appointments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("patient_id", sa.Uuid(), sa.ForeignKey("patients.id"), nullable=False),
        sa.Column("slot_id", sa.Uuid(), sa.ForeignKey("consultation_slots.id"), nullable=False),
        sa.Column("status", sa.String(15), nullable=False, server_default=sa.text("'requested'")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint(
            "status IN ('requested', 'confirmed', 'rescheduled', 'completed', 'cancelled')",
            name="ck_appointment_status",
        ),
    )
    op.create_index("ix_appointments_patient_id", "appointments", ["patient_id"])
    op.create_index("ix_appointments_slot_id", "appointments", ["slot_id"])
    op.create_index("uq_appointments_booked_slot", "appointments", ["slot_id"], unique=True, postgresql_where=_BOOKED)
    op.create_table(
        "clinic_staff",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("branch_id", sa.Uuid(), sa.ForeignKey("branches.id"), primary_key=True),
        sa.Column("role", sa.String(16), nullable=False),
        sa.Column("doctor_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(("doctor_id", "branch_id"), ("doctors.id", "doctors.branch_id")),
        sa.CheckConstraint(
            "(role = 'doctor' AND doctor_id IS NOT NULL) OR "
            "(role IN ('branch_admin', 'receptionist') AND doctor_id IS NULL)",
            name="ck_clinic_staff_role",
        ),
        sa.UniqueConstraint("doctor_id", name="uq_clinic_staff_doctor"),
    )
    op.drop_constraint("ck_domain_audit_actor", "domain_audit_events", type_="check")
    op.create_check_constraint("ck_domain_audit_actor", "domain_audit_events", _AUDIT_NEW)


def downgrade() -> None:
    # Keep historical clinical audit records when rolling the feature back.
    op.drop_constraint("ck_domain_audit_actor", "domain_audit_events", type_="check")
    op.create_check_constraint("ck_domain_audit_actor", "domain_audit_events", _AUDIT_OLD, postgresql_not_valid=True)
    op.drop_table("clinic_staff")
    op.drop_table("appointments")
    op.drop_table("consultation_slots")
    op.drop_table("doctors")
