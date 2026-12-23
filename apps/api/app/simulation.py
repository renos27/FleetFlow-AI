"""Opt-in, labelled demo fleet. Never writes positions for non-simulation trips."""
import asyncio,hashlib,json,secrets,time
from datetime import datetime,timedelta,timezone
from fastapi import APIRouter,Depends,HTTPException,BackgroundTasks
from pydantic import Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from .database import get_db,SessionLocal
from .models import (Setting,User,Driver,Vehicle,Location,Trip,TripStop,RouteVersion,TransportRequest,
                     Allocation,TrackingSession,VehiclePosition,CargoCompartment,uid,now)
from .schemas import Input
from .security import dispatcher,staff
from .maps import road_for
from . import workflows as wf,spatial_matching as spatial

router=APIRouter(prefix='/api/simulation')
KEY='simulation.active'

def load(db):
    item=db.get(Setting,KEY)
    return item,json.loads(item.value) if item else None

def public(db,data):
    if not data:return {'active':False,'trips':[],'requests':[]}
    trips=[]
    for entry in data['trips']:
        t=db.get(Trip,entry['id']);p=db.get(VehiclePosition,entry['id'])
        if t:trips.append({'id':t.id,'code':t.code,'plate':t.vehicle.plate,'kind':t.vehicle.kind,'route':data['groups'][entry['group']]['name'],
          'progress_percent':round(entry['progress']*100,1),'speed_kmh':entry['speed_kmh'],'paused':entry['paused'],
          'source':p.source if p else None,'observed_at':p.observed_at if p else None})
    return {'active':data.get('active',False) and datetime.fromisoformat(data['expires_at'])>datetime.now(timezone.utc),'batch_id':data['id'],'created_at':data['created_at'],'expires_at':data['expires_at'],'trips':trips,'requests':data['requests'],
      'notice':'DỮ LIỆU MÔ PHỎNG. Các xe/tài xế/đơn có tiền tố SIM, không phải hoạt động vận tải thật. Chuyển động tạm dừng trong lúc AI phân tích để dễ lặp lại bài thử.'}

@router.get('')
def status(db:Session=Depends(get_db),user=Depends(staff)):
    return public(db,load(db)[1])

def position_at(line,progress):
    lengths=[spatial.distance(a,b) for a,b in zip(line,line[1:])];total=sum(lengths);left=total*max(0,min(1,progress))
    for a,b,length in zip(line,line[1:],lengths):
        if left<=length and length:
            ratio=left/length;return [a[0]+(b[0]-a[0])*ratio,a[1]+(b[1]-a[1])*ratio],total
        left-=length
    return line[-1],total

async def analyse_batch(ids,actor_id):
    from .ai_matching import recommend
    for ident in ids:
        with SessionLocal() as db:
            user=db.get(User,actor_id);r=db.get(TransportRequest,ident)
            if not user or not user.active or user.role!='dispatcher' or not r or r.status!='pending':continue
            try:await recommend(ident,db,user)
            except HTTPException:db.rollback()
            except Exception:
                db.rollback()
                import logging
                logging.getLogger('fleetflow').exception('Simulation analysis may be retried by dispatcher')

