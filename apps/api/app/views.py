from sqlalchemy import select, false
from sqlalchemy.orm import selectinload, joinedload
from .models import Allocation, Location, PickupChange, RouteProposal, TransportRequest, Trip, User
from .matching import segments
from .workflows import route_snapshot

def user_view(user):
    data={k:getattr(user,k) for k in ('id','name','username','role','driver_id','contact')}
    if user.role=='driver' and user.driver_id:
        from sqlalchemy.orm import object_session
        from .models import Driver
        db=object_session(user);driver=db.get(Driver,user.driver_id) if db else None
        data['driver_profile']={k:getattr(driver,k) for k in ('id','name','phone','active')} if driver else None
    return data

def vehicle_view(v):
    return {k:getattr(v,k) for k in ('id','plate','name','kind','seats','kg','m3','status','features','min_temp','max_temp')}

def location_view(l,public=False):
    if public:return {k:getattr(l,k) for k in ('id','code','name','latitude','longitude','address','passenger_allowed','cargo_allowed')}
    return {k:getattr(l,k) for k in ('id','code','name','latitude','longitude','address','coordinate_source','verified','service_conditions','passenger_allowed','cargo_allowed')}

def request_view(db,r):
    data={k:getattr(r,k) for k in ('id','code','kind','contact_name','pickup_id','dropoff_id','pickup_earliest','pickup_latest','delivery_latest','seats','kg','m3','status','version','note','created_at','owner_id','goods','min_temp','max_temp','decision_note')}
    data.update(pickup=r.pickup.name,dropoff=r.dropoff.name,allocation=None,pickup_change=None)
    from .models import Setting
    import json,time
    cancellation=db.get(Setting,'cancellation:'+r.id)
    booking=db.get(Setting,'booking:'+r.id)
    data['booking']=json.loads(booking.value) if booking else None
    data['cancellation_request']=json.loads(cancellation.value) if cancellation else None
    state=db.get(Setting,'ai.state:'+r.id)
    value=json.loads(state.value) if state else {'phase':'pending'}
    if value.get('phase')=='awaiting_ai' and time.time()-value.get('started_epoch',0)>120:value={**value,'phase':'needs_retry'}
    data['ai_state']={k:v for k,v in value.items() if k in ('phase','analysis_id','updated_at','status')}
    from .addresses import PROVINCES
    for key in ('pickup_address','dropoff_address'):
        value=getattr(r,key)
        if value:
            p=PROVINCES.get(value.get('province_code'),{})
            ward=next((w['name'] for w in p.get('wards',[]) if w['code']==value.get('ward_code')),'')
            data[key]={**value,'display':', '.join(v for v in [value['street'],ward,p.get('name','')] if v)}
        else:data[key]=None
    a=db.scalar(select(Allocation).where(Allocation.request_id==r.id,Allocation.status!='cancelled'))
    if not a and data.get('dropoff_address'):
        data['dropoff_address'].pop('route_stop',None)
    if a:
        trip=db.get(Trip,a.trip_id);actor=db.get(User,a.approved_by) if a.approved_by else None
        data['allocation']={'id':a.id,'trip_id':a.trip_id,'trip_code':trip.code,'plate':trip.vehicle.plate,'approved_by':actor.name if actor else None,'created_at':a.created_at,'pickup_seq':a.pickup_seq,'dropoff_seq':a.dropoff_seq,'compartment_id':a.compartment_id}
    change=db.scalar(select(PickupChange).where(PickupChange.request_id==r.id).order_by(PickupChange.created_at.desc()))
    if change:
        data['pickup_change']={k:getattr(change,k) for k in ('id','version','status','old_pickup_id','old_earliest','old_latest','new_pickup_id','new_time','created_at','decided_at')}
        data['pickup_change'].update(old_pickup=db.get(Location,change.old_pickup_id).name,new_pickup=db.get(Location,change.new_pickup_id).name)
        point=db.get(Location,change.new_pickup_id)
        data['pickup_change']['new_point']=location_view(point)
    return data

def trip_view(t):
    return {'id':t.id,'code':t.code,'status':t.status,'version':t.version,'route_revision':t.route_revision,'current_seq':t.current_seq,
            'vehicle':vehicle_view(t.vehicle),'driver_id':t.driver_id,'driver':t.driver.name,'updated_at':t.updated_at,'stops':[{**s,'id':t.stops[i].id} for i,s in enumerate(route_snapshot(t))], 'segments':segments(t)}

