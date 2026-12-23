"""Transactional operational workflows. No LLM or routing-provider calls."""
from datetime import datetime, timezone
from fastapi import HTTPException
from sqlalchemy import select, text, update
from .models import (Allocation, AuditLog, Driver, Location, PickupChange, RouteProposal,
                     RouteVersion, TransportRequest, Trip, TripProgress, TripStop, User, Vehicle, now)
from .matching import evaluate, cargo_reasons
from .models import Notification, AssignmentHistory, Setting

def write_lock(db):
    # current_user may already have read in this session. Start a fresh write transaction.
    # SQLite serializes writers before the validation read; PostgreSQL uses CAS below.
    db.rollback()
    if db.bind.dialect.name == 'sqlite': db.execute(text('BEGIN IMMEDIATE'))

def require_version(entity, version):
    if entity.version != version: raise HTTPException(409, 'Dữ liệu đã thay đổi. Tải lại và kiểm tra trước khi xác nhận.')

def bump(db, entity, version):
    cls = type(entity)
    values = {'version': version+1}
    if cls is Trip: values['updated_at'] = now()
    result = db.execute(update(cls).where(cls.id == entity.id, cls.version == version).values(**values).execution_options(synchronize_session=False))
    if result.rowcount != 1: raise HTTPException(409, 'Có người vừa cập nhật dữ liệu. Tải lại để xem kết quả mới.')
    db.expire(entity)

def audit(db, user, action, entity_id, details=None):
    details=dict(details or {})
    from .models import RouteProposal
    for cls,label in ((TransportRequest,'request_version'),(Trip,'trip_version'),(RouteProposal,'proposal_version')):
        entity=db.get(cls,entity_id)
        if entity is not None:details.setdefault(label,entity.version)
    related_trip=db.get(Trip,details.get('trip_id')) if details.get('trip_id') else db.get(Trip,entity_id)
    if related_trip:
        details.setdefault('trip_version',related_trip.version);details.setdefault('route_revision',related_trip.route_revision)
    db.add(AuditLog(actor_id=user.id, action=action, entity_id=entity_id, details=details or {}))
    req=db.get(TransportRequest,entity_id)
    proposal=db.get(RouteProposal,entity_id) if action.startswith('route.') else None
    recipients=set()
    if req and req.owner_id:recipients.add(req.owner_id)
    if req:
        a=db.scalar(select(Allocation).where(Allocation.request_id==req.id))
        if a:
            driver=db.scalar(select(User).where(User.driver_id==db.get(Trip,a.trip_id).driver_id))
            if driver:recipients.add(driver.id)
    if proposal:
        recipients.add(proposal.driver_user_id)
        recipients.update(db.scalars(select(User.id).where(User.role.in_(['dispatcher','manager']),User.active==True)))
    labels={'request.assign':'Đã phân công chuyến','request.reject':'Yêu cầu chưa được chấp thuận','request.unassign':'Đang xếp lại chuyến','request.cancel':'Đã hủy yêu cầu','pickup.accept':'Đã xác nhận điểm đón','pickup.decline':'Cần xử lý lại điểm đón','route.propose':'Có đề nghị đổi tuyến','route.approve':'Đã xử lý đề nghị đổi tuyến','route.reject':'Đề nghị đổi tuyến bị từ chối'}
    message=f'{req.code if req else "Đề nghị tuyến"}: {labels.get(action,"Thông tin đã cập nhật")}.'
    if req:
        allocation=db.scalar(select(Allocation).where(Allocation.request_id==req.id))
        if allocation:message+=f' Chuyến {db.get(Trip,allocation.trip_id).code}.'
        message+=f' {db.get(Location,req.pickup_id).name} → {db.get(Location,req.dropoff_id).name}; đón {req.pickup_earliest}–{req.pickup_latest}.'
    for ident in recipients:
        if ident!=user.id:db.add(Notification(user_id=ident,title=labels.get(action,'Cập nhật vận chuyển'),message=message,entity_id=entity_id))

def archive_assignment(db,allocation):
    db.add(AssignmentHistory(request_id=allocation.request_id,trip_id=allocation.trip_id,snapshot={k:getattr(allocation,k) for k in ('id','pickup_seq','dropoff_seq','seats','kg','m3','status','approved_by','created_at','compartment_id')}))

