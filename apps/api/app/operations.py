"""Non-AI product workflows, scoped history and operational reports."""
from datetime import datetime,timezone,timedelta
from typing import Literal
import asyncio,json
import httpx
from fastapi import APIRouter,Depends,HTTPException,Response,Request
from pydantic import Field
from sqlalchemy import select,func,delete
from sqlalchemy.orm import Session
from .database import get_db
from .pagination import list_page,page_query,text_condition
from .models import User,Driver,Vehicle,Location,Trip,TripStop,TransportRequest,Allocation,AuditLog,Notification,Setting,RouteVersion,PickupChange,RouteProposal
from .schemas import Input,RequestInput,TripInput,RequestDecision,VehicleInput,DriverInput,LocationInput
from .security import current_user,dispatcher,staff,password_hash,open_session,verify_password
from . import workflows as wf,views
from .models import CargoCompartment,CargoRule,LoginSession
from .schemas import CapabilitiesInput

router=APIRouter(prefix='/api')
class Register(Input):
    contact:str=Field(min_length=5,max_length=120,pattern=r'^\S(?:.*\S)?$')
    username:str=Field(min_length=3,max_length=80,pattern=r'^[a-zA-Z0-9_.@+-]+$')
    name:str=Field(min_length=2,max_length=80)
    password:str=Field(min_length=10,max_length=128)
class Account(Register):
    contact:str=Field(default='',max_length=120)
    role:Literal['customer','driver','dispatcher','manager','admin']
    driver_id:str|None=None
class AccountState(Input):
    active:bool
class EditRequest(RequestInput):
    request_version:int=Field(ge=1)
class Lookup(RequestInput):
    contact_name:str='Tra cứu xe'

@router.post('/lookup')
async def lookup(data:Lookup,db:Session=Depends(get_db),user:User=Depends(staff)):
    from .matching import evaluate
    payload=data.model_dump()
    for k in ('pickup_earliest','pickup_latest','delivery_latest'):payload[k]=payload[k].isoformat()
    req=TransportRequest(id='lookup',**payload)
    results=[evaluate(t,req) for t in db.scalars(select(Trip))]
    from . import ai_matching as ai
    candidates=sorted([r for r in results if r['feasible']],key=lambda r:(r['pickup_at'],r['trip_code']))[:12]
    key=[(c['trip_id'],c['trip_version']) for c in candidates]
    used=False;status='disabled';acquired=False
    if candidates and ai.enabled():
        model_input={'request':{k:getattr(req,k) for k in ('kind','seats','kg','m3','goods','min_temp','max_temp')},
          'validated_candidates':[{**{k:c[k] for k in ('trip_id','trip_version','pickup_at','dropoff_at')},
          'minimum_capacity_each_requested_segment':{k:c['min_'+k] for k in ('seats','kg','m3')},'allowed_reason_codes':ai.evidence(req)} for c in candidates]}
        db.rollback()
        try:
            await asyncio.wait_for(ai.SLOT.acquire(),timeout=.05);acquired=True
            ranking=await asyncio.wait_for(ai.call_ollama(model_input),timeout=ai.timeout_seconds())
            allowed={c['trip_id']:c for c in candidates}
            if len({c.trip_id for c in ranking.choices})!=len(ranking.choices) or any(c.trip_id not in allowed or not set(c.reason_codes)<=set(ai.evidence(req)) for c in ranking.choices):raise ValueError('Invalid lookup evidence')
            candidates=[{**allowed[c.trip_id],'ai_explanation':ai.explanations(req,allowed[c.trip_id],c.reason_codes)} for c in ranking.choices]
            used=True;status='ranked'
        except (ValueError,KeyError,TypeError,httpx.HTTPError,asyncio.TimeoutError):status='fallback'
        finally:
            if acquired:ai.SLOT.release()
        db.expire_all()
        if any(not (t:=db.get(Trip,ident)) or t.version!=version for ident,version in key):raise HTTPException(409,'Lịch xe đã đổi trong lúc phân tích; tra cứu lại.')
    result={'candidates':[{**c,'ai_explanation':c.get('ai_explanation') or ai.explanations(req,c,ai.evidence(req))} for c in candidates[:3]],'rejected':[r for r in results if not r['feasible']],'preview_only':True,'ai_used':used,'ai_status':status}
    result['analysis_id']=ai.record(db,user,'ai.lookup','lookup',result)
    return result