def proposal_view(db,p):
    from datetime import datetime
    trip=db.get(Trip,p.trip_id);actor=db.get(User,p.decided_by) if p.decided_by else None
    data={k:getattr(p,k) for k in ('id','trip_id','reason','old_route','new_route','base_revision','status','version','created_at','decided_at','decision_note')}
    data.update(trip_code=trip.code,driver=trip.driver.name,trip_version=trip.version,decided_by=actor.name if actor else None,affected_requests=[])
    data['incident']=p.approval_plan.get('incident')
    new={s['location_id']:s for s in p.new_route}
    old={s['location_id']:s for s in p.old_route}
    data['schedule_minutes']={'old':round((datetime.fromisoformat(p.old_route[-1]['arrival'])-datetime.fromisoformat(p.old_route[0]['arrival'])).total_seconds()/60),'new':round((datetime.fromisoformat(p.new_route[-1]['arrival'])-datetime.fromisoformat(p.new_route[0]['arrival'])).total_seconds()/60),'basis':'Theo giờ điểm dừng được khai báo; chưa tính từ dịch vụ bản đồ.'}
    for a in trip.allocations:
        r=a.request
        if a.status=='cancelled' or a.dropoff_seq<=trip.current_seq or not r: continue
        data['affected_requests'].append({'id':r.id,'code':r.code,'contact_name':r.contact_name,'pickup_id':r.pickup_id,'pickup':r.pickup.name,'dropoff_id':r.dropoff_id,'dropoff':r.dropoff.name,'owner_linked':r.owner_id is not None,'pickup_removed':r.pickup_id not in new,'future_pickup':a.pickup_seq>trip.current_seq and a.status not in ('onboard','delivered')})
        target=new.get(r.dropoff_id)
        data['affected_requests'][-1].update(old_dropoff_time=old.get(r.dropoff_id,{}).get('arrival'),new_dropoff_time=target['arrival'] if target else None,deadline=r.delivery_latest,within_deadline=bool(target and datetime.fromisoformat(target['arrival'])<=datetime.fromisoformat(r.delivery_latest)),pickup_changed=r.pickup_id not in new or new[r.pickup_id]['arrival']!=old.get(r.pickup_id,{}).get('arrival'))
    return data

def request_query(user):
    query=select(TransportRequest).order_by(TransportRequest.created_at.desc(),TransportRequest.id)
    if user.role=='admin':query=query.where(false())
    if user.role=='customer': query=query.where(TransportRequest.owner_id==user.id)
    elif user.role=='driver': query=query.join(Allocation,Allocation.request_id==TransportRequest.id).join(Trip,Allocation.trip_id==Trip.id).where(Trip.driver_id==user.driver_id,Allocation.status!='cancelled')
    return query.options(joinedload(TransportRequest.pickup),joinedload(TransportRequest.dropoff))

def trip_query(user=None,*,journal=False):
    query=select(Trip).order_by(Trip.code)
    if user is None:return query.options(*trip_options(journal=journal))
    if user.role=='admin':query=query.where(false())
    if user.role=='driver': query=query.where(Trip.driver_id==user.driver_id)
    elif user.role=='customer':
        from .models import Invoice,PaymentReceipt
        review=select(PaymentReceipt.id).where(PaymentReceipt.invoice_id==Invoice.id,PaymentReceipt.status.in_(['review_cancelled','review_assignment'])).exists()
        query=query.join(Allocation,Allocation.trip_id==Trip.id).join(TransportRequest,Allocation.request_id==TransportRequest.id).join(Invoice,Invoice.request_id==TransportRequest.id).where(TransportRequest.owner_id==user.id,Allocation.status!='cancelled',TransportRequest.status.notin_(['cancelled','rejected','expired']),Invoice.status=='paid',Invoice.paid_amount>=Invoice.amount,Invoice.fare_snapshot['trip_id'].as_string()==Trip.id,~review).distinct()
    return query.options(*trip_options(journal=journal))

def proposal_query(user):
    query=select(RouteProposal).order_by(RouteProposal.created_at.desc())
    if user.role in ('customer','admin'):query=query.where(false())
    if user.role=='driver': query=query.where(RouteProposal.driver_user_id==user.id)
    return query

def trip_options(*,journal=False):
    from .models import Vehicle,TripStop
    if journal:return (joinedload(Trip.vehicle),joinedload(Trip.driver),selectinload(Trip.stops).joinedload(TripStop.location),selectinload(Trip.allocations))
    return (joinedload(Trip.vehicle).selectinload(Vehicle.compartments),joinedload(Trip.driver),
            selectinload(Trip.stops).joinedload(TripStop.location),selectinload(Trip.allocations).joinedload(Allocation.request))

def scoped_requests(db,user):return list(db.scalars(request_query(user)))
def scoped_trips(db,user):return list(db.scalars(trip_query(user)))
def scoped_proposals(db,user):return list(db.scalars(proposal_query(user)))
