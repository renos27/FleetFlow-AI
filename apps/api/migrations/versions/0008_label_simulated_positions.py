"""Keep simulated positions distinguishable from genuine phone GPS."""
from alembic import op
import sqlalchemy as sa
revision='0008'
down_revision='0007'
branch_labels=None
depends_on=None
def upgrade():
    if 'source' not in {c['name'] for c in sa.inspect(op.get_bind()).get_columns('vehicle_positions')}:
        op.add_column('vehicle_positions',sa.Column('source',sa.String(),nullable=False,server_default='phone_gps'))
def downgrade():raise RuntimeError('Restore a verified backup; never erase position provenance.')