def get_or_404(db, cls, ident):
    item = db.get(cls, ident)
    if item is None: raise HTTPException(404, 'Không tìm thấy dữ liệu.')
    return item

def can_see_trip(user, trip):
    return user.role in ('dispatcher','manager') or (user.role == 'driver' and user.driver_id == trip.driver_id)

def can_see_request(db, user, req):
    if user.role in ('dispatcher','manager'): return True
    if user.role == 'customer': return req.owner_id == user.id
    if user.role == 'driver':
        allocation = db.scalar(select(Allocation).where(Allocation.request_id == req.id, Allocation.status != 'cancelled'))
        return allocation is not None and db.get(Trip, allocation.trip_id).driver_id == user.driver_id
    return False

def route_snapshot(trip):
    return [{'location_id':s.location_id,'name':s.location.name,'seq':s.seq,'arrival':s.arrival,**({'departure':s.departure} if s.departure else {})} for s in trip.stops]

def protected_seq(trip):
    return max([trip.current_seq]+[a.dropoff_seq if a.status=='delivered' else a.pickup_seq for a in trip.allocations if a.status in ('onboard','delivered')])

def validate_stops(db, inputs):
    ids = [s.location_id for s in inputs]
    if len(set(ids)) != len(ids): raise HTTPException(422, 'Một tuyến không được lặp lại điểm dừng.')
    if any((a.departure or a.arrival)>=b.arrival for a,b in zip(inputs,inputs[1:])):raise HTTPException(422,'Giờ rời điểm trước phải sớm hơn giờ đến điểm sau.')
    result = []
    for seq, stop in enumerate(inputs,1):
        loc = db.get(Location, stop.location_id)
        if not loc: raise HTTPException(422, 'Có điểm dừng không tồn tại.')
        result.append({'location_id':loc.id, 'name':loc.name, 'seq':seq, 'arrival':stop.arrival.isoformat()})
        if stop.departure:result[-1]['departure']=stop.departure.isoformat()
    return result

def no_schedule_overlap(db, vehicle_id, driver_id, route, exclude=None):
    start,end=datetime.fromisoformat(route[0]['arrival']),datetime.fromisoformat(route[-1].get('departure') or route[-1]['arrival'])
    from datetime import timedelta
    setting=db.get(Setting,'schedule_buffer_minutes');buffer=timedelta(minutes=int(setting.value) if setting else 0)
    for trip in db.scalars(select(Trip).where(Trip.status != 'cancelled')):
        if trip.id == exclude or (trip.vehicle_id != vehicle_id and trip.driver_id != driver_id) or not trip.stops: continue
        a,b = datetime.fromisoformat(trip.stops[0].arrival), datetime.fromisoformat(trip.stops[-1].departure or trip.stops[-1].arrival)
        if start < b+buffer and a < end+buffer: raise HTTPException(409, f'Xe hoặc tài xế bị trùng lịch với {trip.code} (kể cả thời gian đệm).')

def create_trip(db, user, data):
    write_lock(db)
    vehicle=get_or_404(db,Vehicle,data.vehicle_id); driver=get_or_404(db,Driver,data.driver_id)
    if vehicle.status != 'active' or not driver.active: raise HTTPException(422, 'Xe hoặc tài xế chưa hoạt động.')
    if getattr(data,'ready_only',False) and db.scalar(select(Trip.id).where(
        Trip.vehicle_id==vehicle.id, Trip.status.in_(['planned','in_progress']))):
        raise HTTPException(409, 'Xe đã có lịch. Hãy chọn xe khác trong đội xe.')
    route=validate_stops(db,data.stops)
    no_schedule_overlap(db,vehicle.id,driver.id,route)
    trip=Trip(code=data.code.upper(),vehicle_id=vehicle.id,driver_id=driver.id,seats=vehicle.seats,kg=vehicle.kg,m3=vehicle.m3)
    trip.stops=[TripStop(location_id=s['location_id'],seq=s['seq'],arrival=s['arrival'],departure=s.get('departure')) for s in route]
    db.add(trip);db.flush()
    db.add(RouteVersion(trip_id=trip.id,revision=1,route=route,actor_id=user.id))
    audit(db,user,'trip.create',trip.id);db.commit();return trip

