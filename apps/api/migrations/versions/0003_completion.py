"""Operational editing, notifications and retained assignment history."""
from alembic import op
import sqlalchemy as sa
revision='0003'
down_revision='0002'
branch_labels=None
depends_on=None

def upgrade():
    op.add_column('users',sa.Column('active',sa.Boolean(),nullable=False,server_default=sa.true()))
    if 'approval_plan' not in {c['name'] for c in sa.inspect(op.get_bind()).get_columns('route_proposals')}:
        op.add_column('route_proposals',sa.Column('approval_plan',sa.JSON(),nullable=False,server_default='{}'))
    from app.models import Notification, AssignmentHistory, Setting
    for model in (Notification,AssignmentHistory,Setting):model.__table__.create(op.get_bind())

def downgrade():
    raise RuntimeError('Restore a verified backup; do not discard operational history.')
