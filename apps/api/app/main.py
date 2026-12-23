import hashlib
import asyncio,os,logging
from contextlib import asynccontextmanager,suppress
from datetime import datetime, timezone
from fastapi import Depends, FastAPI, HTTPException, Request, Response,BackgroundTasks
from fastapi.responses import JSONResponse
from sqlalchemy import select, func, or_
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session
from .database import get_db
from .pagination import list_page, page_query,text_condition
from .models import Allocation, Driver, Location, LoginSession, RouteVersion, TransportRequest, Trip, TripProgress, User, Vehicle, RouteProposal, uid
from .schemas import (AssignInput, CapabilitiesInput, DriverInput, LocationInput, LoginInput, PickupDecisionInput, ProgressInput, RequestDecision, RequestInput, RouteDecisionInput, RouteInput, TripInput, VehicleInput)
from .security import COOKIE, current_user, dispatcher, driver_user, staff, open_session, verify_password
from .matching import evaluate, cargo_reasons
from .seed import DEMO_DATE
from . import views, workflows as wf

@asynccontextmanager
async def lifespan(app):
    async def backup_loop():
        from .database import SessionLocal
        from .backups import automatic_backup
        def run_backup():
            with SessionLocal() as db:automatic_backup(db)
        while True:
            try:await asyncio.to_thread(run_backup)
            except Exception:logging.getLogger('fleetflow').exception('Automatic backup failed')
            await asyncio.sleep(600)
    task=asyncio.create_task(backup_loop()) if os.getenv('FLEETFLOW_AUTO_BACKUP','1')=='1' and get_db not in app.dependency_overrides else None
    from .simulation import loop as simulation_loop
    simulation_task=asyncio.create_task(simulation_loop()) if get_db not in app.dependency_overrides else None
    from . import maps
    maps.road_client = maps.new_road_client()
    workers = []
    if get_db not in app.dependency_overrides:
        from . import waiting
        waiting.activate()
        workers = [asyncio.create_task(waiting.loop(mode)) for mode in (True, False)]
    try:yield
    finally:
        for worker in workers:
            worker.cancel()
        await asyncio.gather(*workers, return_exceptions=True)
        if simulation_task:
            simulation_task.cancel()
            with suppress(asyncio.CancelledError):await simulation_task
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):await task
        client, maps.road_client = maps.road_client, None
        if client is not None:
            await client.aclose()

app=FastAPI(title='FleetFlow API',version='0.5.0',lifespan=lifespan,description='Paged operations, road/GPS matching evidence, local Ollama, automatic backups and VietQR.')
from .operations import router as operations_router
app.include_router(operations_router)
from .backups import router as backups_router
app.include_router(backups_router)
from .maps import router as maps_router
app.include_router(maps_router)
from .addresses import router as addresses_router
app.include_router(addresses_router)
from .tracking import router as tracking_router
app.include_router(tracking_router)
from .payments import router as payments_router
app.include_router(payments_router)
from .ai_matching import router as ai_router,enabled as ai_enabled,recommend as ai_recommend
app.include_router(ai_router)
from .reroute_ai import router as reroute_ai_router
app.include_router(reroute_ai_router)
from .request_drafts import router as drafts_router
app.include_router(drafts_router)
from .simulation import router as simulation_router
app.include_router(simulation_router)
from .quick_booking import router as quick_booking_router
app.include_router(quick_booking_router)
from . import yard
app.include_router(yard.router)

@app.middleware('http')
async def local_origin_guard(request:Request,call_next):
    from .backups import MAINTENANCE
    if MAINTENANCE:return JSONResponse({'detail':'Đang phục hồi dữ liệu. Vui lòng thử lại sau.'},status_code=503)
    if request.method not in ('GET','HEAD','OPTIONS'):
        origin=request.headers.get('origin')
        allowed=[v.strip() for v in os.getenv('FLEETFLOW_ALLOWED_ORIGINS','http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8000').split(',') if v.strip()]
        if origin and origin not in allowed:
            return JSONResponse({'detail':'Nguồn yêu cầu không được phép.'},status_code=403)
    response=await call_next(request)
    response.headers['X-Content-Type-Options']='nosniff';response.headers['Cache-Control']='no-store'
    return response