def assign_request(db, user, request_id, data, spatial_guard=None):
    write_lock(db)
    req=get_or_404(db,TransportRequest,request_id);trip=get_or_404(db,Trip,data.trip_id)
    require_version(req,data.request_version);require_version(trip,data.trip_version)
    from .waiting import overdue
    if overdue(db, req): raise HTTPException(409, 'Đã hết giờ đón. Khách cần đặt lại.')
    if req.status != 'pending': raise HTTPException(409, 'Yêu cầu không còn ở trạng thái chờ điều phối.')
    result=evaluate(trip,req)
    if not result['feasible']: raise HTTPException(409, '. '.join(result['reasons']))
    analysis_id=getattr(data,'ai_analysis_id',None)
    if analysis_id:
        analysis=db.get(AuditLog,analysis_id)
        evidence=analysis.details.get('result',{}) if analysis else {}
        if not analysis or analysis.action!='ai.match' or analysis.entity_id!=req.id or evidence.get('request_version')!=req.version:
            raise HTTPException(409,'Lượt phân tích AI không còn phù hợp với yêu cầu. Phân tích lại.')
        candidate=next((c for c in evidence.get('candidates',[]) if c['trip_id']==trip.id and c['trip_version']==trip.version),None)
        if not candidate and not data.manual:raise HTTPException(409,'Chuyến hoặc phiên bản không thuộc đề xuất AI đã chọn.')
    spatial_evidence=spatial_guard(req,trip) if spatial_guard else None
    bump(db,trip,data.trip_version);bump(db,req,data.request_version)
    stops={s.location_id:s.seq for s in trip.stops}
    if req.pickup_address and req.pickup_address.get('booking_mode')=='quick':
        if (req.dropoff_address or {}).get('route_dropoff'):
            stop = (spatial_evidence or {}).get('route_stop')
            if not stop:
                raise HTTPException(409,'Cần kiểm tra điểm xuống trước khi ghép.')
            req.dropoff_address = {**req.dropoff_address, 'route_stop':stop}
        req.pickup_id=result['pickup_anchor_id'];req.dropoff_id=result['dropoff_anchor_id']
        import json
        booking=db.get(Setting,'booking:'+req.id)
        if booking:
            booking.value=json.dumps({**json.loads(booking.value),'pickup_time':(spatial_evidence or {}).get('pickup_eta') or result['pickup_at'],'route_revision':trip.route_revision})
    allocation=db.scalar(select(Allocation).where(Allocation.request_id==req.id))
    if allocation is None: allocation=Allocation(request_id=req.id);db.add(allocation)
    else:archive_assignment(db,allocation)
    allocation.trip_id=trip.id;allocation.pickup_seq=stops[req.pickup_id];allocation.dropoff_seq=stops[req.dropoff_id]
    allocation.seats=req.seats;allocation.kg=req.kg;allocation.m3=req.m3;allocation.status='assigned';allocation.approved_by=user.id;allocation.created_at=now()
    allocation.compartment_id=result.get('compartment',{}).get('id') if result.get('compartment') else None
    req.status='assigned';req.decision_note=data.note
    audit(db,user,'request.assign',req.id,{'trip_id':trip.id,'route_revision':trip.route_revision,'note':data.note,'manual':data.manual,'request_version':req.version,'trip_version':trip.version,'compartment_id':allocation.compartment_id,'spatial':spatial_evidence,'ai_analysis_id':analysis_id})
    db.commit();return req

def reject_request(db,user,request_id,data):
    write_lock(db);req=get_or_404(db,TransportRequest,request_id);require_version(req,data.request_version)
    if req.status!='pending': raise HTTPException(409,'Chỉ từ chối yêu cầu đang chờ.')
    bump(db,req,data.request_version);req.status='rejected';req.decision_note=data.note
    audit(db,user,'request.reject',req.id,{'note':data.note});db.commit();return req

