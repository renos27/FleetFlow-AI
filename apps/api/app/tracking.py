"""Opt-in phone GPS. Scoped read access; expiring, revocable upload-only capabilities."""
import hashlib,secrets
import io,json
from pathlib import Path
import qrcode,qrcode.image.svg
from datetime import datetime,timedelta,timezone
from fastapi import APIRouter,Depends,HTTPException,Header
from pydantic import Field,model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session
from .database import get_db
from .models import TrackingSession,VehiclePosition,Trip,User,Vehicle,now
from .schemas import Input
from .security import current_user
from . import views,workflows as wf

router=APIRouter(prefix='/api')

def tracking_trip(db,user,ident):
    trip=db.get(Trip,ident)
    if not trip:raise HTTPException(404,'Không có chuyến này.')
    if user.role!='dispatcher' and not(user.role=='driver' and user.driver_id==trip.driver_id):
        raise HTTPException(403,'Chỉ điều phối hoặc tài xế của chuyến được quản lý chia sẻ GPS.')
    if trip.status!='in_progress':raise HTTPException(409,'Chỉ chia sẻ GPS khi chuyến đang vận chuyển.')
    return trip

@router.post('/trips/{ident}/tracking-session',status_code=201)
def create_session(ident:str,db:Session=Depends(get_db),user=Depends(current_user)):
    wf.write_lock(db);trip=tracking_trip(db,user,ident)
    for session in db.scalars(select(TrackingSession).where(TrackingSession.trip_id==ident,TrackingSession.revoked==False)):
        session.revoked=True
    raw=secrets.token_urlsafe(48)
    expiry=(datetime.now(timezone.utc)+timedelta(hours=8)).isoformat()
    db.add(TrackingSession(token_hash=hashlib.sha256(raw.encode()).hexdigest(),trip_id=ident,created_by=user.id,expires_at=expiry))
    wf.audit(db,user,'tracking.invite',ident,{'expires_at':expiry});db.commit()
    config=Path(__file__).resolve().parents[3]/'.runtime/sepay-fixed-config.json'
    base=json.loads(config.read_text(encoding='utf-8-sig'))['baseUrl'] if config.exists() else ''
    link=base+'/driver-location#'+raw
    image=qrcode.make(link,image_factory=qrcode.image.svg.SvgPathImage,box_size=5,border=4)
    out=io.BytesIO();image.save(out)
    return {'token':raw,'expires_at':expiry,'share_url':link,'qr_svg':out.getvalue().decode(),'public_ready':base.startswith('https://'),'plate':trip.vehicle.plate,'trip_code':trip.code}

@router.delete('/trips/{ident}/tracking-session')
def revoke(ident:str,db:Session=Depends(get_db),user=Depends(current_user)):
    wf.write_lock(db)
    trip=db.get(Trip,ident)
    if not trip:raise HTTPException(404,'Không có chuyến này.')
    if user.role!='dispatcher' and not(user.role=='driver' and user.driver_id==trip.driver_id):raise HTTPException(403,'Không có quyền dừng chia sẻ GPS.')
    for s in db.scalars(select(TrackingSession).where(TrackingSession.trip_id==ident)):s.revoked=True
    wf.audit(db,user,'tracking.revoke',ident);db.commit();return {'ok':True}

def device(db,authorization,*,closing=False):
    raw=(authorization or '').removeprefix('Bearer ')
    if not (authorization or '').startswith('Bearer ') or not 32<=len(raw)<=200:raise HTTPException(401,'Liên kết GPS không hợp lệ.')
    session=db.get(TrackingSession,hashlib.sha256(raw.encode()).hexdigest())
    if not session or session.revoked or datetime.fromisoformat(session.expires_at)<=datetime.now(timezone.utc):raise HTTPException(401,'Liên kết GPS đã hết hạn hoặc bị thu hồi.')
    issuer=db.get(User,session.created_by);trip=db.get(Trip,session.trip_id)
    if not issuer or not issuer.active or not trip or (not closing and trip.status!='in_progress'):raise HTTPException(409,'Chuyến không còn đang vận chuyển hoặc tài khoản đã khóa.')
    return session,trip

@router.get('/tracking/session')
def session_info(authorization:str|None=Header(None),db:Session=Depends(get_db)):
    s,t=device(db,authorization)
    return {'trip_code':t.code,'plate':t.vehicle.plate,'expires_at':s.expires_at}

@router.delete('/tracking/session')
def stop_device(authorization:str|None=Header(None),db:Session=Depends(get_db)):
    # A delayed stop from one browser must never revoke the next device.
    wf.write_lock(db)
    session,trip=device(db,authorization,closing=True)
    session.revoked=True
    wf.audit(db,db.get(User,session.created_by),'tracking.revoke',trip.id,{'scope':'device'})
    db.commit()
    return {'ok':True}

class PositionInput(Input):
    latitude:float=Field(ge=-90,le=90)
    longitude:float=Field(ge=-180,le=180)
    accuracy:float=Field(gt=0,le=100000)
    observed_at:datetime
    @model_validator(mode='after')
    def valid(self):
        if self.observed_at.utcoffset() is None:raise ValueError('GPS cần thời gian có múi giờ.')
        age=(datetime.now(timezone.utc)-self.observed_at).total_seconds()
        if age < -30 or age>120:raise ValueError('Vị trí quá cũ hoặc thời gian thiết bị không đúng.')
        return self

@router.post('/tracking/location')
def update(data:PositionInput,authorization:str|None=Header(None),db:Session=Depends(get_db)):
    wf.write_lock(db);session,trip=device(db,authorization)
    position=db.get(VehiclePosition,trip.id)
    if position and data.observed_at<=datetime.fromisoformat(position.observed_at):raise HTTPException(409,'Bỏ qua vị trí cũ hơn bản đã nhận.')
    if not position:position=VehiclePosition(trip_id=trip.id);db.add(position)
    for key,value in data.model_dump().items():setattr(position,key,value.isoformat() if isinstance(value,datetime) else value)
    position.session_hash=session.token_hash;position.received_at=now();position.source='phone_gps';db.commit()
    return {'ok':True,'received_at':position.received_at,'accuracy':position.accuracy}

@router.get('/maps/positions')
def positions(db:Session=Depends(get_db),user=Depends(current_user)):
    # Customer sees only assigned trips through the same scope as the journey UI.
    # Apply the same role scope in SQL without building every trip and stop on each GPS poll.
    scope=views.trip_query(user).with_only_columns(Trip.id).order_by(None)
    rows=db.execute(select(VehiclePosition,Trip,TrackingSession,Vehicle.plate)
        .join(Trip,Trip.id==VehiclePosition.trip_id)
        .join(Vehicle,Vehicle.id==Trip.vehicle_id)
        .join(TrackingSession,TrackingSession.token_hash==VehiclePosition.session_hash)
        .where(Trip.id.in_(scope),Trip.status=='in_progress')).all()
    result=[]
    for p,t,s,plate in rows:
        age=max(0,(datetime.now(timezone.utc)-datetime.fromisoformat(p.observed_at)).total_seconds())
        sharing=not s.revoked and datetime.fromisoformat(s.expires_at)>datetime.now(timezone.utc)
        result.append({'trip_id':t.id,'vehicle_id':t.vehicle_id,'plate':plate,'trip_code':t.code,
          'latitude':p.latitude,'longitude':p.longitude,'accuracy':p.accuracy,'observed_at':p.observed_at,'received_at':p.received_at,
          'age_seconds':round(age),'fresh':sharing and age<=120,'sharing':sharing,'source':p.source,'simulated':p.source=='simulation'})
    return result