@app.exception_handler(IntegrityError)
async def conflict_handler(request,exc):
    return JSONResponse({'detail':'Dữ liệu trùng hoặc tham chiếu đã thay đổi. Tải lại để kiểm tra.'},status_code=409)

@app.exception_handler(OperationalError)
async def busy_handler(request,exc):
    if 'locked' in str(exc).lower(): return JSONResponse({'detail':'Dữ liệu đang được cập nhật. Tải lại và thử lại.'},status_code=409)
    raise exc

def save_new(db,item,user,action):
    db.add(item);db.flush();wf.audit(db,user,action,item.id);db.commit();return item

@app.get('/api/health')
def health(): return {'status':'ok','version':app.version,'ai_enabled':ai_enabled(),'matching_policy':'compact-ranking-peers-v3' if os.getenv('FLEETFLOW_RANKING_MODE')=='legacy' else 'fleetflow-weighted-v1','route_dropoff':True,'waiting_rematch':True}

@app.post('/api/auth/login')
def login(data:LoginInput,response:Response,request:Request,db:Session=Depends(get_db)):
    user=db.scalar(select(User).where(User.username==data.username))
    if not user or not user.active or not verify_password(data.password,user.password_hash): raise HTTPException(401,'Tên đăng nhập hoặc mật khẩu không đúng, hoặc tài khoản đã khóa.')
    token=request.cookies.get(COOKIE)
    old=db.get(LoginSession,hashlib.sha256(token.encode()).hexdigest()) if token else None
    if old: db.delete(old)
    open_session(user,response,db);return views.user_view(user)

@app.get('/api/auth/me')
def me(user:User=Depends(current_user)): return views.user_view(user)

@app.post('/api/auth/logout')
def logout(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(current_user)):
    session=db.get(LoginSession,hashlib.sha256(request.cookies.get(COOKIE,'').encode()).hexdigest())
    if session: db.delete(session)
    db.commit();response.delete_cookie(COOKIE);return {'ok':True}

@app.get('/api/vehicles')
def vehicles(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(staff)):
    return [views.vehicle_view(v) for v in list_page(db,select(Vehicle).order_by(Vehicle.plate),request,response)]