def unassign_request(db,user,request_id,data):
    write_lock(db);req=get_or_404(db,TransportRequest,request_id);require_version(req,data.request_version)
    allocation=db.scalar(select(Allocation).where(Allocation.request_id==req.id, Allocation.status!='cancelled'))
    if allocation is None: raise HTTPException(409,'Yêu cầu không có phân công để gỡ.')
    trip=db.get(Trip,allocation.trip_id)
    if allocation.status in ('onboard','delivered') or allocation.pickup_seq<=trip.current_seq: raise HTTPException(409,'Đơn đã đón/nhận hoặc đóng nhận; không thể gỡ như đơn chưa đón.')
    bump(db,trip,trip.version);bump(db,req,data.request_version)
    archive_assignment(db,allocation);allocation.status='cancelled';req.status='pending';req.decision_note=data.note
    cancellation=db.get(Setting,'cancellation:'+req.id)
    if cancellation:
        import json
        value=json.loads(cancellation.value)
        if value.get('status')=='pending':cancellation.value=json.dumps({**value,'status':'superseded','decision_note':'Đã gỡ phân công để xử lý lại: '+data.note})
    for change in db.scalars(select(PickupChange).where(PickupChange.request_id==req.id,PickupChange.status.in_(['pending','declined']))):
        change.status='superseded';change.version+=1
    audit(db,user,'request.unassign',req.id,{'trip_id':trip.id,'note':data.note});db.commit();return req

def propose_route(db,user,trip_id,data):
    write_lock(db);trip=get_or_404(db,Trip,trip_id)
    if trip.driver_id!=user.driver_id: raise HTTPException(403,'Bạn chỉ được đề nghị đổi tuyến chuyến được giao.')
    require_version(trip,data.trip_version)
    if trip.status not in ('planned','in_progress'): raise HTTPException(409,'Chuyến đã đóng, không thể đổi tuyến.')
    if db.scalar(select(RouteProposal.id).where(RouteProposal.trip_id==trip.id,RouteProposal.status=='pending')): raise HTTPException(409,'Chuyến đang có đề nghị chờ duyệt.')
    if db.scalar(select(PickupChange.id).join(Allocation,Allocation.request_id==PickupChange.request_id).where(Allocation.trip_id==trip.id,Allocation.status!='cancelled',PickupChange.status.in_(['pending','declined']))):
        raise HTTPException(409,'Cần xử lý các xác nhận điểm đón đang chờ trước khi đề nghị tuyến khác.')
    route=validate_stops(db,data.stops);old=route_snapshot(trip)
    if old==route: raise HTTPException(422,'Tuyến đề nghị chưa có thay đổi.')
    if len(route)<=trip.current_seq: raise HTTPException(422,'Tuyến mới phải có chặng phía trước xe.')
    if any(a['location_id']!=b['location_id'] or datetime.fromisoformat(a['arrival'])!=datetime.fromisoformat(b['arrival']) or a.get('departure')!=b.get('departure') for a,b in zip(old[:protected_seq(trip)],route[:protected_seq(trip)])):
        raise HTTPException(422,'Không thay đổi điểm và thời gian xe đã đi qua hoặc đóng nhận.')
    proposal=RouteProposal(trip_id=trip.id,driver_user_id=user.id,reason=data.reason,old_route=old,new_route=route,base_revision=trip.route_revision,
      approval_plan={'incident':{'segment':data.incident_segment,'observed_at':data.incident_observed_at.isoformat(),'reported_by':user.id,'source':'driver_report'}})
    db.add(proposal);db.flush();audit(db,user,'route.propose',proposal.id,{'trip_id':trip.id});db.commit();return proposal