class EditTrip(TripInput):
    trip_version:int=Field(ge=1)
class TripDecision(Input):
    trip_version:int=Field(ge=1)
    note:str=Field(min_length=2,max_length=500)
class CatalogState(Input):
    status:Literal['active','maintenance','inactive']
class DriverState(Input):
    active:bool
class Buffer(Input):
    minutes:int=Field(ge=0,le=1440)
class DeliveryInput(Input):
    request_version:int=Field(ge=1)
    trip_version:int=Field(ge=1)
    event:Literal['pickup','dropoff']
    note:str=Field(default='',max_length=500)

@router.post('/requests/{ident}/delivery-event')
def delivery_event(ident:str,data:DeliveryInput,db:Session=Depends(get_db),user:User=Depends(current_user)):
    from .models import TripProgress
    wf.write_lock(db);r=wf.get_or_404(db,TransportRequest,ident);a=db.scalar(select(Allocation).where(Allocation.request_id==ident,Allocation.status!='cancelled'))
    if not a:raise HTTPException(409,'Đơn chưa có phân công hiệu lực.')
    t=wf.get_or_404(db,Trip,a.trip_id)
    if user.role!='dispatcher' and not(user.role=='driver' and user.driver_id==t.driver_id):raise HTTPException(403,'Chỉ điều phối hoặc tài xế đúng chuyến ghi nhận đón/giao.')
    wf.require_version(r,data.request_version);wf.require_version(t,data.trip_version)
    if t.status not in ('planned','in_progress'):raise HTTPException(409,'Chuyến đã đóng.')
    if data.event=='pickup':
        if r.status!='assigned' or t.current_seq!=a.pickup_seq-1:raise HTTPException(409,'Chỉ đón/nhận tại điểm kế tiếp đã phân công, sau khi xử lý xác nhận điểm đón.')
        r.status='in_transit';a.status='onboard';seq=a.pickup_seq
    else:
        if r.status!='in_transit' or t.current_seq!=a.dropoff_seq-1:raise HTTPException(409,'Phải đón/nhận trước và đến đúng điểm trả/giao kế tiếp.')
        r.status='completed';a.status='delivered';seq=a.dropoff_seq
    wf.bump(db,r,data.request_version);wf.bump(db,t,data.trip_version)
    db.add(TripProgress(trip_id=t.id,actor_id=user.id,seq=seq,status='delivery.'+data.event,note=f'{r.code}: {data.note or ("Đã đón/nhận" if data.event=="pickup" else "Đã trả/giao")}'))
    wf.audit(db,user,'delivery.'+data.event,r.id,{'trip_id':t.id,'seq':seq,'note':data.note,'entered_on_behalf':user.role=='dispatcher'});db.commit();return views.request_view(db,r)
class CompartmentInput(CapabilitiesInput):
    name:str=Field(min_length=2,max_length=80)
    kg:float=Field(gt=0,le=100000)
    m3:float=Field(gt=0,le=200)
class RuleInput(Input):
    goods_a:Literal['frozen','fruit','fragile','ventilated']
    goods_b:Literal['frozen','fruit','fragile','ventilated']
    allowed:bool
    reason:str=Field(min_length=2,max_length=300)

@router.get('/vehicles/{ident}/compartments')
def compartments(ident:str,db:Session=Depends(get_db),user:User=Depends(staff)):
    v=wf.get_or_404(db,Vehicle,ident)
    return [{k:getattr(c,k) for k in ('id','name','kg','m3','features','min_temp','max_temp')} for c in v.compartments]

