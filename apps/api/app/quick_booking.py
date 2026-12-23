"""Short customer bookings; routes and reservation anchors are server decisions."""
import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import Field, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from .database import get_db
from .models import Allocation, Invoice, Location, Setting, TransportRequest, Trip, User, uid
from .schemas import Input, validate_temperature
from .security import current_user

router = APIRouter(prefix='/api/bookings')


async def prepare_quick_routes(db, req):
    """Warm real route geometries before taking a stable AI/approval snapshot."""
    if not(req.pickup_address and req.pickup_address.get('booking_mode')=='quick' and req.status=='pending'):
        return
    from . import views
    from .maps import road_for
    paths={}
    for t in db.scalars(views.trip_query().where(Trip.status.in_(['planned','in_progress']))):
        if t.vehicle.kind!=req.kind or any(s.location.latitude is None for s in t.stops):continue
        points=[[s.location.longitude,s.location.latitude] for s in t.stops]
        if points:paths[tuple(map(tuple,points))]=points
    db.rollback()
    # Sequential requests honor the existing shared routing cache and avoid bursts.
    for points in paths.values():
        try:await road_for(points)
        except (ValueError,HTTPException):pass
    db.expire_all()


class BookingPoint(Input):
    label: str = Field(min_length=3, max_length=200)
    latitude: float = Field(ge=6, le=24)
    longitude: float = Field(ge=101, le=118)
    source: str = Field(pattern=r'^(pin|search|gps)$')


class QuickBooking(Input):
    kind: str = Field(pattern=r'^(passenger|cargo)$')
    route_dropoff: bool = False
    pickup: BookingPoint
    dropoff: BookingPoint
    seats: int = Field(default=1, ge=1, le=100, strict=True)
    kg: float = Field(default=0, ge=0, le=100000)
    length_cm: float = Field(default=0, ge=0, le=2000)
    width_cm: float = Field(default=0, ge=0, le=2000)
    height_cm: float = Field(default=0, ge=0, le=2000)
    packages: int = Field(default=1, ge=1, le=1000, strict=True)
    goods: list[str] = Field(default_factory=list, max_length=4)
    min_temp: float | None = Field(default=None, ge=-40, le=40)
    max_temp: float | None = Field(default=None, ge=-40, le=40)
    pickup_at: datetime | None = None
    note: str = Field(default='', max_length=500)

    @model_validator(mode='after')
    def valid(self):
        from .spatial_matching import distance
        if distance([self.pickup.longitude, self.pickup.latitude], [self.dropoff.longitude, self.dropoff.latitude]) < 20:
            raise ValueError('Điểm đón và điểm đến cần khác nhau ít nhất 20 m.')
        if any(g not in ('fruit', 'fragile', 'frozen', 'ventilated') for g in self.goods):
            raise ValueError('Loại hàng không được hỗ trợ.')
        if self.kind == 'cargo':
            if min(self.kg, self.length_cm, self.width_cm, self.height_cm) <= 0:
                raise ValueError('Nhập cân nặng và đủ dài, rộng, cao của một kiện.')
            if self.length_cm * self.width_cm * self.height_cm * self.packages / 1_000_000 > 200:
                raise ValueError('Tổng thể tích vượt 200 m³; hãy liên hệ điều phối.')
            validate_temperature(self.min_temp, self.max_temp, 'frozen' in self.goods)
        elif self.goods or self.kg or self.min_temp is not None or self.max_temp is not None:
            raise ValueError('Thông tin hàng hóa chỉ dành cho đặt gửi hàng.')
        if self.pickup_at and (self.pickup_at.utcoffset() is None or self.pickup_at < datetime.now(timezone.utc) - timedelta(minutes=2)):
            raise ValueError('Giờ đặt trước cần có múi giờ và không ở quá khứ.')
        return self


