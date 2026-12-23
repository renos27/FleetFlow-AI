"""Background rematching. Only the dispatcher can reserve capacity."""
import asyncio
import json
import logging
import time
from datetime import datetime, timezone

from sqlalchemy import select

from . import workflows as wf
from .database import SessionLocal
from .models import (AuditLog, Driver, Notification, Setting, TrackingSession,
                     TransportRequest, Trip, User, Vehicle, VehiclePosition)

START = 'rematch.started'
NOTICE = 'Đã hết giờ đón và chưa có xe được phân công. Bạn hãy đặt lại với giờ đón mới.'
log = logging.getLogger('fleetflow')


def utc():
    return datetime.now(timezone.utc)


def instant(value):
    return datetime.fromisoformat(value).astimezone(timezone.utc)


def activate(factory=SessionLocal):
    # Persist the cutover so downtime never loses a deadline.
    with factory() as db:
        wf.write_lock(db)
        if not db.get(Setting, START):
            db.add(Setting(key=START, value=utc().isoformat()))
        db.commit()


def overdue(db, request):
    start = db.get(Setting, START)
    return bool(start and instant(start.value) <= instant(request.pickup_latest) <= utc())


def expire(factory=SessionLocal):
    with factory() as db:
        start = instant(db.get(Setting, START).value)
        rows = db.execute(select(TransportRequest.id, TransportRequest.pickup_latest)
                          .where(TransportRequest.status == 'pending')).all()
        for ident, latest in rows:
            if not start <= instant(latest) <= utc():
                continue
            wf.write_lock(db)
            req = db.get(TransportRequest, ident)
            if not req or req.status != 'pending' or not overdue(db, req):
                db.rollback()
                continue
            wf.bump(db, req, req.version)
            req.status, req.decision_note = 'expired', NOTICE
            state = db.get(Setting, 'ai.state:' + ident)
            if state:
                db.delete(state)
            if req.owner_id:
                db.add(Notification(user_id=req.owner_id, entity_id=ident,
                                    title=f'{req.code} · Hết giờ đón', message=NOTICE))
                db.add(AuditLog(actor_id=req.owner_id, action='request.expired',
                                entity_id=ident, details={'automatic': True, 'request_version': req.version}))
            db.commit()


def scan(factory=SessionLocal):
    with factory() as db:
        r = TransportRequest
        now = utc()
        waiting = [row for row in db.execute(select(r.id, r.version, r.kind, r.code, r.pickup_latest)
                   .where(r.status == 'pending')) if instant(row.pickup_latest) > now]
        if not waiting:
            return {}
        # Trip version also changes on allocations, route edits and progress.
        signals = {}
        p = VehiclePosition
        q = (select(Vehicle.kind, Trip.code, Trip.version, Trip.status, Trip.current_seq,
                    Trip.seats, Trip.kg, Trip.m3, Vehicle.status, Driver.active,
                    p.observed_at, p.latitude, p.longitude, p.accuracy, TrackingSession.revoked,
                    TrackingSession.expires_at)
             .join_from(Trip, Vehicle).join(Driver).outerjoin(p).outerjoin(TrackingSession,
                     TrackingSession.token_hash == p.session_hash)
             .where(Trip.status.in_(['planned', 'in_progress'])).order_by(Trip.id))
        for row in db.execute(q):
            fresh = bool(row.observed_at and (now - instant(row.observed_at)).total_seconds() <= 120
                         and row.expires_at and instant(row.expires_at) > now)
            signals.setdefault((row.kind, row.code.startswith('SIM-')), []).append((tuple(row), fresh))
        return {i: (v, signals.get((kind, code.startswith('SIM-'))))
                for i, v, kind, code, latest in sorted(waiting, key=lambda x: instant(x.pickup_latest))}


async def retry(ident, factory=SessionLocal):
    from .ai_matching import recommend
    with factory() as db:
        req = db.get(TransportRequest, ident)
        if not req or req.status != 'pending' or instant(req.pickup_latest) <= utc():
            return False
        actor = db.get(User, req.owner_id) if req.owner_id else db.scalar(
            select(User).where(User.role == 'dispatcher', User.active.is_(True)))
        if not actor or not actor.active:
            return False
        state = db.get(Setting, 'ai.state:' + ident)
        old = json.loads(state.value) if state else {}
        if old.get('phase') == 'awaiting_ai' and time.time()-old.get('started_epoch', 0) < 120:
            return False
        db.info['automatic'] = True
        result = await recommend(ident, db, actor)
        return result['ai_status'] != 'stale'


async def loop(deadlines=False):
    seen = {}
    while True:
        try:
            if deadlines:
                await asyncio.to_thread(expire)
            else:
                pending = await asyncio.to_thread(scan)
                seen = {i: s for i, s in seen.items() if i in pending}
                for ident, signal in pending.items():
                    previous, checked = seen.get(ident, (None, 0))
                    elapsed = time.monotonic() - checked
                    if elapsed < 10 or (previous == signal and elapsed < 120):
                        continue
                    try:
                        ok = await retry(ident)
                    except Exception:
                        log.exception('Automatic rematch failed')
                        ok = False
                    seen[ident] = (signal if ok else None, time.monotonic())
                    await asyncio.sleep(0)
        except Exception:
            log.exception('Waiting request scan failed')
        await asyncio.sleep(2)
