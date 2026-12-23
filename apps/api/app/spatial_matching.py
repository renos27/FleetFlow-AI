"""Road/GPS evidence for proposals and approval. Never moves a pin or books a seat.

Capacity stays reserved between service anchors: a precise stop outside that range
cannot be accepted through this adapter. OSRM driving is not live traffic or truck clearance.
"""
import asyncio,hashlib,json,math,os
from datetime import datetime,timedelta,timezone
from fastapi import HTTPException
from .models import VehiclePosition,TrackingSession,User,PickupChange,Location
from sqlalchemy import select
from .maps import road_for

def utc():return datetime.now(timezone.utc)
def date(value):
    d=datetime.fromisoformat(value)
    return d.replace(tzinfo=timezone.utc) if d.tzinfo is None else d

def policy():
    def number(name,default,low,high):
        try:return max(low,min(high,float(os.getenv(name,str(default)))))
        except ValueError:return default
    return {'max_point_m':number('MATCH_MAX_POINT_METERS',2000,0,20000),
            'max_added_s':number('MATCH_MAX_ADDED_SECONDS',600,0,3600),
            'gps_max_age_s':120,'gps_max_accuracy_m':200}

def gps_capture(db,trip):
    p=db.get(VehiclePosition,trip.id);gps=None
    if p:
        session=db.get(TrackingSession,p.session_hash)
        issuer=db.get(User,session.created_by) if session else None
        gps={'coordinate':[p.longitude,p.latitude],'accuracy_m':p.accuracy,'observed_at':p.observed_at,
             'source':p.source,'simulated':p.source=='simulation',
             'received_at':p.received_at,'session_hash':p.session_hash,
             'active':bool(session and not session.revoked and issuer and issuer.active and date(session.expires_at)>utc())}
        age=(utc()-date(p.observed_at)).total_seconds()
        gps['usable']=bool(gps['active'] and -30<=age<=120 and 0<p.accuracy<=200 and trip.status=='in_progress')
    return gps

def effective_pickup(db,req):
    change=db.scalar(select(PickupChange).where(PickupChange.request_id==req.id,PickupChange.status=='accepted').order_by(PickupChange.created_at.desc()))
    if change and change.new_pickup_id==req.pickup_id:
        point=db.get(Location,change.new_pickup_id)
        if point and point.latitude is not None and point.longitude is not None:return {'latitude':point.latitude,'longitude':point.longitude}
    return req.pickup_address

def capture(db,req,trip):
    """JSON-only snapshot; safe after releasing the database read transaction."""
    gps=gps_capture(db,trip)
    from .quick_booking import service_anchors
    pickup,dropoff,_=service_anchors(trip,req)
    stops=[{'seq':s.seq,'id':s.location_id,'point':[s.location.longitude,s.location.latitude],'arrival':s.arrival,'departure':s.departure,
            'verified':s.location.verified,'allowed':s.location.passenger_allowed if req.kind=='passenger' else s.location.cargo_allowed} for s in trip.stops]
    orders=[]
    for a in trip.allocations:
        if a.status in ('cancelled','delivered') or a.dropoff_seq<=trip.current_seq:continue
        r=a.request
        orders.append({'id':a.id,'pickup_seq':a.pickup_seq,'dropoff_seq':a.dropoff_seq,'status':a.status,
                       'pickup_address':effective_pickup(db,r) if r else None,'dropoff_address':(r.dropoff_address.get('route_stop') or r.dropoff_address) if r and r.dropoff_address else None,
                       'earliest':r.pickup_earliest if r else None,'latest':r.pickup_latest if r else None,
                       'deadline':r.delivery_latest if r else None})
    return {'trip_id':trip.id,'version':trip.version,'revision':trip.route_revision,'status':trip.status,'current_seq':trip.current_seq,
            'stops':stops,'orders':orders,'gps':gps,'policy':policy(),
            'request':{'id':req.id,'version':req.version,'status':req.status,'pickup_id':pickup.location_id if pickup else req.pickup_id,'dropoff_id':dropoff.location_id if dropoff else req.dropoff_id,
                       'pickup_address':effective_pickup(db,req),'dropoff_address':req.dropoff_address,
                       'earliest':req.pickup_earliest,'latest':req.pickup_latest,'deadline':req.delivery_latest}}

def fingerprint(source):
    def normalize(v):
        if isinstance(v,float) and v.is_integer():return int(v)
        if isinstance(v,dict):return {k:normalize(x) for k,x in v.items()}
        if isinstance(v,list):return [normalize(x) for x in v]
        return v
    return hashlib.sha256(json.dumps(normalize(source),sort_keys=True,separators=(',',':')).encode()).hexdigest()