def check_cargo_allocations(db,vehicle):
    from .matching import cargo_reasons
    for t in db.scalars(select(Trip).where(Trip.vehicle_id==vehicle.id,Trip.status.in_(['planned','in_progress']))):
        for a in t.allocations:
            if a.status!='cancelled' and a.request and cargo_reasons(t,a.request,a.pickup_seq,a.dropoff_seq):raise HTTPException(409,'Cấu hình xung đột với hàng đã nhận; xử lý phân công trước khi thay đổi.')
        wf.bump(db,t,t.version)

@router.post('/vehicles/{ident}/compartments',status_code=201)
def create_compartment(ident:str,data:CompartmentInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);v=wf.get_or_404(db,Vehicle,ident)
    if v.kind!='cargo' or data.kg>v.kg or data.m3>v.m3:raise HTTPException(422,'Khoang phải thuộc xe tải và không vượt sức chứa toàn xe.')
    c=CargoCompartment(**data.model_dump());v.compartments.append(c);db.flush();check_cargo_allocations(db,v);wf.audit(db,user,'compartment.create',v.id,{'name':c.name});db.commit();return {'id':c.id}

@router.put('/vehicles/{ident}/compartments/{compartment_id}')
def edit_compartment(ident:str,compartment_id:str,data:CompartmentInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);v=wf.get_or_404(db,Vehicle,ident);c=wf.get_or_404(db,CargoCompartment,compartment_id)
    if c.vehicle_id!=v.id:raise HTTPException(403,'Khoang không thuộc xe này.')
    if data.kg>v.kg or data.m3>v.m3:raise HTTPException(422,'Khoang vượt giới hạn toàn xe.')
    for k,val in data.model_dump().items():setattr(c,k,val)
    db.flush();check_cargo_allocations(db,v);wf.audit(db,user,'compartment.edit',v.id,{'compartment':c.id});db.commit();return {'ok':True}

@router.get('/cargo-rules')
def cargo_rules(db:Session=Depends(get_db),user:User=Depends(staff)):
    return [{k:getattr(r,k) for k in ('id','goods_a','goods_b','allowed','reason')} for r in db.scalars(select(CargoRule))]

@router.put('/cargo-rules')
def save_cargo_rule(data:RuleInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);a,b=sorted((data.goods_a,data.goods_b));r=db.scalar(select(CargoRule).where(CargoRule.goods_a==a,CargoRule.goods_b==b))
    if not r:r=CargoRule(goods_a=a,goods_b=b,allowed=data.allowed,reason=data.reason,confirmed_by=user.id);db.add(r)
    else:r.allowed=data.allowed;r.reason=data.reason;r.confirmed_by=user.id
    db.flush()
    for v in db.scalars(select(Vehicle).where(Vehicle.kind=='cargo')):check_cargo_allocations(db,v)
    wf.audit(db,user,'cargo.rule',r.id,data.model_dump());db.commit();return {'ok':True}
class WithdrawRoute(Input):
    proposal_version:int=Field(ge=1)
    note:str=Field(min_length=2,max_length=500)

@router.post('/route-proposals/{ident}/withdraw')
def withdraw_route(ident:str,data:WithdrawRoute,db:Session=Depends(get_db),user:User=Depends(staff)):
    wf.write_lock(db);p=wf.get_or_404(db,RouteProposal,ident);wf.require_version(p,data.proposal_version)
    if p.status not in ('pending','awaiting_customer','needs_contact'):raise HTTPException(409,'Đề nghị không còn có thể rút.')
    for c in db.scalars(select(PickupChange).where(PickupChange.proposal_id==p.id)):
        c.status='superseded';c.version+=1;r=db.get(TransportRequest,c.request_id)
        if r.status in ('pickup_pending','needs_contact'):wf.bump(db,r,r.version);r.status='assigned'
    wf.bump(db,p,p.version);p.status='withdrawn';wf.audit(db,user,'route.withdraw',p.id,{'note':data.note});db.commit();return {'ok':True}

