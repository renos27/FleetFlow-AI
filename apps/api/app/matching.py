from datetime import datetime
from .models import Trip, TransportRequest

def segments(trip: Trip):
    result = []
    for left, right in zip(trip.stops, trip.stops[1:]):
        active = [a for a in trip.allocations if a.status != 'cancelled' and a.pickup_seq <= left.seq < a.dropoff_seq]
        result.append({'from': left.location.name, 'to': right.location.name, 'seq': left.seq,
                       'seats': trip.seats - sum(a.seats for a in active),
                       'kg': round(trip.kg - sum(a.kg for a in active), 3),
                       'm3': round(trip.m3 - sum(a.m3 for a in active), 3)})
    return result

def evaluate(trip: Trip, request: TransportRequest):
    reasons = []
    request_simulated=bool(request.code and request.code.startswith('SIM-'))
    trip_simulated=trip.code.startswith('SIM-')
    if request.id!='lookup' and request_simulated!=trip_simulated:reasons.append('Không ghép chéo dữ liệu mô phỏng với xe hoặc đơn thật')
    from sqlalchemy.orm import object_session
    from sqlalchemy import select
    from .models import RouteProposal
    db=object_session(trip)
    if db and db.scalar(select(RouteProposal.id).where(RouteProposal.trip_id==trip.id,RouteProposal.status.in_(['awaiting_customer','needs_contact']))):
        reasons.append('Chuyến tạm dừng nhận thêm đơn trong khi xử lý xác nhận đổi tuyến')
    from .quick_booking import service_anchors
    pickup, dropoff, automatic = service_anchors(trip, request)
    if trip.vehicle.kind != request.kind: reasons.append('Sai loại xe')
    if trip.status not in ('planned', 'in_progress'): reasons.append('Chuyến không còn nhận đơn')
    if trip.vehicle.status != 'active' or not trip.driver.active: reasons.append('Xe hoặc tài xế không hoạt động')
    selected = []
    if not pickup or not dropoff or pickup.seq >= dropoff.seq:
        reasons.append('Không có điểm đón/trả đúng thứ tự trên tuyến')
    else:
        for stop in (pickup,dropoff):
            allowed=stop.location.passenger_allowed if request.kind=='passenger' else stop.location.cargo_allowed
            if not allowed:reasons.append('Điểm '+stop.location.name+' không cho phép đón/trả loại vận chuyển này')
            if not stop.location.verified:reasons.append('Điểm '+stop.location.name+' chưa được xác nhận khả thi; xác minh danh mục điểm trước khi sử dụng')
        if pickup.seq < trip.current_seq or (pickup.seq == trip.current_seq and not automatic): reasons.append('Chuyến đã qua hoặc đóng nhận tại điểm đón')
        pickup_time = datetime.fromisoformat(automatic['pickup_at'] if automatic else pickup.arrival)
        if not datetime.fromisoformat(request.pickup_earliest) <= pickup_time <= datetime.fromisoformat(request.pickup_latest):
            reasons.append('Ngoài khung giờ đón')
        if datetime.fromisoformat(automatic['dropoff_at'] if automatic else dropoff.arrival) > datetime.fromisoformat(request.delivery_latest):
            reasons.append('Đến sau hạn trả')
        selected = [s for s in segments(trip) if pickup.seq <= s['seq'] < dropoff.seq]
        if trip.vehicle.kind == request.kind and selected:
            if request.kind == 'passenger' and min(s['seats'] for s in selected) < request.seats:
                reasons.append('Không đủ ghế trên ít nhất một chặng')
            if request.kind == 'cargo':
                if min(s['kg'] for s in selected) < request.kg: reasons.append('Không đủ tải trọng (kg)')
                if min(s['m3'] for s in selected) < request.m3: reasons.append('Không đủ thể tích (m³)')
    if request.kind == 'cargo' and trip.vehicle.kind == 'cargo':
        reasons.extend(cargo_reasons(trip, request, pickup.seq if pickup else None, dropoff.seq if dropoff else None))
    compartment=None
    if trip.vehicle.kind=='cargo' and trip.vehicle.compartments and pickup and dropoff:
        options,_=compartment_options(trip,request,pickup.seq,dropoff.seq)
        compartment=options[0] if options else None
    return {'compartment':compartment,'trip_id': trip.id, 'trip_code': trip.code, 'plate': trip.vehicle.plate, 'kind': trip.vehicle.kind,
            'driver': trip.driver.name, 'feasible': not reasons, 'reasons': reasons,
            'route_revision':trip.route_revision,'trip_status':trip.status,
            'service_warnings':['Điểm '+s.location.name+' chưa được xác minh điều kiện phục vụ' for s in (pickup,dropoff) if s and not s.location.verified],
            'pickup_anchor_id':pickup.location_id if pickup else None,'dropoff_anchor_id':dropoff.location_id if dropoff else None,
            'pickup_at': automatic['pickup_at'] if automatic else pickup.arrival if pickup else None,
            'dropoff_at': automatic['dropoff_at'] if automatic else dropoff.arrival if dropoff else None, 'trip_version': trip.version,
            'min_seats': min((s['seats'] for s in selected), default=0),
            'min_kg': min((s['kg'] for s in selected), default=0),
            'min_m3': min((s['m3'] for s in selected), default=0), 'segments': selected}


