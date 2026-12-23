"""Physical cargo compartments and confirmed compatibility rules."""
from alembic import op
import sqlalchemy as sa
revision='0004'
down_revision='0003'
branch_labels=None
depends_on=None
def upgrade():
    from app.models import CargoCompartment,CargoRule,uid
    for model in (CargoCompartment,CargoRule):model.__table__.create(op.get_bind())
    if op.get_bind().dialect.name=='sqlite':op.execute('ALTER TABLE allocations ADD COLUMN compartment_id VARCHAR REFERENCES cargo_compartments(id)')
    else:op.add_column('allocations',sa.Column('compartment_id',sa.String(),sa.ForeignKey('cargo_compartments.id'),nullable=True))
    for row in op.get_bind().execute(sa.text("SELECT id,kg,m3,features,min_temp,max_temp FROM vehicles WHERE kind='cargo'")).mappings():
        ident=uid()
        op.get_bind().execute(sa.text('INSERT INTO cargo_compartments (id,vehicle_id,name,kg,m3,features,min_temp,max_temp) VALUES (:cid,:id,:name,:kg,:m3,:features,:min_temp,:max_temp)'),{**row,'cid':ident,'name':'Khoang chính'})
        op.get_bind().execute(sa.text('UPDATE allocations SET compartment_id=:cid WHERE trip_id IN (SELECT id FROM trips WHERE vehicle_id=:vid)'),{'cid':ident,'vid':row['id']})
def downgrade():raise RuntimeError('Restore a verified backup to retain compartment history.')