def admin(user=Depends(current_user)):
    if user.role!='admin':raise HTTPException(403,'Chỉ quản trị kỹ thuật thực hiện thao tác này.')
    return user

@router.post('/auth/register',status_code=201)
def register(data:Register,response:Response,db:Session=Depends(get_db)):
    if db.scalar(select(User.id).where(User.username==data.username)):raise HTTPException(409,'Tên đăng nhập đã được sử dụng.')
    u=User(username=data.username,name=data.name,contact=data.contact,password_hash=password_hash(data.password),role='customer');db.add(u);db.flush()
    wf.audit(db,u,'account.register',u.id);open_session(u,response,db);return views.user_view(u)

MANAGED_ROLES = ('customer', 'driver', 'dispatcher')

def account_manager(user=Depends(current_user)):
    if user.role not in ('admin', 'manager'):
        raise HTTPException(403, 'Cần quyền quản lý tài khoản.')
    return user

class ChangePassword(Input):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=10, max_length=128)

@router.post('/auth/change-password')
def change_password(data:ChangePassword, request:Request, response:Response, db:Session=Depends(get_db), user:User=Depends(current_user)):
    wf.write_lock(db)
    user=current_user(request,db)
    if not verify_password(data.current_password,user.password_hash):
        raise HTTPException(400, 'Mật khẩu hiện tại chưa đúng.')
    if data.current_password == data.new_password:
        raise HTTPException(422, 'Hãy chọn mật khẩu khác mật khẩu hiện tại.')
    user.password_hash=password_hash(data.new_password)
    db.execute(delete(LoginSession).where(LoginSession.user_id==user.id))
    wf.audit(db,user,'account.password.change',user.id)
    open_session(user,response,db)
    return {'ok':True}

@router.get('/accounts')
def accounts(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(account_manager)):
    query = select(User)
    if user.role == "manager":
        query = query.where(User.role.in_(MANAGED_ROLES))
    return [{**views.user_view(u),'active':u.active} for u in list_page(db,query.order_by(User.name),request,response)]

@router.post('/accounts',status_code=201)
def account(data:Account,db:Session=Depends(get_db),user:User=Depends(account_manager)):
    wf.write_lock(db)
    if user.role=='manager' and data.role not in MANAGED_ROLES:
        raise HTTPException(403,'Giám đốc chỉ cấp tài khoản vận hành.')
    if db.scalar(select(User.id).where(User.username==data.username)):
        raise HTTPException(409,'Tên đăng nhập đã được sử dụng.')
    if data.role=='driver':
        if not data.driver_id or not db.get(Driver,data.driver_id):raise HTTPException(422,'Chọn hồ sơ tài xế để liên kết tài khoản.')
    elif data.driver_id:raise HTTPException(422,'Chỉ tài khoản tài xế được liên kết hồ sơ tài xế.')
    u=User(username=data.username,name=data.name,role=data.role,driver_id=data.driver_id,password_hash=password_hash(data.password));db.add(u);db.flush();wf.audit(db,user,'account.create',u.id,{'role':data.role});db.commit();return views.user_view(u)

@router.put('/accounts/{ident}/state')
def account_state(ident:str,data:AccountState,db:Session=Depends(get_db),user:User=Depends(account_manager)):
    wf.write_lock(db)
    if ident==user.id:raise HTTPException(422,'Không tự khóa tài khoản đang thao tác.')
    u=wf.get_or_404(db,User,ident)
    if user.role=='manager' and u.role not in MANAGED_ROLES:
        raise HTTPException(403,'Tài khoản này thuộc quyền quản trị kỹ thuật.')
    if not data.active:
        db.execute(delete(LoginSession).where(LoginSession.user_id==u.id))
    u.active=data.active;wf.audit(db,user,'account.state',u.id,{'active':u.active});db.commit();return {'ok':True}

@router.get('/accounts/drivers')
def account_drivers(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(account_manager)):
    return [{'id':d.id,'name':d.name,'phone':d.phone,'active':d.active} for d in list_page(db,select(Driver).order_by(Driver.name),request,response)]