@app.post('/api/vehicles',status_code=201)
def create_vehicle(data:yard.VehicleProfile,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    from .models import CargoCompartment
    v=Vehicle(**{**data.model_dump(exclude={'photo'}),'plate':data.plate.upper()})
    if v.kind=='cargo':v.compartments=[CargoCompartment(name='Khoang chính',kg=v.kg,m3=v.m3,features=v.features,min_temp=v.min_temp,max_temp=v.max_temp)]
    if data.photo:
        db.add(v)
        db.flush()
        yard.store_photo(db,v.id,data.photo)
    return views.vehicle_view(save_new(db,v,user,'vehicle.create'))

@app.put('/api/vehicles/{vehicle_id}/capabilities')
def vehicle_capabilities(vehicle_id:str,data:CapabilitiesInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);vehicle=wf.get_or_404(db,Vehicle,vehicle_id)
    if vehicle.kind!='cargo': raise HTTPException(422,'Chỉ cập nhật điều kiện chuyên chở cho xe tải.')
    vehicle.features=list(set(data.features));vehicle.min_temp=data.min_temp;vehicle.max_temp=data.max_temp
    if len(vehicle.compartments)==1:
        c=vehicle.compartments[0];c.features=vehicle.features;c.min_temp=vehicle.min_temp;c.max_temp=vehicle.max_temp
    for trip in db.scalars(select(Trip).where(Trip.vehicle_id==vehicle.id,Trip.status.in_(['planned','in_progress']))):
        for a in trip.allocations:
            if a.status!='cancelled' and a.request and cargo_reasons(trip,a.request,a.pickup_seq,a.dropoff_seq):
                raise HTTPException(409,'Cấu hình mới không đáp ứng các đơn đã phân công trên xe.')
        wf.bump(db,trip,trip.version)
    wf.audit(db,user,'vehicle.capabilities',vehicle.id,data.model_dump());db.commit();return views.vehicle_view(vehicle)

@app.get('/api/drivers')
def drivers(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(staff)):
    return [{'id':d.id,'name':d.name,'phone':d.phone,'active':d.active} for d in list_page(db,select(Driver).order_by(Driver.name),request,response)]

@app.post('/api/drivers',status_code=201)
def create_driver(data:DriverInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    item=save_new(db,Driver(**data.model_dump()),user,'driver.create')
    return {'id':item.id,'name':item.name,'phone':item.phone,'active':item.active}

@app.get('/api/locations')
def locations(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(current_user)):
    query=select(Location).order_by(Location.code)
    if user.role not in ('dispatcher','manager'):query=query.where(Location.coordinate_source!='customer')
    if user.role=='customer':query=query.where(or_(Location.passenger_allowed==True,Location.cargo_allowed==True))
    return [views.location_view(x,public=user.role=='customer') for x in list_page(db,query,request,response)]

@app.post('/api/locations',status_code=201)
def create_location(data:LocationInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    x=save_new(db,Location(**data.model_dump(),coordinate_source='dispatcher' if data.latitude is not None else ''),user,'location.create');return views.location_view(x)

@app.get('/api/trips')
def trips(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(current_user)):
    # Narrow polling projection for the dispatch board; preserve normal pagination.
    if request.query_params.get('view') == 'ranking_versions' and user.role in ('dispatcher', 'manager'):
        from sqlalchemy.orm import load_only
        query = (select(Trip).join(Vehicle, Trip.vehicle_id == Vehicle.id)
                 .where(Trip.status.in_(['planned', 'in_progress']), Vehicle.kind == request.query_params.get('kind'))
                 .options(load_only(Trip.id, Trip.code, Trip.version, Trip.status)).order_by(Trip.code))
        return [dict(id=t.id, code=t.code, status=t.status, version=t.version, kind=request.query_params['kind'])
                for t in list_page(db, query, request, response)]
    return [views.trip_view(t) for t in list_page(db,views.trip_query(user),request,response)]

@app.post('/api/trips',status_code=201)
def create_trip(data:TripInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    return views.trip_view(wf.create_trip(db,user,data))

def accessible_trip(db,user,trip_id):
    trip=wf.get_or_404(db,Trip,trip_id)
    if not db.scalar(views.trip_query(user).where(Trip.id==trip_id)): raise HTTPException(403,'Bạn không có quyền xem chuyến này.')
    return trip

@app.get('/api/trips/{trip_id}')
def trip_detail(trip_id:str,db:Session=Depends(get_db),user:User=Depends(current_user)):
    return views.trip_view(accessible_trip(db,user,trip_id))

@app.get('/api/trips/{trip_id}/history')
def trip_history(trip_id:str,db:Session=Depends(get_db),user:User=Depends(current_user)):
    accessible_trip(db,user,trip_id)
    return {'routes':[{'revision':r.revision,'route':r.route,'created_at':r.created_at} for r in db.scalars(select(RouteVersion).where(RouteVersion.trip_id==trip_id).order_by(RouteVersion.revision))],
            'progress':[{'seq':p.seq,'status':p.status,'note':p.note,'created_at':p.created_at,'observed_at':p.observed_at} for p in db.scalars(select(TripProgress).where(TripProgress.trip_id==trip_id).order_by(TripProgress.created_at))]}

from .schemas import StopEventInput
@app.post('/api/trips/{trip_id}/stop-event')
def stop_event(trip_id:str,data:StopEventInput,db:Session=Depends(get_db),user=Depends(current_user)):
    if user.role not in ('driver','dispatcher'):raise HTTPException(403,'Chỉ tài xế của chuyến hoặc điều phối được ghi nhận sự kiện.')
    return views.trip_view(wf.stop_event(db,user,trip_id,data))

@app.post('/api/trips/{trip_id}/progress')
def progress(trip_id:str,data:ProgressInput,db:Session=Depends(get_db),user:User=Depends(current_user)):
    if user.role not in ('driver','dispatcher'): raise HTTPException(403,'Chỉ tài xế phụ trách hoặc điều phối cập nhật tiến độ.')
    return views.trip_view(wf.update_progress(db,user,trip_id,data))

@app.get('/api/requests')
def requests(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(current_user)):
    query=views.request_query(user)
    trip_id=request.query_params.get('trip_id')
    if trip_id:query=query.where(TransportRequest.id.in_(select(Allocation.request_id).where(Allocation.trip_id==trip_id,Allocation.status!='cancelled')))
    return [views.request_view(db,r) for r in list_page(db,query,request,response)]

@app.post('/api/requests',status_code=201)
def create_request(data:RequestInput,tasks:BackgroundTasks,db:Session=Depends(get_db),user:User=Depends(current_user)):
    if user.role not in ('dispatcher','customer'): raise HTTPException(403,'Chỉ khách hàng hoặc điều phối tạo yêu cầu vận chuyển.')
    pickup=db.get(Location,data.pickup_id);dropoff=db.get(Location,data.dropoff_id)
    if not pickup or not dropoff: raise HTTPException(422,'Điểm đón/trả không tồn tại.')
    simulated=[p.coordinate_source=='simulation' for p in (pickup,dropoff)]
    if any(simulated) and not all(simulated):raise HTTPException(422,'Không trộn điểm mô phỏng với điểm phục vụ thật trong cùng yêu cầu.')
    payload=data.model_dump()
    for key in ('pickup_earliest','pickup_latest','delivery_latest'): payload[key]=payload[key].isoformat()
    if all(simulated):payload['note']='DỮ LIỆU MÔ PHỎNG. '+payload.get('note','')[:470]
    item=TransportRequest(**payload,owner_id=user.id if user.role=='customer' else None,code=('SIM-' if all(simulated) else '')+f'YC-{uid()[:8].upper()}')
    item=save_new(db,item,user,'request.create')
    if ai_enabled() and get_db not in app.dependency_overrides:
        from .ai_matching import background_recommend
        tasks.add_task(background_recommend,item.id,user.id)
    return views.request_view(db,item)

@app.post('/api/requests/{request_id}/recommendations')
async def recommendations(request_id:str,refresh:bool=False,db:Session=Depends(get_db),user:User=Depends(staff)):
    return await ai_recommend(request_id,db,user,refresh)

@app.post('/api/requests/{request_id}/assign')
async def assign(request_id:str,data:AssignInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    from .spatial_matching import approval
    req=wf.get_or_404(db,TransportRequest,request_id);trip=wf.get_or_404(db,Trip,data.trip_id)
    from .quick_booking import prepare_quick_routes
    await prepare_quick_routes(db,req)
    wf.require_version(req,data.request_version);wf.require_version(trip,data.trip_version)
    if req.status!='pending':raise HTTPException(409,'Yêu cầu không còn chờ điều phối.')
    check=evaluate(trip,req)
    if not check['feasible']:raise HTTPException(409,'. '.join(check['reasons']))
    guard=await approval(db,req,trip,data.spatial_acknowledged)
    return views.request_view(db,wf.assign_request(db,user,request_id,data,spatial_guard=guard))

@app.post('/api/requests/{request_id}/reject')
def reject(request_id:str,data:RequestDecision,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    return views.request_view(db,wf.reject_request(db,user,request_id,data))

@app.post('/api/requests/{request_id}/unassign')
def unassign(request_id:str,data:RequestDecision,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    return views.request_view(db,wf.unassign_request(db,user,request_id,data))

@app.get('/api/route-proposals')
def route_proposals(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(current_user)):
    if user.role=='customer': raise HTTPException(403,'Khách hàng xem thay đổi liên quan trong yêu cầu của mình.')
    return [views.proposal_view(db,p) for p in list_page(db,views.proposal_query(user),request,response)]

@app.post('/api/trips/{trip_id}/route-proposals',status_code=201)
def propose_route(trip_id:str,data:RouteInput,db:Session=Depends(get_db),user:User=Depends(driver_user)):
    return views.proposal_view(db,wf.propose_route(db,user,trip_id,data))

@app.post('/api/route-proposals/{proposal_id}/decision')
async def route_decision(proposal_id:str,data:RouteDecisionInput,db:Session=Depends(get_db),user:User=Depends(staff)):
    from .reroute_ai import approval
    p=wf.get_or_404(db,RouteProposal,proposal_id)
    wf.require_version(p,data.proposal_version);wf.require_version(wf.get_or_404(db,Trip,p.trip_id),data.trip_version)
    guard=await approval(db,p,data)
    return views.proposal_view(db,wf.decide_route(db,user,proposal_id,data,spatial_guard=guard))

@app.post('/api/pickup-changes/{change_id}/decision')
def pickup_decision(change_id:str,data:PickupDecisionInput,db:Session=Depends(get_db),user:User=Depends(current_user)):
    return views.request_view(db,wf.decide_pickup(db,user,change_id,data))

def dashboard_data(db,user):
    tq=views.trip_query(user).order_by(None).subquery();rq=views.request_query(user).order_by(None).subquery();pq=views.proposal_query(user).order_by(None).subquery()
    def count(q,*conditions):return db.scalar(select(func.count()).select_from(q).where(*conditions))
    return {'demo_date':DEMO_DATE,'data_mode':'local_database',
      'total_vehicles':db.scalar(select(func.count(Vehicle.id))) if user.role in ('dispatcher','manager') else db.scalar(select(func.count(func.distinct(tq.c.vehicle_id)))),
      'active_trips':count(tq,tq.c.status=='in_progress'),'planned_trips':count(tq,tq.c.status=='planned'),
      'pending_requests':count(rq,rq.c.status=='pending'),'assigned_requests':count(rq,rq.c.status.in_(['assigned','in_transit','pickup_pending','needs_contact','completed'])),
      'total_requests':count(rq),'pending_routes':count(pq,pq.c.status.in_(['pending','awaiting_customer','needs_contact'])),
      'updated_at':datetime.now(timezone.utc).isoformat(),'ai_enabled':ai_enabled()}

@app.get('/api/dashboard')
def dashboard(db:Session=Depends(get_db),user:User=Depends(current_user)): return dashboard_data(db,user)

@app.get('/api/workspace')
def workspace(request:Request,db:Session=Depends(get_db),user:User=Depends(current_user)):
    from .models import TripStop
    journal=request.query_params.get('view')=='journal'
    start=request.query_params.get('date_from','');end=request.query_params.get('date_to','')
    for value in (start,end):
        if value:
            try:datetime.strptime(value,'%Y-%m-%d')
            except ValueError:raise HTTPException(422,'Ngày lịch phải theo dạng YYYY-MM-DD.')
    if start and end and start>end:raise HTTPException(422,'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
    queries={'trips':views.trip_query(user,journal=journal),'requests':views.request_query(user),'route_proposals':views.proposal_query(user),
      'vehicles':select(Vehicle).order_by(Vehicle.plate),'drivers':select(Driver).order_by(Driver.name),'locations':select(Location).order_by(Location.code)}
    if user.role not in ('dispatcher','manager'):
        queries['locations']=queries['locations'].where(Location.coordinate_source!='customer')
        queries['vehicles']=queries['vehicles'].where(Vehicle.id.in_(select(views.trip_query(user).order_by(None).subquery().c.vehicle_id)))
        queries['drivers']=queries['drivers'].where(Driver.id==user.driver_id) if user.role=='driver' else queries['drivers'].where(False)
    result={'user':views.user_view(user),'dashboard':dashboard_data(db,user),'pagination':{},'ai_enabled':ai_enabled()}
    serializers={'trips':views.trip_view,'requests':lambda r:views.request_view(db,r),'route_proposals':lambda p:views.proposal_view(db,p),
      'vehicles':views.vehicle_view,'drivers':lambda d:{'id':d.id,'name':d.name,'phone':d.phone,'active':d.active},'locations':views.location_view}
    if user.role=='customer':
        queries['locations']=queries['locations'].where(or_(Location.passenger_allowed==True,Location.cargo_allowed==True))
        serializers['locations']=lambda l:views.location_view(l,public=True)
    if journal:
        # Calendar refreshes must not serialize unrelated orders or proposals.
        result.update(requests=[],route_proposals=[],drivers=[],locations=[])
        queries={key:value for key,value in queries.items() if key in ('trips','vehicles')}
        result['loaded_resources']=['trips','vehicles']
    yard_mode = user.role=='dispatcher' and request.query_params.get('yard') in ('fleet','archive')
    if yard_mode:
        condition = Vehicle.status=='inactive' if request.query_params['yard']=='archive' else Vehicle.status!='inactive'
        occupied = Vehicle.id.in_(select(Trip.vehicle_id).where(Trip.status.in_(yard.OPEN)))
        running = Vehicle.id.in_(select(Trip.vehicle_id).where(Trip.status=='in_progress'))
        if request.query_params['yard']=='fleet':
            state_filter = {
                'ready': (Vehicle.status=='active') & ~occupied,
                'running': running,
                'planned': occupied & ~running,
                'maintenance': Vehicle.status=='maintenance',
            }.get(request.query_params.get('yard_filter'))
            if state_filter is not None:
                condition = condition & state_filter
        queries['vehicles']=select(Vehicle).where(condition).order_by((Vehicle.status!='active'), occupied, Vehicle.plate)
    for key,q in queries.items():
        term=request.query_params.get(key+'_q','').strip()[:100]
        if term:
            pattern='%'+term.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')+'%'
            fields={'requests':[TransportRequest.code,TransportRequest.contact_name],'trips':[Trip.code], 'vehicles':[Vehicle.plate,Vehicle.name],
              'drivers':[Driver.name],'locations':[Location.name,Location.code],'route_proposals':[RouteProposal.reason]}
            conditions=[text_condition(db,f,pattern) for f in fields[key]]
            if key=='trips':
                conditions.extend([Trip.vehicle_id.in_(select(Vehicle.id).where(text_condition(db,Vehicle.plate,pattern))),Trip.driver_id.in_(select(Driver.id).where(text_condition(db,Driver.name,pattern))),Trip.id.in_(select(TripStop.trip_id).join(Location,TripStop.location_id==Location.id).where(text_condition(db,Location.name,pattern)))])
            q=q.where(or_(*conditions))
        state=request.query_params.get(key+'_status','')
        if state and key in ('requests','trips','route_proposals'):q=q.where({'requests':TransportRequest,'trips':Trip,'route_proposals':RouteProposal}[key].status==state)
        if key=='trips':
            start=request.query_params.get('date_from','');end=request.query_params.get('date_to','')
            if start:q=q.where(Trip.id.in_(select(TripStop.trip_id).group_by(TripStop.trip_id).having(func.max(func.date(TripStop.arrival,'+7 hours'))>=start)))
            if end:q=q.where(Trip.id.in_(select(TripStop.trip_id).group_by(TripStop.trip_id).having(func.min(func.date(TripStop.arrival,'+7 hours'))<=end)))
        try:page=int(request.query_params.get(key+'_page',1));size=int(request.query_params.get(key+'_size',25))
        except ValueError:raise HTTPException(422,'Trang và số bản ghi phải là số nguyên.')
        rows,meta=page_query(db,q,page,size);result[key]=[serializers[key](x) for x in rows];result['pagination'][key]=meta
    if yard_mode:yard.decorate(db,result['vehicles'])
    return result
