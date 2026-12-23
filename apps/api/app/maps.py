"""Geographic route adapter. Road geometry is not GPS or truck clearance."""
import asyncio,os,time
import httpx
from fastapi import APIRouter,Depends,HTTPException
from sqlalchemy.orm import Session
from .database import get_db
from .models import User,Location,Trip
from sqlalchemy import select
from .schemas import LocationInput
from .security import current_user,dispatcher
from . import views,workflows as wf

router=APIRouter(prefix='/api')
CACHE={}
ROAD_LOCK=asyncio.Lock()

@router.get('/maps/fleet')
def fleet(db:Session=Depends(get_db),user:User=Depends(current_user)):
    # Lightweight manifest across all database pages; reuse normal role scope.
    trips=db.scalars(views.trip_query(user).where(Trip.status!='cancelled')).all()
    return [{'id':t.id,'code':t.code,'status':t.status,'route_revision':t.route_revision,'current_seq':t.current_seq,
             'vehicle':views.vehicle_view(t.vehicle),'driver':t.driver.name,'driver_id':t.driver_id,
             'stops':[{'location_id':s.location_id,'name':s.location.name,'arrival':s.arrival,'seq':s.seq} for s in t.stops]} for t in trips]

@router.get('/maps/config')
def config(user:User=Depends(current_user)):
    return {'tile_url':os.getenv('MAP_TILE_URL','https://tile.openstreetmap.org/{z}/{x}/{y}.png'),
      'attribution':'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      'provider':'OpenStreetMap / OSRM','gps':True,'gps_source':'phone_opt_in','routing_profile':'driving'}

@router.put('/locations/{ident}')
def update_location(ident:str,data:LocationInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);item=wf.get_or_404(db,Location,ident)
    for key,value in data.model_dump().items():setattr(item,key,value)
    item.coordinate_source='dispatcher' if item.latitude is not None else ''
    wf.audit(db,user,'location.update',ident,{'has_coordinates':item.latitude is not None});db.commit();CACHE.clear()
    return views.location_view(item)

def new_road_client():
    return httpx.AsyncClient(timeout=9, headers={'User-Agent':'FleetFlow-Educational/0.5 (local transport project)'},
                             limits=httpx.Limits(max_connections=2, max_keepalive_connections=2, keepalive_expiry=30))

# Lifetime is bound to the API's event loop. Offline scripts still close their own clients.
road_client: httpx.AsyncClient | None = None

async def fetch_road(coordinates):
    if road_client is not None:
        return await _fetch_road(road_client, coordinates)
    async with new_road_client() as client:
        return await _fetch_road(client, coordinates)

async def _fetch_road(client, coordinates):
    base=os.getenv('OSRM_BASE_URL','https://router.project-osrm.org').rstrip('/')
    response=await client.get(base+'/route/v1/driving/'+coordinates,params={'overview':'full','geometries':'geojson','steps':'false'})
    response.raise_for_status();body=response.json()
    if body.get('code')!='Ok' or not body.get('routes'):raise ValueError('No route')
    route=body['routes'][0]
    if route['geometry'].get('type')!='LineString' or len(route['geometry'].get('coordinates',[]))<2:raise ValueError('Invalid geometry')
    return {'geometry':route['geometry'],'distance_m':route['distance'],'duration_s':route['duration'],
            'legs':[{'distance_m':x['distance'],'duration_s':x['duration']} for x in route.get('legs',[])],
            'waypoints':[{'coordinate':x['location'],'distance_m':x.get('distance',0)} for x in body.get('waypoints',[])]}

async def road_for(points):
    """Shared bounded route cache; points are [longitude, latitude]. No DB transaction."""
    key=';'.join(f'{p[0]},{p[1]}' for p in points)
    item=CACHE.get(key)
    if item and item[0]>time.monotonic():
        if item[1].get('routing_status')!='ok':raise ValueError('Routing unavailable')
        return item[1]
    async with ROAD_LOCK:
        item=CACHE.get(key)
        if item and item[0]>time.monotonic():
            if item[1].get('routing_status')!='ok':raise ValueError('Routing unavailable')
            return item[1]
        try:
            road=await asyncio.wait_for(fetch_road(key),timeout=10)
            value={**road,'routing_status':'ok','error':None};ttl=300
        except (httpx.HTTPError,asyncio.TimeoutError,ValueError,KeyError,TypeError):
            value={'routing_status':'unavailable'};ttl=30
        if len(CACHE)>256:CACHE.clear()
        CACHE[key]=(time.monotonic()+ttl,value)
        if value['routing_status']!='ok':raise ValueError('Routing unavailable')
        return value

@router.get('/trips/{ident}/map')
async def route_map(ident:str,db:Session=Depends(get_db),user:User=Depends(current_user)):
    trip=db.scalar(views.trip_query(user).where(Trip.id==ident))
    if not trip:raise HTTPException(404,'Không có hành trình trong phạm vi tài khoản.')
    stops=[{**views.location_view(s.location),'seq':s.seq,'arrival':s.arrival,'passed':s.seq<=trip.current_seq} for s in trip.stops]
    missing=[s['name'] for s in stops if s['latitude'] is None or s['longitude'] is None]
    result={'trip_id':trip.id,'revision':trip.route_revision,'stops':stops,'gps':False,'geometry':None,
      'distance_m':None,'duration_s':None,'provider':'OSRM / OpenStreetMap','profile':'driving',
      'notice':'Tuyến ô tô tham khảo; không xác nhận hạn chế xe tải/xe khách, giao thông trực tiếp hoặc giờ đến cam kết.'}
    if missing:return {**result,'routing_status':'missing_coordinates','error':'Chưa có tọa độ: '+', '.join(missing)}
    coords=';'.join(f"{s['longitude']},{s['latitude']}" for s in stops)
    key=coords
    async with ROAD_LOCK:
        cached=CACHE.get(key)
        if cached and cached[0]>time.monotonic():return {**result,**cached[1]}
        try:
            road=await asyncio.wait_for(fetch_road(coords),timeout=10)
            update={**road,'routing_status':'ok','error':None};ttl=300
        except (httpx.HTTPError,asyncio.TimeoutError,ValueError,KeyError,TypeError):
            update={'routing_status':'unavailable','error':'Chưa lấy được đường đi từ dịch vụ bản đồ. Các điểm tọa độ vẫn hiển thị; tuyến hiệu lực không thay đổi.'};ttl=30
        if len(CACHE)>256:CACHE.clear()
        CACHE[key]=(time.monotonic()+ttl,update)
        return {**result,**update}