@router.put('/requests/{ident}')
def edit_request(ident:str,data:EditRequest,db:Session=Depends(get_db),user:User=Depends(current_user)):
    wf.write_lock(db);r=wf.get_or_404(db,TransportRequest,ident)
    if user.role!='dispatcher' and not(user.role=='customer' and r.owner_id==user.id):raise HTTPException(403,'Không có quyền sửa yêu cầu này.')
    wf.require_version(r,data.request_version)
    if r.status!='pending':raise HTTPException(409,'Chỉ sửa yêu cầu đang chờ; đơn đã phân công phải được điều phối gỡ trước.')
    if not db.get(Location,data.pickup_id) or not db.get(Location,data.dropoff_id):raise HTTPException(422,'Điểm dừng không tồn tại.')
    simulated=[db.get(Location,i).coordinate_source=='simulation' for i in (data.pickup_id,data.dropoff_id)]
    if any(simulated)!=all(simulated) or all(simulated)!=r.code.startswith('SIM-'):raise HTTPException(422,'Giữ riêng loại dữ liệu mô phỏng và thật khi sửa yêu cầu.')
    for change in db.scalars(select(PickupChange).where(PickupChange.request_id==r.id,PickupChange.status=='accepted')):change.status='superseded'
    before={k:getattr(r,k) for k in type(data).model_fields if k!='request_version'}
    wf.bump(db,r,r.version)
    for k,v in data.model_dump(exclude={'request_version'}).items():setattr(r,k,v.isoformat() if isinstance(v,datetime) else v)
    wf.audit(db,user,'request.edit',r.id,{'before':before,'version':r.version});db.commit();return views.request_view(db,r)

@router.post('/requests/{ident}/cancel')
def cancel_request(ident:str,data:RequestDecision,db:Session=Depends(get_db),user:User=Depends(current_user)):
    wf.write_lock(db)
    return _cancel_request(ident,data,db,user)

def _cancel_request(ident,data,db,user):
    r=wf.get_or_404(db,TransportRequest,ident)
    if user.role!='dispatcher' and not(user.role=='customer' and r.owner_id==user.id):raise HTTPException(403,'Không có quyền hủy yêu cầu này.')
    wf.require_version(r,data.request_version)
    if r.status in ('completed','cancelled'):raise HTTPException(409,'Yêu cầu đã đóng.')
    a=db.scalar(select(Allocation).where(Allocation.request_id==r.id,Allocation.status!='cancelled'))
    if a:
        if user.role!='dispatcher':raise HTTPException(409,'Đơn đã có chuyến; liên hệ điều phối để hủy trước khi đón/nhận.')
        t=db.get(Trip,a.trip_id)
        if a.status in ('onboard','delivered') or a.pickup_seq<=t.current_seq:raise HTTPException(409,'Đơn đã đón/nhận hoặc xe đã đóng nhận tại điểm đón.')
        wf.archive_assignment(db,a);wf.bump(db,t,t.version);a.status='cancelled'
    wf.bump(db,r,r.version);r.status='cancelled';r.decision_note=data.note
    item=db.get(Setting,'cancellation:'+r.id)
    if item:
        value=json.loads(item.value)
        if value.get('status')=='pending':item.value=json.dumps({**value,'status':'approved','decision_note':data.note})
    for c in db.scalars(select(PickupChange).where(PickupChange.request_id==r.id,PickupChange.status.in_(['pending','declined']))):c.status='superseded';c.version+=1
    wf.audit(db,user,'request.cancel',r.id,{'reason':data.note});db.commit();return views.request_view(db,r)

