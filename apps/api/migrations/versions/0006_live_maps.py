"""Precise request addresses and revocable device GPS sessions."""
from alembic import op
import sqlalchemy as sa
revision='0006'
down_revision='0005'
branch_labels=None
depends_on=None

def upgrade():
    for column in ('pickup_address','dropoff_address'):
        op.add_column('transport_requests',sa.Column(column,sa.JSON(),nullable=True))
    from app.models import TrackingSession,VehiclePosition
    for model in (TrackingSession,VehiclePosition):model.__table__.create(op.get_bind())

def downgrade():
    raise RuntimeError('Restore a verified backup instead of deleting GPS/address data.')
