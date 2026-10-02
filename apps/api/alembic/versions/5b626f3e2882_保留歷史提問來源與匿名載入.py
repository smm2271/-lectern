"""保留歷史提問來源與匿名載入"""

from alembic import op
import sqlalchemy as sa

revision = "5b626f3e2882"
down_revision = "0977aeb0a895"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("qa_questions") as batch:
        batch.add_column(sa.Column("source_ref", sa.JSON(), nullable=True))
        batch.alter_column("participant_id", existing_type=sa.String(36), nullable=True)


def downgrade():
    # Imported questions have no participant; remove only those rows before restoring the old constraint.
    op.execute(
        "DELETE FROM qa_votes WHERE question_id IN (SELECT id FROM qa_questions WHERE participant_id IS NULL)"
    )
    op.execute("DELETE FROM qa_questions WHERE participant_id IS NULL")
    with op.batch_alter_table("qa_questions") as batch:
        batch.alter_column(
            "participant_id", existing_type=sa.String(36), nullable=False
        )
        batch.drop_column("source_ref")