@router.post('/requests/{ident}/cancellation-request',status_code=201)
def request_cancellation(ident:str,data:RequestDecision,db:Session=Depends(get_db),user:User=Depends(current_user)):
    wf.write_lock(db);r=wf.get_or_404(db,TransportRequest,ident)
    if user.role!='customer' or r.owner_id!=user.id:raise HTTPException(403,'Chỉ chủ đơn được gửi đề nghị hủy.')
    wf.require_version(r,data.request_version)
    a=db.scalar(select(Allocation).where(Allocation.request_id==r.id,Allocation.status!='cancelled'))
    if not a or r.status!='assigned' or a.status in ('onboard','delivered') or a.pickup_seq<=db.get(Trip,a.trip_id).current_seq:raise HTTPException(409,'Chỉ đề nghị hủy đơn đã xếp chuyến trước khi đón/nhận.')
    key='cancellation:'+r.id;existing=db.get(Setting,key)
    if existing and json.loads(existing.value).get('status')=='pending':raise HTTPException(409,'Đề nghị hủy đang chờ điều phối xử lý.')
    value=json.dumps({'status':'pending','note':data.note,'created_at':datetime.now(timezone.utc).isoformat(),'request_version':r.version+1})
    if existing:existing.value=value
    else:db.add(Setting(key=key,value=value))
    wf.bump(db,r,r.version)
    for actor in db.scalars(select(User).where(User.role=='dispatcher',User.active==True)):
        db.add(Notification(user_id=actor.id,title='Khách đề nghị hủy đơn '+r.code,message=data.note,entity_id=r.id))
    wf.audit(db,user,'request.cancellation_requested',r.id,{'reason':data.note});db.commit()
    return views.request_view(db,r)

class CancellationDecision(RequestDecision):
    approve:bool

@router.post('/requests/{ident}/cancellation-decision')
def cancellation_decision(ident:str,data:CancellationDecision,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);r=wf.get_or_404(db,TransportRequest,ident);wf.require_version(r,data.request_version)
    item=db.get(Setting,'cancellation:'+r.id)
    if not item or json.loads(item.value).get('status')!='pending':raise HTTPException(409,'Không có đề nghị hủy đang chờ.')
    value=json.loads(item.value);value.update(status='approved' if data.approve else 'declined',decision_note=data.note)
    item.value=json.dumps(value)
    if data.approve:return _cancel_request(ident,RequestDecision(request_version=data.request_version,note=data.note),db,user)
    wf.bump(db,r,r.version);wf.audit(db,user,'request.cancellation_declined',r.id,{'reason':data.note});db.commit();return views.request_view(db,r)

@router.put('/trips/{ident}')
def edit_trip(ident:str,data:EditTrip,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);t=wf.get_or_404(db,Trip,ident);wf.require_version(t,data.trip_version)
    if t.status!='planned' or t.current_seq:raise HTTPException(409,'Chỉ sửa lịch chuyến chưa khởi hành; chuyến đang đi dùng quy trình đổi tuyến.')
    if any(a.status!='cancelled' for a in t.allocations):raise HTTPException(409,'Chuyến đã có phân công; xử lý các đơn trước khi thay lịch.')
    if db.scalar(select(RouteProposal.id).where(RouteProposal.trip_id==t.id,RouteProposal.status=='pending')):raise HTTPException(409,'Đang có đề nghị đổi tuyến chờ xử lý.')
    v=wf.get_or_404(db,Vehicle,data.vehicle_id);d=wf.get_or_404(db,Driver,data.driver_id)
    if v.status!='active' or not d.active:raise HTTPException(422,'Xe hoặc tài xế không hoạt động.')
    route=wf.validate_stops(db,data.stops);wf.no_schedule_overlap(db,v.id,d.id,route,t.id)
    wf.bump(db,t,t.version);t.code=data.code.upper();t.vehicle_id=v.id;t.driver_id=d.id;t.seats=v.seats;t.kg=v.kg;t.m3=v.m3
    if not db.scalar(select(RouteVersion.id).where(RouteVersion.trip_id==t.id,RouteVersion.revision==t.route_revision)):db.add(RouteVersion(trip_id=t.id,revision=t.route_revision,route=wf.route_snapshot(t),actor_id=user.id))
    t.stops.clear();db.flush();t.stops=[TripStop(location_id=s['location_id'],seq=s['seq'],arrival=s['arrival'],departure=s.get('departure')) for s in route];t.route_revision+=1
    db.add(RouteVersion(trip_id=t.id,revision=t.route_revision,route=route,actor_id=user.id));wf.audit(db,user,'trip.edit',t.id,{'reason':'Cập nhật lịch chưa khởi hành','revision':t.route_revision});db.commit();db.expire(t);return views.trip_view(t)

