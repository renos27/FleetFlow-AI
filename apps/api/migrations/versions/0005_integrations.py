"""Geographic stops, tariffs, invoices and bank receipt ledger."""
from alembic import op
import sqlalchemy as sa
revision='0005'
down_revision='0004'
branch_labels=None
depends_on=None

def upgrade():
    for name,kind,default in [('latitude',sa.Float(),None),('longitude',sa.Float(),None),('address',sa.String(),''),('coordinate_source',sa.String(),'')]:
        op.add_column('locations',sa.Column(name,kind,nullable=default is None,server_default=default))
    from app.models import Tariff,Invoice,PaymentReceipt
    for model in (Tariff,Invoice,PaymentReceipt):model.__table__.create(op.get_bind())
    # Only original named demonstration locations. Never infer real customer addresses.
    coordinates={'l1':(10.7769,106.7009),'l2':(10.9574,106.8426),'l3':(10.9289,108.1021),'l4':(12.2451,109.1943),'l-dgi':(10.9270,107.1458)}
    for ident,(lat,lng) in coordinates.items():
        op.execute(sa.text("UPDATE locations SET latitude=:lat,longitude=:lng,coordinate_source='city_center_demo' WHERE id=:id AND latitude IS NULL").bindparams(lat=lat,lng=lng,id=ident))

def downgrade():raise RuntimeError('Restore a verified backup; payment history must not be discarded.')