def distance(a,b):
    lat=math.radians((a[1]+b[1])/2)
    return math.hypot(math.radians(a[0]-b[0])*math.cos(lat),math.radians(a[1]-b[1]))*6371000

def project(point,line):
    """Distance and progress on a polyline; detect ambiguous repeated route sections."""
    hits=[];progress=0
    for a,b in zip(line,line[1:]):
        length=distance(a,b)
        if not length:continue
        xscale=math.cos(math.radians(point[1]))
        ax=(a[0]-point[0])*xscale;ay=a[1]-point[1]
        dx=(b[0]-a[0])*xscale;dy=b[1]-a[1]
        t=max(0,min(1,-(ax*dx+ay*dy)/(dx*dx+dy*dy)))
        hit=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]
        hits.append((distance(point,hit),progress+t*length,hit))
        progress+=length
    if not hits:raise ValueError('Empty road')
    best=min(hits)
    ambiguous=any(abs(h[1]-best[1])>500 and h[0]<=best[0]+30 for h in hits)
    return best,ambiguous

async def assess(source):
    p=source['policy'];r=source['request'];gps=source['gps'];stops=source['stops']
    out={'status':'review','warnings':[],'reasons':[],'policy':p,'provider':'OSRM / OpenStreetMap','profile':'driving',
         'gps':{k:v for k,v in (gps or {}).items() if k in ('accuracy_m','observed_at','usable','source','simulated')},
         'pickup_offset_m':None,'dropoff_offset_m':None,'added_duration_s':None,'pickup_eta':None,'dropoff_eta':None}
    if gps and gps.get('usable') and r['pickup_address']:
        out['vehicle_to_pickup_m']=round(distance(gps['coordinate'],[r['pickup_address']['longitude'],r['pickup_address']['latitude']]))
    if not(r['pickup_address'] or r['dropoff_address'] or gps):
        out['status']='not_requested';return out
    def reject(message):out['reasons'].append(message)
    def warn(message):
        if message not in out['warnings']:out['warnings'].append(message)
    if gps and gps.get('simulated'):warn('DỮ LIỆU MÔ PHỎNG: vị trí dùng để thử phần mềm, không phải GPS của xe thật.')
    if not (r['pickup_address'] and r['dropoff_address']):warn('Chưa có đủ ghim đón và trả; kiểm tra điểm còn thiếu với khách.')
    if source['status']=='in_progress' and not(gps and gps['usable']):warn('GPS thiếu, quá 2 phút, sai số trên 200 m hoặc đã dừng chia sẻ; chưa xác nhận được xe đã đi tới đâu.')
    if any(None in s['point'] for s in stops):
        warn('Tuyến thiếu tọa độ điểm dừng; chưa tính được đường đi.');return out
    try:
        road=await road_for([s['point'] for s in stops]);line=road['geometry']['coordinates']
        anchors=[]
        for s in stops:
            (offset,progress,_),ambiguous=project(s['point'],line)
            if offset>200 or ambiguous:warn('Hình học tuyến có điểm neo xa đường hoặc lặp/đan tuyến; cần kiểm tra thứ tự thực tế.')
            anchors.append(progress)
        if any(b<a for a,b in zip(anchors,anchors[1:])):raise ValueError('Non-monotonic route')
        by_id={s['id']:i for i,s in enumerate(stops)}
        left,right=by_id[r['pickup_id']],by_id[r['dropoff_id']]
        if any(not stops[i].get('allowed',True) for i in (left,right)):reject('Điểm dừng không cho phép phục vụ loại vận chuyển này.')
        if any(not stops[i].get('verified',True) for i in (left,right)):warn('Điểm dịch vụ chưa được xác minh điều kiện dừng đón/nhận; điều phối cần kiểm tra thực địa.')
        events=[{'point':s['point'],'progress':anchors[i],'anchor':i,'key':f'stop-{i}'} for i,s in enumerate(stops)]
        origin_progress=0;origin=stops[0]['point'];has_live=bool(gps and gps['usable'])
        if has_live:
            (offset,origin_progress,_),ambiguous=project(gps['coordinate'],line)
            if ambiguous or offset>p['max_point_m'] or origin_progress+gps['accuracy_m']<max([anchors[i] for i,s in enumerate(stops) if s['seq']<=source['current_seq']] or [0]):
                warn('GPS không khớp rõ ràng với phần tuyến đang chạy; cần xác minh tuyến.');has_live=False
            else:origin=gps['coordinate']
        if source['status']=='in_progress' and not has_live:
            idx=max([i for i,s in enumerate(stops) if s['seq']<=source['current_seq']] or [0])
            origin=stops[idx]['point'];origin_progress=anchors[idx]
        out['gps']['used']=has_live
        def stop_event(address,anchor,key):
            point=[address['longitude'],address['latitude']] if address else stops[anchor]['point']
            (offset,progress,_),ambiguous=project(point,line)
            if ambiguous:warn('Ghim nằm gần nhiều đoạn tuyến; điều phối cần xác định nhánh đón/trả.')
            if offset>p['max_point_m']:reject(f"Điểm đón/trả lệch tuyến vượt mức cho phép {p['max_point_m']/1000:g} km mỗi điểm.")
            return {'point':point,'progress':progress,'key':key,'offset':offset,'projection':project(point,line)[0][2]}
        # Existing committed door stops participate in both baseline and proposal.
        for order in source['orders']:
            for side,seq in [('pickup',order['pickup_seq']),('dropoff',order['dropoff_seq'])]:
                if side=='pickup' and (order['status']=='onboard' or seq<=source['current_seq']):continue
                idx=next(i for i,s in enumerate(stops) if s['seq']==seq)
                e=stop_event(order[side+'_address'],idx,order['id']+'-'+side)
                if e['progress']+1<origin_progress:
                    warn('Có điểm phục vụ của đơn đã nhận nằm sau GPS hiện tại; cần xác minh đã đón/trả.');continue
                e['order']=order;e['side']=side;events.append(e)
        pickup=stop_event(r['pickup_address'],left,'new-pickup');drop=stop_event(r['dropoff_address'],right,'new-dropoff')
        if (r['dropoff_address'] or {}).get('route_dropoff'):
            if drop['progress'] <= pickup['progress'] + 1:
                reject('Không có điểm xuống phù hợp sau điểm đón.')
            lon,lat = drop['projection']
            out['route_stop'] = {'longitude':lon,'latitude':lat,'remaining_m':round(drop['offset'])}
            drop['point'] = drop['projection']
            drop['offset'] = 0
            warn('Kiểm tra nơi dừng được phép và lối đi tiếp cho khách trước khi duyệt.')
        out.update(pickup_offset_m=round(pickup['offset']),dropoff_offset_m=round(drop['offset']))
        # No reservation beyond the selected half-open service-anchor interval.
        if pickup['progress']+1<anchors[left] or drop['progress']>anchors[right]+1:
            reject('Ghim nằm ngoài chặng đã chọn; đổi điểm neo/chặng để kiểm tra đúng sức chứa và cước.')
        if pickup['progress']>drop['progress']:reject('Thứ tự ghim đón/trả ngược chiều tuyến.')
        if has_live and pickup['progress']+max(30,gps['accuracy_m'])<origin_progress:reject('GPS cho thấy xe đã đi qua vị trí đón.')
        if out['reasons']:out['status']='rejected';return out
        # Cross-track proximity alone cannot prove a bridge/one-way road is reachable.
        for e in (pickup,drop):
            if e['offset']<1:continue
            connector=await road_for([e['projection'],e['point'],e['projection']])
            if len(connector.get('legs',[]))!=2:raise ValueError('Missing connector legs')
            e['offset']=max(x['distance_m'] for x in connector['legs'])
            if e['offset']>p['max_point_m']:reject('Đường tiếp cận điểm đón/trả vượt giới hạn lệch tuyến mỗi điểm.')
        out.update(pickup_offset_m=round(pickup['offset']),dropoff_offset_m=round(drop['offset']))
        if out['reasons']:out['status']='rejected';return out
        events=[e for e in events if e['progress']>=origin_progress-1]
        events.sort(key=lambda e:(e['progress'],0 if 'anchor' in e else 1))
        proposal=sorted(events+[pickup,drop],key=lambda e:(e['progress'],0 if e['key']=='new-pickup' else 1))
        baseline=await road_for([origin]+[e['point'] for e in events])
        revised=await road_for([origin]+[e['point'] for e in proposal])
        for path,ev in ((baseline,events),(revised,proposal)):
            if len(path.get('legs',[]))!=len(ev) or len(path.get('waypoints',[]))!=len(ev)+1:raise ValueError('Missing route legs')
            # OSRM may snap an address across a river or onto an inaccessible road.
            if any(w['distance_m']>200 for w in path['waypoints']):warn('Đường ô tô cách ghim trên 200 m; cần xác minh lối tiếp cận.')
        added=max(0,revised['duration_s']-baseline['duration_s'])
        out['added_distance_m']=round(max(0,revised['distance_m']-baseline['distance_m']))
        # Preserve schedule waits and existing pickup windows/deadlines.
        start=utc() if has_live else max(utc(),date(stops[0]['arrival']))
        def timetable(path,ev,is_new):
            clock=start;times={}
            for leg,e in zip(path['legs'],ev):
                clock+=timedelta(seconds=leg['duration_s'])
                if 'anchor' in e:clock=max(clock,date(stops[e['anchor']]['arrival']))
                if e.get('side')=='pickup' and e['order']['earliest']:clock=max(clock,date(e['order']['earliest']))
                if e['key']=='new-pickup':clock=max(clock,date(r['earliest']),date(stops[left]['arrival']))
                times[e['key']]=clock
                if 'anchor' in e and stops[e['anchor']].get('departure'):clock=max(clock,date(stops[e['anchor']]['departure']))
            return times,clock
        old_times,old_end=timetable(baseline,events,False);new_times,new_end=timetable(revised,proposal,True)
        added=max(added,(new_end-old_end).total_seconds())
        out['added_duration_s']=round(added)
        if added>p['max_added_s']:reject(f"Thời gian tăng thêm vượt {p['max_added_s']/60:g} phút cho yêu cầu ghép.")
        # Without reliable live GPS, road ETA is deliberately not claimed as current.
        if source['status']=='planned' or has_live:
            out['pickup_eta']=new_times['new-pickup'].isoformat();out['dropoff_eta']=new_times['new-dropoff'].isoformat()
            if new_times['new-pickup']>date(r['latest']):reject('Không kịp khung giờ đón theo đường đi và vị trí hiện tại.')
            if new_times['new-dropoff']>date(r['deadline']):reject('Không kịp hạn trả/giao theo đường đi.')
            for e in events:
                order=e.get('order')
                if not order:continue
                deadline=order['latest'] if e['side']=='pickup' else order['deadline']
                if deadline and new_times[e['key']]>date(deadline):reject('Chèn điểm làm lỡ cam kết của đơn đã nhận.')
        else:warn('Chỉ ước lượng phần đường tăng thêm; chưa có ETA từ vị trí hiện tại.')
        out['status']='rejected' if out['reasons'] else 'review' if out['warnings'] else 'verified'
    except (ValueError,KeyError,TypeError,IndexError,OverflowError):
        warn('Chưa lấy đủ dữ liệu đường đi để kiểm chứng ghim và thời gian; kiểm tra thủ công trước khi duyệt.')
    if out['reasons']:out['status']='rejected'
    return out

