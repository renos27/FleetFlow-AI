"""Validated road impact and local-model pickup suggestions for route changes."""
import asyncio,json
from datetime import datetime
import httpx
from fastapi import APIRouter,Depends,HTTPException
from pydantic import Field
from sqlalchemy.orm import Session
from .database import get_db
from .security import staff
from .models import RouteProposal,Trip,Location,TransportRequest,AuditLog
from .schemas import Input
from .maps import road_for
from . import workflows as wf,spatial_matching as spatial,ai_matching as ai

router=APIRouter(prefix='/api')

def capture(db,p):
    trip=wf.get_or_404(db,Trip,p.trip_id)
    ids={s['location_id'] for s in p.old_route+p.new_route}
    points={i:{'id':i,**{k:getattr(db.get(Location,i),k) for k in ('latitude','longitude','name','verified','passenger_allowed','cargo_allowed','service_conditions')}} for i in ids}
    requests=[]
    for a in trip.allocations:
        r=a.request
        if not r or a.status in ('cancelled','delivered') or a.dropoff_seq<=trip.current_seq:continue
        requests.append({'id':r.id,'version':r.version,'kind':r.kind,'pickup_id':r.pickup_id,'dropoff_id':r.dropoff_id,
          'pickup_address':r.pickup_address,'deadline':r.delivery_latest,'seats':r.seats,'kg':r.kg,'m3':r.m3,
          'owner_linked':bool(r.owner_id),'future':a.pickup_seq>trip.current_seq and a.status!='onboard'})
    capacity={r['id']:{s['location_id']:wf.route_load_errors(db,trip,p.new_route,{r['id']:s['location_id']},allow_missing=True) for s in p.new_route} for r in requests if r['future']}
    return {'active':trip.vehicle.status=='active' and trip.driver.active,'gps':spatial.gps_capture(db,trip),'trip_status':trip.status,'capacity':capacity,'proposal_id':p.id,'proposal_version':p.version,'trip_id':trip.id,'trip_version':trip.version,'revision':trip.route_revision,
      'current_seq':trip.current_seq,'old':p.old_route,'new':p.new_route,'points':points,'requests':requests,'policy':spatial.policy()}

def road_signature(s):return spatial.fingerprint({k:s[k] for k in ('trip_id','revision','old','new','points')})