def route_load_errors(db,trip,route,changes,allow_missing=False):
    """Evaluate proposed half-open ranges without mutating persisted allocations."""
    from types import SimpleNamespace
    from .matching import cargo_reasons
    old={s.seq:s.location_id for s in trip.stops};new={s['location_id']:s['seq'] for s in route};allocations=[];errors=[]
    for a in trip.allocations:
        if a.status=='cancelled' or a.dropoff_seq<=trip.current_seq:continue
        left=changes.get(a.request_id,old[a.pickup_seq]) if a.pickup_seq>trip.current_seq and a.status!='onboard' else old[a.pickup_seq]
        right=old[a.dropoff_seq]
        if left not in new and allow_missing and a.request_id:left=route[min(trip.current_seq,len(route)-1)]['location_id']
        if left not in new or right not in new:errors.append('Tuyến thiếu điểm phục vụ đơn đã nhận.');continue
        if new[left]>=new[right]:errors.append('Điểm đón phải trước điểm trả.');continue
        allocations.append(SimpleNamespace(**{k:getattr(a,k) for k in ('request_id','request','status','seats','kg','m3','compartment_id')},pickup_seq=new[left],dropoff_seq=new[right]))
    proxy=SimpleNamespace(vehicle=trip.vehicle,allocations=allocations,_matching_db=db)
    for seq in range(1,len(route)):
        active=[a for a in allocations if a.pickup_seq<=seq<a.dropoff_seq]
        if any(sum(getattr(a,k) for a in active)>getattr(trip,k)+1e-8 for k in ('seats','kg','m3')):errors.append('Điểm đón mới gây quá sức chứa trên chặng.')
    if trip.vehicle.kind=='cargo':
        for a in allocations:
            if a.request:errors.extend(cargo_reasons(proxy,a.request,a.pickup_seq,a.dropoff_seq))
    return list(dict.fromkeys(errors))