@router.post('/trips/{ident}/cancel')
def cancel_trip(ident:str,data:TripDecision,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);t=wf.get_or_404(db,Trip,ident);wf.require_version(t,data.trip_version)
    if t.status!='planned' or t.current_seq:raise HTTPException(409,'Chỉ hủy chuyến chưa khởi hành.')
    if any(a.status!='cancelled' for a in t.allocations):raise HTTPException(409,'Gỡ hoặc chuyển các đơn đang phân công trước khi hủy chuyến.')
    wf.bump(db,t,t.version);t.status='cancelled';wf.audit(db,user,'trip.cancel',t.id,{'reason':data.note});db.commit();return views.trip_view(t)

@router.put('/vehicles/{ident}/state')
def vehicle_state(ident:str,data:CatalogState,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);v=wf.get_or_404(db,Vehicle,ident)
    if data.status!='active' and db.scalar(select(Trip.id).where(Trip.vehicle_id==ident,Trip.status.in_(['planned','in_progress']))):raise HTTPException(409,'Chuyển hoặc đóng các chuyến còn vận hành trước khi ngừng xe.')
    v.status=data.status;wf.audit(db,user,'vehicle.state',ident,data.model_dump());db.commit();return views.vehicle_view(v)

@router.put('/drivers/{ident}/state')
def driver_state(ident:str,data:DriverState,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);d=wf.get_or_404(db,Driver,ident)
    if not data.active and db.scalar(select(Trip.id).where(Trip.driver_id==ident,Trip.status.in_(['planned','in_progress']))):raise HTTPException(409,'Tài xế còn chuyến đang vận hành.')
    d.active=data.active;wf.audit(db,user,'driver.state',ident,data.model_dump());db.commit();return {'ok':True}

@router.get('/notifications')
def notifications(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(current_user)):
    return [{k:getattr(n,k) for k in ('id','title','message','read','entity_id','created_at')} for n in list_page(db,select(Notification).where(Notification.user_id==user.id).order_by(Notification.created_at.desc(),Notification.id),request,response)]

@router.post('/notifications/{ident}/read')
def notification_read(ident:str,db:Session=Depends(get_db),user:User=Depends(current_user)):
    n=wf.get_or_404(db,Notification,ident)
    if n.user_id!=user.id:raise HTTPException(403,'Thông báo không thuộc tài khoản này.')
    n.read=True;db.commit();return {'ok':True}

@router.get('/history')
def history(request:Request,response:Response,entity_id:str|None=None,db:Session=Depends(get_db),user:User=Depends(staff)):
    q=select(AuditLog).order_by(AuditLog.created_at.desc())
    if entity_id:q=q.where(AuditLog.entity_id==entity_id)
    return [{'id':l.id,'actor':db.get(User,l.actor_id).name,'action':l.action,'entity_id':l.entity_id,'details':l.details,'created_at':l.created_at} for l in list_page(db,q,request,response)]