async def evaluate(source):
    out={'proposal_id':source['proposal_id'],'proposal_version':source['proposal_version'],'trip_version':source['trip_version'],
         'snapshot_id':spatial.fingerprint(source),'status':'verified','warnings':[],'violations':[],'road_metrics':None,'requests':[],
         'ai_used':False,'ai_status':'not_needed','preview_only':True,'requires_customer_consent':True}
    points=source['points'];new={s['location_id']:s for s in source['new']}
    coords=lambda route:[[points[s['location_id']]['longitude'],points[s['location_id']]['latitude']] for s in route]
    roads={}
    if not source.get('active',True):out['violations'].append('Xe hoặc tài xế không hoạt động.')
    gps=source.get('gps');gps_progress=None
    out['gps']={k:v for k,v in (gps or {}).items() if k in ('observed_at','accuracy_m','usable','source','simulated')}
    if gps and gps.get('simulated'):out['warnings'].append('DỮ LIỆU MÔ PHỎNG; không dùng kết quả để khẳng định xe thật đang ở vị trí này.')
    if source.get('trip_status')=='in_progress' and not(gps and gps['usable']):out['warnings'].append('GPS chưa đủ mới/chính xác; xác minh vị trí xe trước khi duyệt đổi tuyến.')
    try:
        if any(None in point for route in (source['old'],source['new']) for point in coords(route)):raise ValueError('Missing coordinates')
        for label in ('old','new'):roads[label]=await road_for(coords(source[label]))
        a,b=roads['old'],roads['new']
        if gps and gps['usable']:
            (offset,progress,_),ambiguous=spatial.project(gps['coordinate'],b['geometry']['coordinates'])
            if not ambiguous and offset<=source['policy']['max_point_m']:gps_progress=progress
            else:out['warnings'].append('GPS không khớp rõ ràng nhánh tuyến mới; cần kiểm tra thực địa.')
        if len(b.get('legs',[]))!=len(source['new'])-1:raise ValueError('Missing road legs')
        out['road_metrics']={'old_distance_m':a['distance_m'],'new_distance_m':b['distance_m'],'delta_distance_m':round(b['distance_m']-a['distance_m']),
             'old_duration_s':a['duration_s'],'new_duration_s':b['duration_s'],'delta_duration_s':round(b['duration_s']-a['duration_s']),
             'basis':'OSRM driving; không gồm giao thông trực tiếp hoặc xác minh đường hợp pháp cho xe tải.'}
        if any(w.get('distance_m',0)>200 for road in roads.values() for w in road.get('waypoints',[])):out['warnings'].append('Có điểm cách đường ô tô trên 200 m; xác minh lối tiếp cận trước khi duyệt.')
        for left,right,leg in zip(source['new'],source['new'][1:],b['legs']):
            if left['seq']<=source['current_seq'] and right['seq']<=source['current_seq']:continue
            available=(datetime.fromisoformat(right['arrival'])-datetime.fromisoformat(left.get('departure') or left['arrival'])).total_seconds()
            if leg['duration_s']>available:out['violations'].append('Lịch tuyến mới không đủ thời gian lái xe giữa các điểm.')
    except (ValueError,KeyError,TypeError,httpx.HTTPError):
        out['road_metrics']=None
        out['violations'].append('Chưa đủ dữ liệu đường cũ/mới; tải lại dữ liệu đường trước khi duyệt tuyến.')
    # No invented roadside stop: consider only service points on the proposed route.
    for req in source['requests']:
        group={'request_id':req['id'],'request_version':req['version'],'future_pickup':req['future'],'candidates':[],'reasons':[]}
        drop=new.get(req['dropoff_id'])
        if not drop:out['violations'].append('Tuyến mới thiếu điểm trả của đơn đã nhận.');out['requests'].append(group);continue
        drop_point=points[req['dropoff_id']]
        if not drop_point['verified'] or not drop_point['passenger_allowed' if req['kind']=='passenger' else 'cargo_allowed']:
            out['violations'].append('Điểm trả/giao chưa được xác minh hoặc không cho phép phục vụ loại vận chuyển này.')
        if datetime.fromisoformat(drop['arrival'])>datetime.fromisoformat(req['deadline']):out['violations'].append('Tuyến mới vượt hạn trả/giao của đơn đã nhận.')
        if not req['future']:out['requests'].append(group);continue
        original=points[req['pickup_id']];address=req['pickup_address']
        origin=[address['longitude'],address['latitude']] if address else [original['longitude'],original['latitude']]
        for stop in source['new']:
            if not source['current_seq']<stop['seq']<drop['seq']:continue
            if source.get('capacity',{}).get(req['id'],{}).get(stop['location_id']):continue
            location=points[stop['location_id']]
            if not location['passenger_allowed' if req['kind']=='passenger' else 'cargo_allowed']:continue
            if not location['verified']:continue
            if not req['owner_linked'] and (stop['location_id']!=req['pickup_id'] or stop['arrival']!=next(s['arrival'] for s in source['old'] if s['location_id']==req['pickup_id'])):continue
            target=[location['longitude'],location['latitude']]
            if gps_progress is not None:
                (_,progress,_),ambiguous=spatial.project(target,roads['new']['geometry']['coordinates'])
                if not ambiguous and progress+max(30,gps['accuracy_m'])<gps_progress:continue
            warnings=[];meters=None;seconds=None
            if None in origin+target:continue
            elif spatial.distance(origin,target)>source['policy']['max_point_m']:continue
            else:
                try:
                    access=await road_for([origin,target]);meters=round(access['distance_m']);seconds=round(access['duration_s'])
                    if meters>source['policy']['max_point_m']:continue
                    if seconds>source['policy']['max_added_s']:continue
                    if any(w.get('distance_m',0)>200 for w in access.get('waypoints',[])):warnings.append('Cần kiểm tra lối tiếp cận ghim.')
                except (ValueError,KeyError,TypeError,httpx.HTTPError):continue
            if not location['verified']:warnings.append('Điểm chưa được điều phối xác minh điều kiện dừng đón/nhận.')
            if not address:warnings.append('Chưa có địa chỉ ghim của khách; khoảng cách dùng điểm dịch vụ cũ.')
            group['candidates'].append({'location_id':stop['location_id'],'name':location['name'],'arrival':stop['arrival'],
              'latitude':location['latitude'],'longitude':location['longitude'],'distance_m':meters,'access_duration_s':seconds,
              'verified':not warnings,'warnings':warnings,'service_conditions':location['service_conditions'],
              'reason':'Điểm trên phần tuyến mới chưa đi, trước điểm trả; cần khách đồng ý khi đổi điểm/giờ.'})
        group['candidates'].sort(key=lambda c:(not c['verified'],c['distance_m'] if c['distance_m'] is not None else float('inf')))
        group['candidates']=group['candidates'][:3]
        if not group['candidates']:group['reasons'].append('Không có điểm đón đạt phạm vi tiếp cận trên tuyến mới; điều chỉnh tuyến hoặc liên hệ khách.')
        out['requests'].append(group)
    out['status']='rejected' if out['violations'] else 'review' if out['warnings'] else 'verified'
    out['gps']['used']=gps_progress is not None
    return out