def save_booking(data, tasks, db, user, existing=None):
    from . import views, workflows as wf
    from .ai_matching import background_recommend, enabled
    if user.role != 'customer':
        raise HTTPException(403, 'Đặt nhanh dành cho tài khoản khách hàng.')
    wf.write_lock(db)
    if existing:
        existing=wf.get_or_404(db,TransportRequest,existing)
        if existing.owner_id!=user.id:raise HTTPException(403,'Không có quyền sửa đơn này.')
        wf.require_version(existing,data.request_version)
        if existing.status!='pending':raise HTTPException(409,'Đơn đã được xử lý; liên hệ điều phối để thay đổi.')
    points = []
    for p in (data.pickup, data.dropoff):
        loc = Location(code='B' + uid().replace('-', '')[:10].upper(), name=p.label[:80], address=p.label,
                       latitude=p.latitude, longitude=p.longitude, coordinate_source='customer', verified=False)
        db.add(loc); db.flush(); points.append(loc)
    start = data.pickup_at or datetime.now(timezone.utc)
    # An ASAP request stays pending if no suitable vehicle exists in this window.
    latest = start + timedelta(hours=2)
    def address(p):
        return {'street':p.label, 'latitude':p.latitude, 'longitude':p.longitude,
                'source':p.source, 'booking_mode':'quick'}
    r = TransportRequest(code='YC-' + uid()[:8].upper(), kind=data.kind, contact_name=user.name,
        owner_id=user.id, pickup_id=points[0].id, dropoff_id=points[1].id,
        pickup_address=address(data.pickup), dropoff_address={**address(data.dropoff),'route_dropoff':data.route_dropoff and data.kind=='passenger'},
        pickup_earliest=start.isoformat(), pickup_latest=latest.isoformat(),
        delivery_latest=(latest + timedelta(days=2)).isoformat(),
        seats=data.seats if data.kind=='passenger' else 0, kg=data.kg if data.kind=='cargo' else 0,
        m3=round(data.length_cm*data.width_cm*data.height_cm*data.packages/1_000_000, 6) if data.kind=='cargo' else 0,
        goods=data.goods, min_temp=data.min_temp, max_temp=data.max_temp, note=data.note)
    if existing:
        for field in ('kind','contact_name','pickup_id','dropoff_id','pickup_address','dropoff_address','pickup_earliest','pickup_latest','delivery_latest','seats','kg','m3','goods','min_temp','max_temp','note'):
            setattr(existing,field,getattr(r,field))
        wf.bump(db,existing,existing.version);r=existing
    else:db.add(r)
    db.flush()
    meta=json.dumps({'mode':'quick','scheduled':bool(data.pickup_at),'dimensions_cm':[data.length_cm,data.width_cm,data.height_cm],'packages':data.packages})
    setting=db.get(Setting,'booking:'+r.id)
    if setting:setting.value=meta
    else:db.add(Setting(key='booking:'+r.id,value=meta))
    wf.audit(db,user,'request.edit' if existing else 'request.create',r.id,{'mode':'quick'}); db.commit()
    if enabled() and get_db not in __import__('app.main',fromlist=['app']).app.dependency_overrides:
        tasks.add_task(background_recommend,r.id,user.id)
    return views.request_view(db,r)


@router.post('', status_code=201)
def book(data:QuickBooking,tasks:BackgroundTasks,db:Session=Depends(get_db),user:User=Depends(current_user)):
    return save_booking(data,tasks,db,user)

class QuickBookingUpdate(QuickBooking):
    request_version:int=Field(ge=1)

@router.put('/{ident}')
def edit_booking(ident:str,data:QuickBookingUpdate,tasks:BackgroundTasks,db:Session=Depends(get_db),user:User=Depends(current_user)):
    return save_booking(data,tasks,db,user,ident)