@router.post('/setup',status_code=201)
async def setup(tasks:BackgroundTasks,db:Session=Depends(get_db),user=Depends(dispatcher)):
    _,previous=load(db)
    if previous and previous.get('active') and datetime.fromisoformat(previous['expires_at'])>datetime.now(timezone.utc):return public(db,previous)
    # Public road anchors only; no person's phone location is copied into demos.
    definitions=[('TP.HCM → Biên Hòa',[[106.7007,10.7769],[106.843,10.958]],'passenger'),
                 ('Đà Lạt → Nha Trang',[[108.4419,11.9404],[109.1943,12.2451]],'cargo'),
                 ('Đà Nẵng → Huế',[[108.2208,16.0678],[107.5909,16.4637]],'passenger')]
    db.rollback();roads=[]
    for name,points,kind in definitions:
        try:roads.append((name,kind,await road_for(points)))
        except ValueError:raise HTTPException(503,'Chưa lấy được đường thật cho '+name+'. Chưa tạo hoặc giả đường; thử lại khi dịch vụ bản đồ sẵn sàng.')
    wf.write_lock(db)
    actor=db.get(User,user.id)
    if not actor or not actor.active or actor.role!='dispatcher':raise HTTPException(403,'Tài khoản điều phối không còn hiệu lực.')
    _,previous=load(db)
    if previous and previous.get('active') and datetime.fromisoformat(previous['expires_at'])>datetime.now(timezone.utc):return public(db,previous)
    instant=datetime.now(timezone.utc);stamp=instant.astimezone(timezone(timedelta(hours=7))).strftime('%m%d%H%M%S');batch=uid()
    data={'id':batch,'active':True,'created_by':actor.id,'created_at':instant.isoformat(),'expires_at':(instant+timedelta(hours=6)).isoformat(),'last_tick':time.time(),'groups':{},'trips':[],'requests':[]}
    customer=db.scalar(select(User).where(User.username=='khachhang',User.active==True))
    for group,(name,kind,road) in enumerate(roads):
        line=road['geometry']['coordinates'];points=[position_at(line,f)[0] for f in (0,.33,.66,1)]
        stops=[];locations=[]
        horizon=max(road['duration_s']*1.3,3600)
        for i,point in enumerate(points):
            location=Location(code=f'{stamp}{group}{i}',name=f'SIM {name} · điểm {i+1}',longitude=point[0],latitude=point[1],coordinate_source='simulation',
               address='Điểm mô phỏng trên đường OSRM; chưa xác minh thực địa.',verified=True,service_conditions='DỮ LIỆU MÔ PHỎNG: điều kiện phục vụ được giả định hợp lệ chỉ trong kịch bản thử; không xác nhận thực địa.')
            db.add(location);db.flush();locations.append(location)
            arrival=instant-timedelta(minutes=2) if i==0 else instant+timedelta(seconds=horizon*i/3+300)
            stops.append({'location_id':location.id,'seq':i+1,'arrival':arrival.isoformat(),'departure':(arrival+timedelta(minutes=2)).isoformat()})
        data['groups'][str(group)]={'name':name,'geometry':line,'distance_m':road['distance_m'],'duration_s':road['duration_s']}
        for variant in range(2):
            cargo=kind=='cargo';cold=cargo and variant==0
            driver=Driver(name=f'SIM tài xế {stamp}-{group}-{variant}',phone='0000000000')
            v=Vehicle(plate=f'SIM-{stamp}-{group}{variant}',name='SIM '+('Xe lạnh' if cold else 'Xe tải thường' if cargo else 'Xe khách'),kind=kind,
               seats=0 if cargo else 16 if variant==0 else 29,kg=2000 if cargo else 0,m3=(12 if cold else 15) if cargo else 0,
               features=(['frozen','fragile','ventilated'] if cold else ['fragile','ventilated']) if cargo else [],min_temp=-25 if cold else None,max_temp=10 if cold else None)
            db.add_all([driver,v]);db.flush()
            if cargo:v.compartments=[CargoCompartment(name='SIM khoang hàng',kg=v.kg,m3=v.m3,features=v.features,min_temp=v.min_temp,max_temp=v.max_temp)]
            t=Trip(code=f'SIM-{stamp}-{group}{variant}',vehicle=v,driver=driver,seats=v.seats,kg=v.kg,m3=v.m3,status='in_progress',current_seq=1)
            t.stops=[TripStop(**s) for s in stops];db.add(t);db.flush()
            db.add(RouteVersion(trip_id=t.id,revision=1,route=stops,actor_id=actor.id))
            if not cargo:t.allocations=[Allocation(pickup_seq=2,dropoff_seq=4,seats=8)]
            session=TrackingSession(token_hash=hashlib.sha256(secrets.token_urlsafe(48).encode()).hexdigest(),trip_id=t.id,created_by=actor.id,expires_at=data['expires_at'])
            db.add(session);db.flush();fraction=.04+variant*.02;coordinate,_=position_at(line,fraction)
            db.add(VehiclePosition(trip_id=t.id,latitude=coordinate[1],longitude=coordinate[0],accuracy=5,observed_at=now(),session_hash=session.token_hash,source='simulation'))
            data['trips'].append({'id':t.id,'group':str(group),'session_hash':session.token_hash,'progress':fraction,'speed_kmh':30,'paused':False})
        cases=[('3 khách',{'seats':3}),('12 khách',{'seats':12}),('50 khách – không đủ ghế',{'seats':50})] if group==0 else [('hàng đông lạnh',{'kg':200,'m3':1,'goods':['frozen'],'min_temp':-18,'max_temp':-12}),('trái cây cần thông gió',{'kg':300,'m3':2,'goods':['fruit','ventilated']}),('40 m³ – vượt thể tích',{'kg':100,'m3':40})] if cargo else [('2 khách',{'seats':2})]
        for index,(label,fields) in enumerate(cases):
            r=TransportRequest(code=f'SIM-YC-{stamp}-{group}{index}',kind=kind,contact_name='SIM khách thử – '+label,owner_id=customer.id if customer else None,
              pickup_id=locations[1].id,dropoff_id=locations[-1].id,pickup_earliest=instant.isoformat(),pickup_latest=(instant+timedelta(seconds=horizon+3600)).isoformat(),
              delivery_latest=(instant+timedelta(hours=6)).isoformat(),note='DỮ LIỆU MÔ PHỎNG. Không phải đơn thật, không phát hành hóa đơn hoặc chuyển tiền.',**fields)
            db.add(r);db.flush();data['requests'].append({'id':r.id,'code':r.code,'case':label,'route':name,'kind':kind})
    item=db.get(Setting,KEY)
    if item:item.value=json.dumps(data)
    else:db.add(Setting(key=KEY,value=json.dumps(data)))
    wf.audit(db,actor,'simulation.setup',batch,{'trip_count':len(data['trips']),'request_count':len(data['requests']),'simulated':True});db.commit()
    # Test clients override get_db; never dispatch their synthetic IDs into the live DB.
    from .main import app
    if get_db not in app.dependency_overrides:tasks.add_task(analyse_batch,[r['id'] for r in data['requests']],actor.id)
    return public(db,data)