class PickupChoice(Input):
    request_id:str
    location_id:str
class PickupRanking(Input):
    choices:list[PickupChoice]=Field(default_factory=list,max_length=20)

async def rank(result):
    groups=[{'request_id':g['request_id'],'candidates':[{k:c[k] for k in ('location_id','distance_m','access_duration_s','verified')} for c in g['candidates']]} for g in result['requests'] if g['candidates']]
    if not groups or result['violations'] or not ai.enabled():return
    acquired=False
    try:
        await asyncio.wait_for(ai.SLOT.acquire(),timeout=.05);acquired=True
        base,model=ai.settings();schema=PickupRanking.model_json_schema()
        # The model must cover every affected order, not stop after the first.
        schema['properties']['choices'].update(minItems=len(groups),maxItems=len(groups))
        schema['$defs']['PickupChoice']['properties']['request_id']['enum']=[g['request_id'] for g in groups]
        schema['$defs']['PickupChoice']['properties']['location_id']['enum']=list(dict.fromkeys(c['location_id'] for g in groups for c in g['candidates']))
        payload={'model':model,'stream':False,'think':False,'format':schema,'options':{'temperature':0,'num_predict':1024,'num_ctx':8192},
          'messages':[{'role':'system','content':'Chỉ chọn một location_id có trong candidates cho mỗi request_id. Ưu tiên verified rồi ít distance_m/access_duration_s. Không tạo điểm mới, không duyệt tuyến, không thay khách xác nhận. Trả JSON choices, mỗi request_id xuất hiện đúng một lần.'},
                      {'role':'user','content':json.dumps({'required_choice_count':len(groups),'orders':groups,'instruction':'Trả đủ một lựa chọn cho TỪNG request_id trong orders; không bỏ sót và không lặp request_id.'},ensure_ascii=False)}]}
        async with httpx.AsyncClient(timeout=ai.timeout_seconds(),trust_env=False) as client:
            response=await asyncio.wait_for(client.post(base+'/api/chat',json=payload),timeout=ai.timeout_seconds());response.raise_for_status();body=response.json()
        if not body.get('done') or body.get('done_reason')=='length':raise ValueError('Incomplete generation')
        ranking=PickupRanking.model_validate_json(body['message']['content'])
        allowed={g['request_id']:{c['location_id'] for c in g['candidates']} for g in groups}
        if len(ranking.choices)!=len(groups) or len({c.request_id for c in ranking.choices})!=len(groups) or any(c.location_id not in allowed.get(c.request_id,set()) for c in ranking.choices):raise ValueError('Invalid pickup choice')
        chosen={c.request_id:c.location_id for c in ranking.choices}
        for group in result['requests']:
            if group['request_id'] in chosen:group['recommended_location_id']=chosen[group['request_id']]
        result.update(ai_used=True,ai_status='ranked',ai_model=model)
    except (httpx.HTTPError,ValueError,KeyError,TypeError,asyncio.TimeoutError):result['ai_status']='fallback'
    finally:
        if acquired:ai.SLOT.release()