def decide_route(db,user,proposal_id,data,consents_ready=False,spatial_guard=None):
    if not consents_ready:write_lock(db)
    proposal=get_or_404(db,RouteProposal,proposal_id);trip=get_or_404(db,Trip,proposal.trip_id)
    require_version(proposal,data.proposal_version);require_version(trip,data.trip_version)
    if proposal.status!=('awaiting_customer' if consents_ready else 'pending'): raise HTTPException(409,'Đề nghị đã được xử lý. Một người duyệt là đủ.')
    if proposal.base_revision!=trip.route_revision: raise HTTPException(409,'Tuyến gốc đã thay đổi; tài xế cần gửi lại đề nghị.')
    if trip.status not in ('planned','in_progress'):raise HTTPException(409,'Chuyến đã đóng; không kích hoạt tuyến mới.')
    if trip.vehicle.status!='active' or not trip.driver.active:raise HTTPException(409,'Xe hoặc tài xế không hoạt động; cần xử lý trước khi đổi tuyến.')
    if data.approve:
        if spatial_guard:proposal.approval_plan={**proposal.approval_plan,**spatial_guard(proposal)}
        if not proposal.approval_plan.get('road_metrics'):
            raise HTTPException(409,'Thiếu bằng chứng kiểm tra đường đi. Điều phối cần phân tích và duyệt lại tuyến.')
        if consents_ready and proposal.approval_plan.get('road_source'):
            from .reroute_ai import road_signature,capture
            if road_signature(capture(db,proposal))!=proposal.approval_plan['road_source']:raise HTTPException(409,'Tọa độ/điều kiện điểm đã đổi. Điều phối phải xét lại tuyến trước khi kích hoạt.')
        errors=route_load_errors(db,trip,proposal.new_route,data.pickup_changes)
        if errors:raise HTTPException(409,' '.join(errors))
    if data.approve and not consents_ready:
        new={s['location_id']:s for s in proposal.new_route};old={s['seq']:s for s in proposal.old_route};changes=[]
        no_schedule_overlap(db,trip.vehicle_id,trip.driver_id,proposal.new_route,exclude=trip.id)
        for a in trip.allocations:
            if a.status=='cancelled' or a.dropoff_seq<=trip.current_seq:continue
            left_old=old[a.pickup_seq];right_old=old[a.dropoff_seq]
            target=data.pickup_changes.get(a.request_id,left_old['location_id']) if a.pickup_seq>trip.current_seq and a.status not in ('onboard','delivered') else left_old['location_id']
            if target not in new or right_old['location_id'] not in new:raise HTTPException(422,'Giữ điểm trả và chọn đủ điểm đón thay thế trước khi duyệt.')
            if new[target]['seq']>=new[right_old['location_id']]['seq']:raise HTTPException(422,'Điểm đón phải trước điểm trả.')
            changed=a.pickup_seq>trip.current_seq and a.status not in ('onboard','delivered') and (target!=left_old['location_id'] or datetime.fromisoformat(new[target]['arrival'])!=datetime.fromisoformat(left_old['arrival']))
            if a.request and datetime.fromisoformat(new[right_old['location_id']]['arrival'])>datetime.fromisoformat(a.request.delivery_latest):raise HTTPException(422,'Tuyến mới vượt hạn giao/trả của đơn đã nhận.')
            if changed:
                if not a.request or not a.request.owner_id:raise HTTPException(422,'Đơn chưa liên kết khách hàng phải giữ nguyên điểm và giờ đón.')
                if new[target]['seq']<=trip.current_seq:raise HTTPException(422,'Điểm đón thay thế phải ở phần chưa đi.')
                changes.append((a.request,target,new[target]['arrival']))
        if changes:
            bump(db,proposal,proposal.version);bump(db,trip,trip.version)
            proposal.status='awaiting_customer';proposal.decided_by=user.id;proposal.decided_at=now();proposal.decision_note=data.note;proposal.approval_plan={**proposal.approval_plan,'pickup_changes':data.pickup_changes}
            for req,pickup,time in changes:
                db.add(PickupChange(request_id=req.id,proposal_id=proposal.id,old_pickup_id=req.pickup_id,old_earliest=req.pickup_earliest,old_latest=req.pickup_latest,new_pickup_id=pickup,new_time=time))
                bump(db,req,req.version);req.status='pickup_pending';audit(db,user,'pickup.propose',req.id,{'proposal_id':proposal.id})
            audit(db,user,'route.approve',proposal.id,{'trip_id':trip.id,'activation':'waiting_for_customer','note':data.note});db.commit();return proposal
    bump(db,trip,data.trip_version);bump(db,proposal,data.proposal_version)
    if data.approve:
        route=proposal.new_route;new={s['location_id']:s for s in route};old={s['seq']:s for s in proposal.old_route}
        no_schedule_overlap(db,trip.vehicle_id,trip.driver_id,route,exclude=trip.id)
        # Also protect progress made after the driver submitted this proposal.
        if len(route)<=trip.current_seq or any(a['location_id']!=b['location_id'] or a['arrival']!=b['arrival'] or a.get('departure')!=b.get('departure') for a,b in zip(route_snapshot(trip)[:protected_seq(trip)],route[:protected_seq(trip)])):
            raise HTTPException(409,'Tiến độ xe đã thay đổi; tuyến mới không còn giữ nguyên phần đã đi.')
        allocations=[a for a in trip.allocations if a.status!='cancelled']
        for allocation in allocations:
            if allocation.dropoff_seq<=trip.current_seq: continue
            pickup_old=old[allocation.pickup_seq];drop_old=old[allocation.dropoff_seq]
            if drop_old['location_id'] not in new: raise HTTPException(422,'Cần giữ điểm trả của mọi đơn đã phân công.')
            pickup_id=data.pickup_changes.get(allocation.request_id,pickup_old['location_id']) if allocation.pickup_seq>trip.current_seq and allocation.status not in ('onboard','delivered') else pickup_old['location_id']
            if pickup_id not in new: raise HTTPException(422,'Chọn điểm đón thay thế cho các đơn có điểm đón bị bỏ.')
            left,right=new[pickup_id],new[drop_old['location_id']]
            if left['seq']>=right['seq'] or (allocation.pickup_seq>trip.current_seq and left['seq']<=trip.current_seq): raise HTTPException(422,'Điểm đón thay thế phải phía trước xe và trước điểm trả.')
            time_changed=datetime.fromisoformat(left['arrival'])!=datetime.fromisoformat(pickup_old['arrival'])
            changed=allocation.pickup_seq>trip.current_seq and allocation.status not in ('onboard','delivered') and (pickup_id!=pickup_old['location_id'] or time_changed)
            req=allocation.request
            if changed and (req is None or req.owner_id is None): raise HTTPException(422,'Có đơn cũ chưa liên kết khách hàng; phải giữ điểm và giờ đón đã cam kết của đơn đó.')
            if req is not None and datetime.fromisoformat(right['arrival'])>datetime.fromisoformat(req.delivery_latest): raise HTTPException(422,f'Tuyến mới vượt hạn trả của {req.code}.')
            allocation.pickup_seq=left['seq'];allocation.dropoff_seq=right['seq']
            if changed:
                if consents_ready:
                    bump(db,req,req.version);req.pickup_id=pickup_id;req.pickup_earliest=left['arrival'];req.pickup_latest=left['arrival'];req.status='assigned'
                else:raise HTTPException(409,'Cần khách xác nhận trước khi kích hoạt tuyến.')
        if not db.scalar(select(RouteVersion.id).where(RouteVersion.trip_id==trip.id,RouteVersion.revision==trip.route_revision)):
            db.add(RouteVersion(trip_id=trip.id,revision=trip.route_revision,route=proposal.old_route))
        # Delete old stops before adding replacements so route sequence uniqueness is maintained.
        trip.stops.clear();db.flush()
        trip.stops=[TripStop(location_id=s['location_id'],seq=s['seq'],arrival=s['arrival'],departure=s.get('departure')) for s in route]
        trip.route_revision+=1
        db.add(RouteVersion(trip_id=trip.id,revision=trip.route_revision,route=route,proposal_id=proposal.id,actor_id=user.id))
        db.flush()
        from .matching import segments
        if any(min(s['seats'],s['kg'],s['m3']) < -0.000001 for s in segments(trip)): raise HTTPException(409,'Tuyến mới gây quá sức chứa do các chặng chồng nhau.')
        for a in allocations:
            if a.request and trip.vehicle.kind=='cargo' and cargo_reasons(trip,a.request,a.pickup_seq,a.dropoff_seq):
                raise HTTPException(409,'Tuyến mới gây xung đột điều kiện hàng hóa giữa các chặng.')
    proposal.status='approved' if data.approve else 'rejected';proposal.decided_by=user.id;proposal.decided_at=now();proposal.decision_note=data.note
    audit(db,user,'route.approve' if data.approve else 'route.reject',proposal.id,{'trip_id':trip.id,'note':data.note,'ai_analysis_id':proposal.approval_plan.get('ai_analysis_id'),'road_metrics':proposal.approval_plan.get('road_metrics')})
    db.commit();return proposal