@router.get('/{ident}/pickup-info')
def pickup_info(ident: str, db: Session = Depends(get_db), user: User = Depends(current_user)):
    from . import workflows as wf
    from .payments import invoice_view
    from .spatial_matching import gps_capture,effective_pickup
    r=wf.get_or_404(db,TransportRequest,ident)
    if user.role!='customer' or r.owner_id!=user.id:
        raise HTTPException(403,'Chỉ chủ đơn được xem thông tin đón của mình.')
    a=db.scalar(select(Allocation).where(Allocation.request_id==r.id,Allocation.status!='cancelled'))
    invoice=db.scalar(select(Invoice).where(Invoice.request_id==r.id))
    if not a or not invoice or invoice_view(db,invoice)['status']!='paid' or invoice.paid_amount<invoice.amount or invoice.fare_snapshot.get('trip_id')!=a.trip_id:
        return {'unlocked':False,'message':'Thông tin tài xế và giờ đón được mở sau khi thanh toán thành công.'}
    if r.status in ('pickup_pending','needs_contact'):
        return {'unlocked':False,'message':'Điều phối đang xác nhận lại điểm đón. Thông tin mới sẽ hiện khi phương án được thống nhất.'}
    t=db.get(Trip,a.trip_id);stop=next(s for s in t.stops if s.seq==a.pickup_seq)
    gps=gps_capture(db,t)
    pickup=effective_pickup(db,r)
    if pickup:pickup={**pickup,'street':pickup.get('street') or r.pickup.name}
    booking=db.get(Setting,'booking:'+r.id)
    booked=json.loads(booking.value) if booking else {}
    return {'unlocked':True,'driver':{'name':t.driver.name,'phone':t.driver.phone},'plate':t.vehicle.plate,
        'pickup':pickup,'pickup_time':booked.get('pickup_time') if booked.get('route_revision')==t.route_revision else stop.arrival,'time_basis':'Giờ dự kiến theo lịch/đường đi, có thể thay đổi theo hành trình.',
        'vehicle_position':{'latitude':gps['coordinate'][1],'longitude':gps['coordinate'][0],'observed_at':gps['observed_at'],
                            'simulated':gps.get('simulated',False)} if gps and gps.get('usable') else None,
        'gps_message':None if gps and gps.get('usable') else 'Tài xế chưa chia sẻ GPS mới; chưa có vị trí xe thực tế.'}


def service_anchors(trip, req):
    """Reserve every segment covering both pins; never book on AI text alone."""
    by_id={s.location_id:s for s in trip.stops}
    if not(req.pickup_address and req.pickup_address.get('booking_mode')=='quick' and req.status=='pending'):
        return by_id.get(req.pickup_id),by_id.get(req.dropoff_id),None
    from .spatial_matching import project
    if len(trip.stops)<2 or any(s.location.latitude is None or s.location.longitude is None for s in trip.stops):
        return None,None,None
    line=[[s.location.longitude,s.location.latitude] for s in trip.stops]
    # Prefer a previously fetched road geometry; exact feasibility is always
    # rechecked asynchronously with OSRM/GPS before dispatcher approval.
    from .maps import CACHE
    key=';'.join(f'{p[0]},{p[1]}' for p in line)
    cached=CACHE.get(key)
    if cached and cached[1].get('geometry'):
        line=cached[1]['geometry']['coordinates']
    anchors=[project([s.location.longitude,s.location.latitude],line)[0][1] for s in trip.stops]
    positions=[]
    for address in (req.pickup_address,req.dropoff_address):
        hit,ambiguous=project([address['longitude'],address['latitude']],line)
        if ambiguous:return None,None,None
        positions.append(hit[1])
    if positions[0]>=positions[1]:return None,None,None
    left=max([i for i,p in enumerate(anchors[:-1]) if p<=positions[0]+1] or [0])
    right=min([i for i,p in enumerate(anchors) if i>left and p>=positions[1]-1] or [len(anchors)-1])
    def time_at(progress):
        i=max([i for i,p in enumerate(anchors[:-1]) if p<=progress] or [0])
        a,b=trip.stops[i],trip.stops[i+1]
        fraction=max(0,min(1,(progress-anchors[i])/max(1,anchors[i+1]-anchors[i])))
        start=datetime.fromisoformat(a.departure or a.arrival);end=datetime.fromisoformat(b.arrival)
        return (start+(end-start)*fraction).isoformat()
    return trip.stops[left],trip.stops[right],{'pickup_at':time_at(positions[0]),'dropoff_at':time_at(positions[1])}