@router.post('/route-proposals/{ident}/analysis')
async def analyse(ident:str,db:Session=Depends(get_db),user=Depends(staff)):
    p=wf.get_or_404(db,RouteProposal,ident)
    if p.status!='pending':raise HTTPException(409,'Chỉ phân tích đề nghị đang chờ duyệt.')
    source=capture(db,p);key=spatial.fingerprint(source);db.rollback()
    result=await evaluate(source);await rank(result)
    db.expire_all();p=wf.get_or_404(db,RouteProposal,ident)
    if p.status!='pending' or spatial.fingerprint(capture(db,p))!=key:raise HTTPException(409,'Tuyến hoặc đơn đã đổi. Phân tích lại.')
    safe={**result,'requests':[{**g,'candidates':[{k:v for k,v in c.items() if k not in ('latitude','longitude')} for c in g['candidates']]} for g in result['requests']]}
    result['analysis_id']=ai.record(db,user,'ai.reroute',p.id,safe,{'road_source':road_signature(source)})
    return result

async def approval(db,p,data):
    if not data.approve:return None
    source=capture(db,p);key=spatial.fingerprint(source);db.rollback()
    result=await evaluate(source)
    errors=list(result['violations']);warnings=list(result['warnings'])
    new={s['location_id']:s for s in source['new']};old={s['location_id']:s for s in source['old']}
    for group in result['requests']:
        if not group['future_pickup']:continue
        req=next(r for r in source['requests'] if r['id']==group['request_id'])
        target=data.pickup_changes.get(req['id'],req['pickup_id'])
        changed=target!=req['pickup_id'] or target not in new or new[target]['arrival']!=old[req['pickup_id']]['arrival']
        if not changed:continue
        candidate=next((c for c in group['candidates'] if c['location_id']==target),None)
        if not candidate:errors.append('Điểm thay thế không đạt giới hạn tiếp cận/thứ tự; điều chỉnh tuyến, không bỏ qua bằng duyệt thủ công.')
        elif not candidate['verified']:warnings.extend(candidate['warnings'])
    if errors:raise HTTPException(409,' '.join(dict.fromkeys(errors)))
    if warnings and not data.spatial_acknowledged:raise HTTPException(409,'Xác nhận đã kiểm tra đường đi/điều kiện điểm đón trước khi duyệt: '+' '.join(dict.fromkeys(warnings)))
    def guard(current):
        latest=capture(db,current)
        if spatial.fingerprint(latest)!=key:raise HTTPException(409,'Dữ liệu tuyến/đơn/điểm đã đổi khi kiểm tra. Phân tích lại.')
        if data.ai_analysis_id:
            row=db.get(AuditLog,data.ai_analysis_id)
            if not row or row.action!='ai.reroute' or row.entity_id!=current.id or row.details.get('result',{}).get('snapshot_id')!=key:raise HTTPException(409,'Lượt AI đổi tuyến đã hết hiệu lực.')
        return {'road_source':road_signature(source),'road_metrics':result['road_metrics'],'spatial_acknowledged':data.spatial_acknowledged,'ai_analysis_id':data.ai_analysis_id}
    return guard