async def enrich(data,possible,rejected,sources):
    facts={c['trip_id']:c for c in data['validated_candidates']}
    for c in list(possible):
        source=sources.get(c['trip_id'])
        if not source:continue
        result=await assess(source);c['spatial']=result
        if result['status']=='rejected':
            possible.remove(c);rejected.append({**c,'feasible':False,'reasons':c['reasons']+result['reasons']})
        elif c['trip_id'] in facts:
            facts[c['trip_id']]['spatial']=result
            if result['status']=='review' and 'address_review' not in facts[c['trip_id']]['allowed_reason_codes']:facts[c['trip_id']]['allowed_reason_codes'].append('address_review')
    possible.sort(key=lambda c:(c.get('spatial',{}).get('status')=='review',c.get('spatial',{}).get('added_duration_s') or 0,c.get('spatial',{}).get('vehicle_to_pickup_m',float('inf')),c['pickup_at']))
    data['validated_candidates']=[facts[c['trip_id']] for c in possible if c['trip_id'] in facts]

async def approval(db,req,trip,ack):
    if not(req.pickup_address or req.dropoff_address or db.get(VehiclePosition,trip.id)):return None
    source=capture(db,req,trip);expected=fingerprint(source)
    db.rollback()
    result=await assess(source)
    if result['status']=='rejected':raise HTTPException(409,' '.join(result['reasons']))
    if (req.dropoff_address or {}).get('route_dropoff') and not result.get('route_stop'):
        raise HTTPException(409,'Chưa xác định được điểm xuống trên tuyến. Hãy phân tích lại.')
    if result['status']=='review' and not ack:raise HTTPException(409,'Cần xác nhận đã kiểm tra ghim/GPS và khả năng đón trả: '+' '.join(result['warnings']))
    def guard(current_req,current_trip):
        if fingerprint(capture(db,current_req,current_trip))!=expected:
            raise HTTPException(409,'GPS, địa chỉ hoặc lịch xe đã đổi khi kiểm tra đường đi. Phân tích và duyệt lại.')
        return {'status':result['status'],'acknowledged':ack,'snapshot':expected,'route_stop':result.get('route_stop'),'added_duration_s':result['added_duration_s'],'pickup_eta':result.get('pickup_eta'),'dropoff_eta':result.get('dropoff_eta')}
    return guard