class Motion(Input):
    progress_percent:float|None=Field(default=None,ge=0,le=100)
    speed_kmh:float=Field(default=30,ge=0,le=120)
    paused:bool=False

@router.post('/trips/{ident}/motion')
def motion(ident:str,data:Motion,db:Session=Depends(get_db),user=Depends(dispatcher)):
    wf.write_lock(db);item,state=load(db)
    entry=next((e for e in (state or {}).get('trips',[]) if e['id']==ident),None)
    if not entry or not state.get('active') or datetime.fromisoformat(state['expires_at'])<=datetime.now(timezone.utc):raise HTTPException(404,'Chỉ điều khiển chuyến thuộc bộ mô phỏng đang bật và còn hạn.')
    trip=db.get(Trip,ident);position=db.get(VehiclePosition,ident);session=db.get(TrackingSession,entry['session_hash'])
    if not trip or not trip.code.startswith('SIM-') or not position or position.source!='simulation' or position.session_hash!=entry['session_hash'] or not session or session.revoked:
        raise HTTPException(409,'Chuyến đã chuyển sang điện thoại hoặc không còn thuộc bộ mô phỏng; không ghi đè GPS thật.')
    if data.progress_percent is not None:entry['progress']=data.progress_percent/100
    entry.update(speed_kmh=data.speed_kmh,paused=data.paused);coordinate,_=position_at(state['groups'][entry['group']]['geometry'],entry['progress'])
    position.longitude,position.latitude=coordinate;position.observed_at=now();position.received_at=now();state['last_tick']=time.time();item.value=json.dumps(state)
    wf.audit(db,user,'simulation.move',ident,{'progress_percent':round(entry['progress']*100,1),'simulated':True});db.commit();return public(db,state)

@router.post('/stop')
def stop(db:Session=Depends(get_db),user=Depends(dispatcher)):
    wf.write_lock(db);item,state=load(db)
    if not state:return {'active':False}
    archive(db,state)
    item.value=json.dumps(state);wf.audit(db,user,'simulation.stop',state['id'],{'simulated':True});db.commit();return public(db,state)

def archive(db,state):
    """Soft-close only registered SIM records; preserve all history and real GPS."""
    state['active']=False
    for entry in state['trips']:
        s=db.get(TrackingSession,entry['session_hash'])
        if s:s.revoked=True
        t=db.get(Trip,entry['id'])
        if not t or not t.code.startswith('SIM-'):continue
        if any(a.request and not a.request.code.startswith('SIM-') and a.status!='cancelled' for a in t.allocations):continue
        t.status='cancelled';t.version+=1
        for a in t.allocations:
            if a.status!='cancelled':
                if a.request_id:wf.archive_assignment(db,a)
                a.status='cancelled'
    for record in state['requests']:
        r=db.get(TransportRequest,record['id'])
        if r and r.code.startswith('SIM-') and r.status not in ('completed','cancelled'):r.status='cancelled';r.version+=1

def tick():
    with SessionLocal() as db:
        item,state=load(db)
        if not state or not state.get('active'):return
        actor=db.get(User,state['created_by'])
        if not actor or not actor.active or actor.role!='dispatcher':return
        instant=time.time();elapsed=max(0,min(30,instant-state.get('last_tick',instant)))
        if datetime.fromisoformat(state['expires_at'])<=datetime.now(timezone.utc):
            archive(db,state);item.value=json.dumps(state);db.commit();return
        from .ai_matching import SLOT
        busy=SLOT.locked() or any(v.get('phase')=='awaiting_ai' and instant-v.get('started_epoch',0)<120 for v in (json.loads(s.value) for s in db.scalars(select(Setting).where(Setting.key.startswith('ai.state:')))))
        if not busy:
            for entry in state['trips']:
                t=db.get(Trip,entry['id']);s=db.get(TrackingSession,entry['session_hash']);p=db.get(VehiclePosition,entry['id'])
                if not t or not t.code.startswith('SIM-') or t.status!='in_progress' or not s or s.revoked or not p or p.source!='simulation' or p.session_hash!=s.token_hash:continue
                group=state['groups'][entry['group']]
                if not entry['paused']:entry['progress']=min(.99,entry['progress']+(entry['speed_kmh']/3.6)*elapsed/max(1,group['distance_m']))
                coordinate,_=position_at(group['geometry'],entry['progress']);p.longitude,p.latitude=coordinate;p.observed_at=now();p.received_at=now()
        state['last_tick']=instant;item.value=json.dumps(state);db.commit()

async def loop():
    import logging
    while True:
        try:await asyncio.to_thread(tick)
        except Exception:logging.getLogger('fleetflow').exception('Simulation tick failed; genuine GPS was not changed')
        await asyncio.sleep(10)
