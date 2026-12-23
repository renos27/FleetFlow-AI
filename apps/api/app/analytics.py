"""Operational summaries from committed records, never inferred model claims."""
from sqlalchemy import select,func,case
from .models import AuditLog,RouteProposal

def summaries(db,trips,requests,date_from=None,date_to=None):
    aiq=select(AuditLog).where(AuditLog.action=='ai.match',AuditLog.entity_id.in_(select(requests.order_by(None).subquery().c.id)))
    routes=select(RouteProposal).where(RouteProposal.trip_id.in_(select(trips.order_by(None).subquery().c.id)))
    for boundary,operator in ((date_from,'ge'),(date_to,'le')):
        if boundary:
            a=func.date(AuditLog.created_at,'+7 hours');r=func.date(func.coalesce(RouteProposal.decided_at,RouteProposal.created_at),'+7 hours')
            aiq=aiq.where(a>=boundary if operator=='ge' else a<=boundary)
            routes=routes.where(r>=boundary if operator=='ge' else r<=boundary)
    aq=aiq.subquery()
    status=func.json_extract(aq.c.details,'$.result.ai_status')
    used=func.json_extract(aq.c.details,'$.result.ai_used')
    def count_if(condition):
        return func.count(case((condition,1)))
    total,ranked,legacy,fallback,empty,stale=db.execute(select(
        func.count(),count_if(status.in_(('scored','equal_priority')) | (used==1)),
        count_if(used==1),count_if(status.in_(('timeout','busy','unavailable','invalid_response'))),
        count_if(status=='no_candidates'),count_if(status=='stale')
    ).select_from(aq)).one()
    # Attribute each actual inference attempt to the selected parent analysis.
    # A retry can succeed after a failure without counting another ranking.
    outcome=func.json_extract(AuditLog.details,'$.result.outcome')
    explained,failed=db.execute(select(count_if(outcome=='success'),count_if(outcome.in_(('timeout','unavailable'))))
        .where(AuditLog.action=='ai.explain',AuditLog.entity_id.in_(select(aq.c.id)))).one()
    proposals=list(db.scalars(routes));counts={}
    for p in proposals:counts[p.status]=counts.get(p.status,0)+1
    measured=[p.approval_plan['road_metrics'] for p in proposals if p.status=='approved' and p.approval_plan.get('road_metrics')]
    return {'ai':{'analyses':total,'ranked':int(ranked),
                  'legacy_ranked':legacy,'fallback':fallback,'no_candidates':empty,'stale':stale,
                  'explained':explained,'explanation_errors':failed,
                  'basis':'Tính theo lượt phân tích trong kỳ. Mỗi lần gọi giải thích được tính riêng theo lượt phân tích gốc. Dữ liệu cũ chưa ghi lần gọi giải thích.'},
            'reroutes':{'total':len(proposals),'statuses':counts,'measured_approved':len(measured),
              'delta_distance_m':sum(m['delta_distance_m'] for m in measured) if measured else None,
              'delta_duration_s':sum(m['delta_duration_s'] for m in measured) if measured else None,
              'basis':'Tác động mô hình OSRM trên các tuyến đã kích hoạt trong kỳ; không phải giờ chạy thực tế/GPS. Tuyến theo ngày bắt đầu, quyết định theo ngày xử lý (giờ Việt Nam).'}}
