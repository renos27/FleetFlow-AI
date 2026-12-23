"""Verified service points, contact and separate scheduled/actual stop times."""
from alembic import op
import sqlalchemy as sa
revision='0007'
down_revision='0006'
branch_labels=None
depends_on=None

def upgrade():
    def add(table,column):
        # Earlier baseline revisions create a few tables from current model metadata.
        if column.name not in {c['name'] for c in sa.inspect(op.get_bind()).get_columns(table)}:op.add_column(table,column)
    add('users',sa.Column('contact',sa.String(),nullable=False,server_default=''))
    add('locations',sa.Column('service_conditions',sa.String(),nullable=False,server_default=''))
    add('locations',sa.Column('verified',sa.Boolean(),nullable=False,server_default=sa.false()))
    for field in ('passenger_allowed','cargo_allowed'):
        add('locations',sa.Column(field,sa.Boolean(),nullable=False,server_default=sa.true()))
    add('trip_stops',sa.Column('departure',sa.String(),nullable=True))
    add('trip_progress',sa.Column('observed_at',sa.String(),nullable=True))

def downgrade():raise RuntimeError('Restore a verified backup instead of deleting operational history.')
