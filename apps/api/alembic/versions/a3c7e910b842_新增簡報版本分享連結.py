"""新增簡報版本分享連結"""

import sqlalchemy as sa
from alembic import op

revision = "a3c7e910b842"
down_revision = "5b626f3e2882"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "presentation_shares",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "revision_id",
            sa.String(36),
            sa.ForeignKey("presentation_revisions.id"),
            nullable=False,
        ),
        sa.Column("title", sa.String(), nullable=False),
        sa.Column("allow_copy", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_presentation_shares_revision_id", "presentation_shares", ["revision_id"]
    )


def downgrade():
    op.drop_index(
        "ix_presentation_shares_revision_id", table_name="presentation_shares"
    )
    op.drop_table("presentation_shares")
