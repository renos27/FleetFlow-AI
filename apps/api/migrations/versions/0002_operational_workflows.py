"""Four-role workflows, durable reservations and versioned route approvals.

Revision ID: 0002
Revises: 0001
"""
from alembic import op
import sqlalchemy as sa

revision = '0002'
down_revision = '0001'
branch_labels = None
depends_on = None

def reference(table, column, target):
    if op.get_bind().dialect.name == 'sqlite':
        op.execute(f'ALTER TABLE {table} ADD COLUMN {column} VARCHAR REFERENCES {target}(id)')
    else:
        op.add_column(table, sa.Column(column, sa.String(), sa.ForeignKey(f'{target}.id'), nullable=True))

def upgrade():
    reference('users', 'driver_id', 'drivers')
    op.create_index('uq_user_driver', 'users', ['driver_id'], unique=True)
    op.add_column('vehicles', sa.Column('features', sa.JSON(), nullable=False, server_default='[]'))
    op.add_column('vehicles', sa.Column('min_temp', sa.Float(), nullable=True))
    op.add_column('vehicles', sa.Column('max_temp', sa.Float(), nullable=True))
    op.add_column('trips', sa.Column('route_revision', sa.Integer(), nullable=False, server_default='1'))
    reference('transport_requests', 'owner_id', 'users')
    op.create_index('ix_transport_requests_owner_id', 'transport_requests', ['owner_id'])
    op.add_column('transport_requests', sa.Column('goods', sa.JSON(), nullable=False, server_default='[]'))
    op.add_column('transport_requests', sa.Column('min_temp', sa.Float(), nullable=True))
    op.add_column('transport_requests', sa.Column('max_temp', sa.Float(), nullable=True))
    op.add_column('transport_requests', sa.Column('decision_note', sa.String(), nullable=False, server_default=''))
    reference('allocations', 'request_id', 'transport_requests')
    reference('allocations', 'approved_by', 'users')
    op.add_column('allocations', sa.Column('created_at', sa.String(), nullable=False, server_default='2026-10-20T00:00:00+07:00'))
    op.create_index('uq_allocation_request', 'allocations', ['request_id'], unique=True)
    op.add_column('audit_logs', sa.Column('details', sa.JSON(), nullable=False, server_default='{}'))
    from app.models import RouteProposal, RouteVersion, PickupChange, TripProgress
    for model in (RouteProposal, RouteVersion, PickupChange, TripProgress):
        model.__table__.create(op.get_bind())

def downgrade():
    # Removing workflow history is deliberately not automatic.
    raise RuntimeError('Restore a verified database backup to return to schema 0001; workflow history must not be discarded.')