def decide_pickup(db,user,change_id,data):
    write_lock(db);change=get_or_404(db,PickupChange,change_id);req=get_or_404(db,TransportRequest,change.request_id)
    if user.role!='customer' or req.owner_id!=user.id: raise HTTPException(403,'Chỉ khách sở hữu yêu cầu được xác nhận điểm đón.')
    require_version(change,data.change_version);require_version(req,data.request_version)
    if data.accept:
        proposal=db.get(RouteProposal,change.proposal_id);trip=db.get(Trip,proposal.trip_id)
        if trip.status=='in_progress' and datetime.fromisoformat(change.new_time)<datetime.now(timezone.utc):raise HTTPException(409,'Giờ hẹn mới đã qua; điều phối cần lập phương án và xin xác nhận lại.')
    if change.status!='pending' or req.status!='pickup_pending': raise HTTPException(409,'Xác nhận này đã được xử lý.')
    bump(db,change,data.change_version);bump(db,req,data.request_version)
    if data.accept:
        change.status='accepted';req.status='pickup_pending'
    else: req.status='needs_contact';change.status='declined'
    change.decided_by=user.id;change.decided_at=now()
    audit(db,user,'pickup.accept' if data.accept else 'pickup.decline',req.id,{'change_id':change.id})
    proposal=get_or_404(db,RouteProposal,change.proposal_id)
    if proposal.status!='awaiting_customer':raise HTTPException(409,'Đề nghị tuyến không còn chờ xác nhận.')
    if not data.accept:proposal.status='needs_contact';bump(db,proposal,proposal.version)
    elif all(c.status=='accepted' for c in db.scalars(select(PickupChange).where(PickupChange.proposal_id==proposal.id))):
        from types import SimpleNamespace
        trip=get_or_404(db,Trip,proposal.trip_id);approver=get_or_404(db,User,proposal.decided_by)
        decide_route(db,approver,proposal.id,SimpleNamespace(proposal_version=proposal.version,trip_version=trip.version,approve=True,note=proposal.decision_note,pickup_changes=proposal.approval_plan.get('pickup_changes',{})),consents_ready=True)
    db.commit();return req