@router.get('/reports')
def reports(request:Request,date_from:str|None=None,date_to:str|None=None,kind:Literal['passenger','cargo']|None=None,vehicle_id:str|None=None,route:str|None=None,db:Session=Depends(get_db),user:User=Depends(staff)):
    for value in (date_from,date_to):
        if value:
            try:datetime.strptime(value,'%Y-%m-%d')
            except ValueError:raise HTTPException(422,'Ngày báo cáo phải theo dạng YYYY-MM-DD.')
    if date_from and date_to and date_from>date_to:raise HTTPException(422,'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
    q=views.trip_query().where(Trip.status!='cancelled')
    if date_from:q=q.where(Trip.id.in_(select(TripStop.trip_id).where(TripStop.seq==1,func.date(TripStop.arrival,'+7 hours')>=date_from)))
    if date_to:q=q.where(Trip.id.in_(select(TripStop.trip_id).where(TripStop.seq==1,func.date(TripStop.arrival,'+7 hours')<=date_to)))
    if kind:q=q.where(Trip.vehicle_id.in_(select(Vehicle.id).where(Vehicle.kind==kind)))
    if vehicle_id:q=q.where(Trip.vehicle_id==vehicle_id)
    if route:q=q.where(Trip.id.in_(select(TripStop.trip_id).join(Location,TripStop.location_id==Location.id).where(text_condition(db,Location.name,'%'+route.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')+'%'))))
    try:page=int(request.query_params.get('page',1));size=int(request.query_params.get('page_size',25))
    except ValueError:raise HTTPException(422,'Trang và số bản ghi phải là số nguyên.')
    trips,pagination=page_query(db,q,page,size);rows=[]
    for t in trips:
        caps={'seats':t.seats,'kg':t.kg,'m3':t.m3};ratios={}
        segs=views.segments(t)
        for key,cap in caps.items():ratios[key]=round(sum((cap-s[key])/cap for s in segs)/len(segs)*100,1) if cap>0 and segs else None
        rows.append({'id':t.id,'code':t.code,'kind':t.vehicle.kind,'plate':t.vehicle.plate,'date':datetime.fromisoformat(t.stops[0].arrival).astimezone(timezone(timedelta(hours=7))).date().isoformat() if t.stops else '', 'status':t.status,'assignments':sum(a.status!='cancelled' for a in t.allocations),'utilization':ratios,'basis':'Trung bình tỷ lệ sử dụng trên các chặng; dữ liệu phân công, không phải GPS/thực thu.'})
    reqs=select(TransportRequest)
    if kind:reqs=reqs.where(TransportRequest.kind==kind)
    if date_from:reqs=reqs.where(func.date(TransportRequest.created_at,'+7 hours')>=date_from)
    if date_to:reqs=reqs.where(func.date(TransportRequest.created_at,'+7 hours')<=date_to)
    if vehicle_id or route:reqs=reqs.where(TransportRequest.id.in_(select(Allocation.request_id).where(Allocation.trip_id.in_(select(q.order_by(None).subquery().c.id)))))
    rq=reqs.subquery();counts=dict(db.execute(select(rq.c.status,func.count()).group_by(rq.c.status)).all())
    total=sum(counts.values());matched=sum(counts.get(k,0) for k in ('assigned','in_transit','pickup_pending','needs_contact','completed'))
    from .ai_matching import enabled
    from .analytics import summaries
    return {'rows':rows,'requests':counts,'total_requests':total,'matched_requests':matched,'cancelled_requests':counts.get('cancelled',0),'match_rate':round(matched/total*100,1) if total else None,'request_period_basis':'Ngày tạo yêu cầu theo giờ Việt Nam; trạng thái hiện tại. Chuyến lọc theo ngày bắt đầu lịch (giờ Việt Nam).','ai_enabled':enabled(),'summaries':summaries(db,q,reqs,date_from,date_to),'pagination':pagination}

@router.get('/settings')
def settings(db:Session=Depends(get_db),user:User=Depends(staff)):
    s=db.get(Setting,'schedule_buffer_minutes');return {'schedule_buffer_minutes':int(s.value) if s else 0}

@router.put('/settings/schedule-buffer')
def schedule_buffer(data:Buffer,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    s=db.get(Setting,'schedule_buffer_minutes')
    if not s:s=Setting(key='schedule_buffer_minutes',value=str(data.minutes));db.add(s)
    else:s.value=str(data.minutes)
    wf.audit(db,user,'settings.buffer',s.key,{'minutes':data.minutes});db.commit();return {'minutes':data.minutes}
