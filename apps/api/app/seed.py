import os
from sqlalchemy import select
from .database import SessionLocal
from .models import Allocation, Driver, Location, Trip, TripStop, TransportRequest, User, Vehicle
from .security import password_hash

DEMO_DATE = '2026-10-20'
def at(time): return f'{DEMO_DATE}T{time}:00+07:00'

def seed(db):
    if db.scalar(select(User.id).limit(1)):
        ensure_workflow_accounts(db)
        return False
    db.add_all([User(id='u-dispatcher', username='dieuphoi', name='Điều phối viên', role='dispatcher', password_hash=password_hash(os.environ['FLEETFLOW_DEMO_PASSWORD'])),
                User(id='u-manager', username='giamdoc', name='Giám đốc vận hành', role='manager', password_hash=password_hash(os.environ['FLEETFLOW_DEMO_PASSWORD']))])
    for i, (code, name) in enumerate([('HCM', 'TP. Hồ Chí Minh'), ('DNA', 'Đồng Nai'), ('BTH', 'Bình Thuận'), ('NTR', 'Nha Trang')], 1):
        db.add(Location(id=f'l{i}', code=code, name=name))
    for i, name in enumerate(['Nguyễn Văn An', 'Trần Minh Hải', 'Lê Quốc Bảo', 'Phạm Hoàng Nam'], 1):
        db.add(Driver(id=f'd{i}', name=name, phone=f'000000000{i}'))
    db.flush()
    specs = [('K01', '51B-482.16', 'Thaco Garden 16', 'passenger', 16, 0, 0),
             ('K02', '51B-629.38', 'Ford Transit 16', 'passenger', 16, 0, 0),
             ('T01', '51C-783.24', 'Isuzu QKR 2 tấn', 'cargo', 0, 2000, 12),
             ('T02', '51C-945.67', 'Hyundai Mighty 3.5 tấn', 'cargo', 0, 3500, 18)]
    for i, (code, plate, name, kind, seats, kg, m3) in enumerate(specs, 1):
        db.add(Vehicle(id=f'v{i}', plate=plate, name=name, kind=kind, seats=seats, kg=kg, m3=m3))
        db.flush()
        trip = Trip(id=f't{i}', code=f'FF-{code}', vehicle_id=f'v{i}', driver_id=f'd{i}',
                    status='in_progress' if i in (1, 3) else 'planned', current_seq=1 if i in (1, 3) else 0,
                    seats=seats, kg=kg, m3=m3,
                    updated_at='2026-10-18T09:00:00+07:00')
        trip.stops = [TripStop(location_id=f'l{seq}', seq=seq, arrival=at(time)) for seq, time in enumerate(['08:00','10:15','12:00','14:30'], 1)]
        if code == 'K01':
            trip.allocations = [Allocation(pickup_seq=2, dropoff_seq=4, seats=8), Allocation(pickup_seq=3, dropoff_seq=4, seats=6)]
        elif code == 'K02': trip.allocations = [Allocation(pickup_seq=2, dropoff_seq=4, seats=10)]
        elif code == 'T01': trip.allocations = [Allocation(pickup_seq=2, dropoff_seq=4, kg=1500, m3=11)]
        else: trip.allocations = [Allocation(pickup_seq=2, dropoff_seq=4, kg=1000, m3=10)]
        db.add(trip)
    db.add_all([
        TransportRequest(id='r1', code='YC-001', kind='passenger', contact_name='Nhóm khách Minh Anh (mẫu)', pickup_id='l2', dropoff_id='l4', pickup_earliest=at('10:00'), pickup_latest=at('10:45'), delivery_latest=at('16:00'), seats=5, note='5 khách Đồng Nai → Nha Trang; minh họa sức chứa theo từng chặng.'),
        TransportRequest(id='r2', code='YC-002', kind='cargo', contact_name='Kho hàng An Phú (mẫu)', pickup_id='l2', dropoff_id='l4', pickup_earliest=at('10:00'), pickup_latest=at('10:45'), delivery_latest=at('16:00'), kg=200, m3=2, note='Hàng mẫu 200 kg / 2 m³; kiểm tra đồng thời khối lượng và thể tích.'),
        TransportRequest(id='r3', code='YC-003', kind='passenger', contact_name='Khách Hoàng Hà (mẫu)', pickup_id='l3', dropoff_id='l4', pickup_earliest=at('11:45'), pickup_latest=at('12:30'), delivery_latest=at('16:00'), seats=2)
    ])
    db.flush()
    for place in db.scalars(select(Location)):
        place.verified=True
        place.coordinate_source='simulation'
    db.commit()
    ensure_workflow_accounts(db)
    return True

def ensure_workflow_accounts(db):
    """Add missing local sample accounts without replacing existing users or orders."""
    if not db.scalar(select(User.id).where(User.username=='quantri')):
        db.add(User(username='quantri',name='Quản trị kỹ thuật',role='admin',password_hash=password_hash(os.environ['FLEETFLOW_DEMO_PASSWORD'])))
    customer=db.scalar(select(User).where(User.username=='khachhang'))
    if not customer:
        customer=User(id='u-customer',username='khachhang',name='Minh Anh',role='customer',password_hash=password_hash(os.environ['FLEETFLOW_DEMO_PASSWORD']))
        db.add(customer);db.flush()
    if db.get(Driver,'d4') and not db.scalar(select(User).where(User.driver_id=='d4')) and not db.scalar(select(User).where(User.username=='taixe')):
        db.add(User(id='u-driver',username='taixe',name='Phạm Hoàng Nam',role='driver',driver_id='d4',password_hash=password_hash(os.environ['FLEETFLOW_DEMO_PASSWORD'])))
    if not db.scalar(select(Location).where(Location.code=='DGI')):
        db.add(Location(id='l-dgi',code='DGI',name='Dầu Giây'))
    original=db.get(TransportRequest,'r1')
    if original and original.owner_id is None and original.contact_name=='Nhóm khách Minh Anh (mẫu)': original.owner_id=customer.id
    db.commit()

if __name__ == '__main__':
    from .database import Base,engine
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        print('Seed demo created.' if seed(db) else 'Seed already present; existing data preserved.')
