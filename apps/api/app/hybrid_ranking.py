"""Score eligible trips without inference. The model only selects verified explanations."""
from datetime import datetime
import json
import httpx

WEIGHTS = {
    'passenger': dict(gps=30, detour=25, route=20, capacity=15, wait=10),
    'cargo': dict(gps=20, detour=20, route=20, capacity=30, wait=10),
}
POLICY = 'fleetflow-weighted-v1'
PEER_MARGIN = 2
GPS_RANGE_M = 10000


def _relative(value, limit):
    return max(0, min(1, value / max(limit, 1e-9)))


def score(row, demand):
    s = row.get('spatial') or {}
    limits = s.get('policy') or {}
    weights = WEIGHTS[demand['kind']]
    distance = s.get('vehicle_to_pickup_m') if (s.get('gps') or {}).get('used') else None
    extra = s.get('added_duration_s')
    offsets = [s.get('pickup_offset_m'), s.get('dropoff_offset_m')]
    if s.get('route_stop'):
        offsets[1] = s['route_stop'].get('remaining_m')
    earliest = datetime.fromisoformat(demand['pickup_earliest'])
    window = (datetime.fromisoformat(demand['pickup_latest']) - earliest).total_seconds()
    eta = datetime.fromisoformat(s.get('pickup_eta') or row['pickup_at'])
    wait = max(0, (eta - earliest).total_seconds())
    if demand['kind'] == 'passenger':
        utilization = _relative(demand['seats'], row['min_seats'])
    else:
        compartment = row.get('compartment') or row
        ratios = [_relative(demand[k], min(row['min_'+k], compartment['min_'+k]))
                  for k in ('kg', 'm3') if demand[k] > 0]
        utilization = sum(ratios) / len(ratios) if ratios else 0
    metrics = {
        'gps': None if distance is None else 1 - _relative(distance, GPS_RANGE_M),
        'detour': None if extra is None else 1 - _relative(extra, limits.get('max_added_s', 600)),
        'route': None if None in offsets else 1 - _relative(max(offsets), limits.get('max_point_m', 2000)),
        'capacity': utilization,
        'wait': 1 - _relative(wait, window),
    }
    parts = {k: None if v is None else round(v * weights[k], 2) for k, v in metrics.items()}
    total = round(sum(x or 0 for x in parts.values()), 2)
    return dict(score=total, score_parts=parts, score_weights=weights,
                review_required=s.get('status') == 'review', wait_seconds=round(wait))


def rank(rows, demand):
    ranked = [{**r, **score(r, demand)} for r in rows if r.get('feasible', True)
              and (r.get('spatial') or {}).get('status') != 'rejected']
    ranked.sort(key=lambda r: (r['review_required'], -r['score'], r['wait_seconds'], r['trip_id']))
    groups = []
    for row in ranked:
        if not groups or groups[-1][0]['review_required'] != row['review_required'] or groups[-1][0]['score'] - row['score'] > PEER_MARGIN:
            groups.append([])
        groups[-1].append(row)
    for i, group in enumerate(groups, 1):
        for row in group:
            row.update(priority_group=i, equal_priority_count=len(group))
    return ranked


def facts(row):
    s = row.get('spatial') or {}
    parts = row['score_parts']
    info = {'wait': f"Thời gian chờ từ đầu khung đón khoảng {row['wait_seconds']/60:.0f} phút."}
    if parts['gps'] is not None:
        info['gps'] = f"Xe cách điểm đón khoảng {s['vehicle_to_pickup_m']/1000:.2f} km theo đường thẳng."
    if parts['detour'] is not None:
        info['detour'] = f"Thời gian phát sinh ước tính {s['added_duration_s']/60:.1f} phút."
    if parts['route'] is not None:
        info['route'] = f"Độ phù hợp tuyến đạt {parts['route']:g}/{row['score_weights']['route']} điểm."
    info['capacity'] = f"Mức tận dụng chỗ trống đạt {parts['capacity']:g}/{row['score_weights']['capacity']} điểm."
    return info


async def explain(row, base, model):
    # Let Qwen pick emphasis, never emit facts, identifiers or decisions from free text.
    verified = facts(row)
    schema = {'type':'object','properties':{'focus':{'type':'array','minItems':2,'maxItems':2,
              'items':{'type':'string','enum':list(verified)},'uniqueItems':True}},
              'required':['focus'],'additionalProperties':False}
    payload = {'model':model,'stream':False,'think':False,'keep_alive':-1,'format':schema,
               'options':{'temperature':0,'num_predict':48,'num_ctx':4096},
               'messages':[{'role':'system','content':'Choose the two distinct most informative factors explaining this transport score to a dispatcher. Prefer major strengths and meaningful trade-offs. Return only JSON focus keys.'},
                           {'role':'user','content':json.dumps({'points':row['score_parts'],'weights':row['score_weights']})}]}
    async with httpx.AsyncClient(timeout=15,trust_env=False) as client:
        res = await client.post(base+'/api/chat',json=payload)
        res.raise_for_status()
        body = res.json()
    if not body.get('done') or body.get('done_reason') == 'length':
        raise ValueError('Incomplete explanation')
    keys = json.loads(body['message']['content'])['focus']
    if not isinstance(keys,list) or len(keys)!=2 or len(set(keys))!=2 or any(k not in verified for k in keys):
        raise ValueError('Invalid explanation')
    return ' '.join(verified[k] for k in keys)