def legacy_cargo_reasons(trip, request, pickup_seq, dropoff_seq):
    reasons = []
    vehicle = trip.vehicle
    if 'fragile' in request.goods and 'fragile' not in vehicle.features:
        reasons.append('Xe chưa có trang bị bảo vệ hàng dễ vỡ')
    if 'ventilated' in request.goods and 'ventilated' not in vehicle.features:
        reasons.append('Xe chưa có trang bị thông gió theo yêu cầu hàng')
    controlled = request.min_temp is not None
    if controlled:
        if 'frozen' not in vehicle.features or vehicle.min_temp is None or vehicle.max_temp is None:
            reasons.append('Xe chưa có khoang kiểm soát nhiệt độ')
        elif max(request.min_temp, vehicle.min_temp) > min(request.max_temp, vehicle.max_temp):
            reasons.append('Dải nhiệt độ xe không đáp ứng yêu cầu hàng')
    if pickup_seq is None or dropoff_seq is None: return reasons
    # Check each overlapping segment, not cargo that occupies a different section of the route.
    for seq in range(pickup_seq, dropoff_seq):
        others = [a for a in trip.allocations if a.status != 'cancelled' and a.request_id != request.id and a.pickup_seq <= seq < a.dropoff_seq]
        known = [a.request for a in others if a.request is not None]
        if controlled and any(a.request is None or a.request.min_temp is None for a in others):
            reasons.append('Hàng cùng khoang chưa xác nhận điều kiện nhiệt độ; cần điều phối kiểm tra trước')
        elif not controlled and any(r.min_temp is not None for r in known):
            reasons.append('Khoang đang chở hàng cần kiểm soát nhiệt độ; yêu cầu này chưa khai báo dải bảo quản')
        if controlled:
            lower = max([request.min_temp] + [r.min_temp for r in known if r.min_temp is not None])
            upper = min([request.max_temp] + [r.max_temp for r in known if r.max_temp is not None])
            if lower > upper: reasons.append('Dải nhiệt độ xung đột với hàng cùng khoang trên chặng')
    return list(dict.fromkeys(reasons))


def compartment_options(trip,request,left,right,required=None):
    from sqlalchemy.orm import object_session
    from sqlalchemy import select
    from .models import CargoRule
    db=getattr(trip,'_matching_db',None) or object_session(trip);rules=list(db.scalars(select(CargoRule))) if db else []
    options=[];failures=[]
    for c in trip.vehicle.compartments:
        if required and c.id!=required:continue
        reasons=[]
        for f,label in [('fragile','bảo vệ hàng dễ vỡ'),('ventilated','thông gió')]:
            if f in request.goods and f not in c.features:reasons.append('Khoang thiếu '+label)
        if request.min_temp is not None and ('frozen' not in c.features or c.min_temp is None or max(c.min_temp,request.min_temp)>min(c.max_temp,request.max_temp)):reasons.append('Khoang không đáp ứng dải nhiệt độ')
        min_kg,min_m3=c.kg,c.m3
        for seq in range(left,right):
            others=[a for a in trip.allocations if a.status!='cancelled' and a.request_id!=request.id and a.pickup_seq<=seq<a.dropoff_seq and a.compartment_id in (None,c.id)]
            min_kg=min(min_kg,c.kg-sum(a.kg for a in others));min_m3=min(min_m3,c.m3-sum(a.m3 for a in others))
            if min_kg+1e-8<request.kg or min_m3+1e-8<request.m3:reasons.append('Khoang thiếu đồng thời khả năng kg/m³ trên một chặng')
            known=[a.request for a in others if a.request]
            if request.min_temp is not None:
                if any(not a.request or a.request.min_temp is None for a in others):reasons.append('Hàng cùng khoang chưa xác nhận điều kiện nhiệt độ')
                low=max([request.min_temp]+[r.min_temp for r in known if r.min_temp is not None]);high=min([request.max_temp]+[r.max_temp for r in known if r.max_temp is not None])
                if low>high:reasons.append('Dải nhiệt độ xung đột với hàng cùng khoang trên chặng')
            elif any(r.min_temp is not None for r in known):reasons.append('Hàng cùng khoang yêu cầu nhiệt độ, cần khai báo dải bảo quản')
            for rule in rules:
                if not rule.allowed and any((rule.goods_a in request.goods and rule.goods_b in r.goods) or (rule.goods_b in request.goods and rule.goods_a in r.goods) for r in known):reasons.append('Không được xếp chung: '+rule.reason)
        if reasons:failures.extend(c.name+': '+r for r in dict.fromkeys(reasons))
        else:options.append({'id':c.id,'name':c.name,'min_kg':round(min_kg,3),'min_m3':round(min_m3,3)})
    return sorted(options,key=lambda c:(c['min_m3'],c['name'])),list(dict.fromkeys(failures))

def cargo_reasons(trip,request,pickup_seq,dropoff_seq):
    if not trip.vehicle.compartments or pickup_seq is None or dropoff_seq is None:return legacy_cargo_reasons(trip,request,pickup_seq,dropoff_seq)
    own=next((a for a in trip.allocations if a.request_id==request.id and a.status!='cancelled'),None)
    options,reasons=compartment_options(trip,request,pickup_seq,dropoff_seq,own.compartment_id if own else None)
    return [] if options else reasons or ['Chưa có khoang phù hợp']
