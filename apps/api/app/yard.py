"""Dispatcher vehicle profiles. Keep photos out of frequent workspace responses."""
import base64
import binascii

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload

from . import workflows as wf
from .database import get_db
from .models import Setting, Trip, TripStop, Vehicle, uid
from .schemas import Input, VehicleInput
from .security import dispatcher

router = APIRouter(prefix='/api/vehicles')
OPEN = ('planned', 'in_progress')


class VehicleProfile(VehicleInput):
    photo: str = Field(default='', max_length=62000)


class Photo(Input):
    photo: str = Field(max_length=62000)


def store_photo(db, ident, photo):
    if photo:
        try:
            raw = base64.b64decode(photo, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, 'Dữ liệu ảnh không hợp lệ.')
        if not raw.startswith(b'\xff\xd8\xff') or not raw.endswith(b'\xff\xd9'):
            raise HTTPException(422, 'Ảnh xe phải là JPEG.')
    for key, value in [('vehicle.photo:', photo), ('vehicle.image:', uid() if photo else '')]:
        db.merge(Setting(key=key + ident, value=value))


@router.put('/{ident}/photo')
def update_photo(ident: str, data: Photo, db=Depends(get_db), user=Depends(dispatcher)):
    wf.write_lock(db)
    wf.get_or_404(db, Vehicle, ident)
    store_photo(db, ident, data.photo)
    wf.audit(db, user, 'vehicle.photo', ident)
    db.commit()
    return {'saved': True}


@router.get('/{ident}/photo')
def image(ident: str, db=Depends(get_db), user=Depends(dispatcher)):
    item = db.get(Setting, 'vehicle.photo:' + ident)
    if not item or not item.value:
        raise HTTPException(404, 'Chưa có ảnh xe.')
    return Response(base64.b64decode(item.value), media_type='image/jpeg',
                    headers={'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff'})


def decorate(db, vehicles):
    ids = [v['id'] for v in vehicles]
    photos = dict(db.execute(select(Setting.key, Setting.value).where(
        Setting.key.in_(['vehicle.image:' + i for i in ids]))).all())
    trips = db.scalars(select(Trip).where(Trip.vehicle_id.in_(ids), Trip.status.in_(OPEN))
                       .options(selectinload(Trip.stops).joinedload(TripStop.location)))
    current = {}
    for trip in trips:
        if trip.stops:
            key = (trip.status != 'in_progress', trip.stops[0].arrival)
            if trip.vehicle_id not in current or key < current[trip.vehicle_id][0]:
                current[trip.vehicle_id] = (key, trip)
    for v in vehicles:
        t = current.get(v['id'], (None, None))[1]
        v['image'] = photos.get('vehicle.image:' + v['id']) or ''
        v['journey'] = None if not t else dict(code=t.code, status=t.status,
            origin=t.stops[0].location.name, destination=t.stops[-1].location.name,
            start=t.stops[0].arrival)


@router.get('/{ident}/routes')
def templates(ident: str, db=Depends(get_db), user=Depends(dispatcher)):
    vehicle = wf.get_or_404(db, Vehicle, ident)
    start = select(func.min(TripStop.arrival)).where(TripStop.trip_id == Trip.id).scalar_subquery()
    query = (select(Trip).join(Vehicle).where(Vehicle.kind == vehicle.kind, Trip.status != 'cancelled',
             ~Trip.code.startswith('SIM-')).order_by((Trip.vehicle_id == ident).desc(), start.desc())
             .options(selectinload(Trip.stops).joinedload(TripStop.location), selectinload(Trip.driver)).limit(100))
    routes, seen = [], set()
    for t in db.scalars(query):
        key = tuple(s.location_id for s in t.stops)
        if len(key) < 2 or key in seen:
            continue
        seen.add(key)
        routes.append(dict(id=t.id, own=t.vehicle_id == ident, code=t.code, stops=wf.route_snapshot(t),
                           driver_id=t.driver_id if t.driver.active else '', driver=t.driver.name))
    return routes