def update_progress(db,user,trip_id,data,event=None):
    write_lock(db);trip=get_or_404(db,Trip,trip_id)
    if user.role=='driver' and user.driver_id!=trip.driver_id: raise HTTPException(403,'Không phải chuyến được giao cho bạn.')
    require_version(trip,data.trip_version)
    if event:
        arrived=db.scalar(select(TripProgress).where(TripProgress.trip_id==trip.id,TripProgress.seq==data.current_seq,TripProgress.status=='arrived').order_by(TripProgress.created_at.desc()))
        if not arrived:raise HTTPException(409,'Ghi nhận giờ đến trước khi rời điểm.')
        if datetime.fromisoformat(event.observed_at.isoformat() if event.observed_at else now())<datetime.fromisoformat(arrived.observed_at or arrived.created_at):raise HTTPException(409,'Giờ rời không được trước giờ đến thực tế.')
    if trip.status not in ('planned','in_progress') or data.current_seq<trip.current_seq or data.current_seq>len(trip.stops): raise HTTPException(409,'Tiến độ không hợp lệ hoặc chuyến đã đóng.')
    if data.status=='completed' and data.current_seq!=trip.stops[-1].seq: raise HTTPException(422,'Chỉ hoàn tất ở điểm cuối tuyến.')
    for a in trip.allocations:
        if a.status!='cancelled' and a.request and a.request.status in ('pickup_pending','needs_contact') and data.current_seq>=a.pickup_seq:
            raise HTTPException(409,'Cần giải quyết xác nhận điểm đón trước khi đóng nhận tại điểm đó.')
        if a.status!='cancelled' and a.request:
            if a.request.status=='assigned' and data.current_seq>=a.pickup_seq:raise HTTPException(409,'Ghi nhận đã đón/nhận từng đơn trước khi đóng điểm đón.')
            if a.request.status=='in_transit' and data.current_seq>=a.dropoff_seq:raise HTTPException(409,'Ghi nhận đã trả/giao từng đơn trước khi đóng điểm trả.')
    bump(db,trip,data.trip_version);trip.current_seq=data.current_seq;trip.status=data.status
    db.add(TripProgress(trip_id=trip.id,actor_id=user.id,seq=data.current_seq,status='departed' if event else data.status,note=data.note,observed_at=(event.observed_at.isoformat() if event.observed_at else now()) if event else None))
    audit(db,user,'trip.departure' if event else 'trip.progress',trip.id,{'seq':data.current_seq,'status':data.status,'note':data.note,**({'observed_at':event.observed_at.isoformat() if event.observed_at else now(),'entered_on_behalf':user.role=='dispatcher'} if event else {})});db.commit();return trip

def stop_event(db,user,trip_id,data):
    from types import SimpleNamespace
    write_lock(db);trip=get_or_404(db,Trip,trip_id);require_version(trip,data.trip_version)
    if user.role=='driver' and user.driver_id!=trip.driver_id:raise HTTPException(403,'Không phải chuyến được giao.')
    if trip.status not in ('planned','in_progress') or data.seq!=trip.current_seq+1 or data.seq>len(trip.stops):raise HTTPException(409,'Ghi nhận đúng điểm kế tiếp trên tuyến đang chạy.')
    if data.event=='departure':
        return update_progress(db,user,trip_id,SimpleNamespace(trip_version=data.trip_version,current_seq=data.seq,status='completed' if data.seq==len(trip.stops) else 'in_progress',note=data.note),event=data)
    if db.scalar(select(TripProgress.id).where(TripProgress.trip_id==trip.id,TripProgress.seq==data.seq,TripProgress.status=='arrived')):raise HTTPException(409,'Điểm này đã ghi nhận giờ đến.')
    observed=data.observed_at.isoformat() if data.observed_at else now()
    previous=db.scalar(select(TripProgress).where(TripProgress.trip_id==trip.id).order_by(TripProgress.created_at.desc()))
    if previous and datetime.fromisoformat(observed)<datetime.fromisoformat(previous.observed_at or previous.created_at):raise HTTPException(409,'Giờ đến không trước sự kiện thực tế đã ghi.')
    bump(db,trip,data.trip_version);trip.status='in_progress'
    db.add(TripProgress(trip_id=trip.id,actor_id=user.id,seq=data.seq,status='arrived',observed_at=observed,note=data.note))
    audit(db,user,'trip.arrival',trip.id,{'seq':data.seq,'observed_at':observed,'entered_on_behalf':user.role=='dispatcher','note':data.note});db.commit();return trip
