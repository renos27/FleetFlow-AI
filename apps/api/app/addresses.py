"""Offline administrative catalogue; explicit geocoding, never keystroke autocomplete."""
import asyncio,json,os,time
from pathlib import Path
import httpx
from fastapi import APIRouter,Depends,HTTPException
from pydantic import Field,model_validator
from .schemas import Input
from .security import current_user

DATA=json.loads((Path(__file__).parent/'data/vietnam-divisions.json').read_text(encoding='utf-8'))
PROVINCES={p['code']:p for p in DATA['provinces']}
router=APIRouter(prefix='/api/maps')
LOCK=asyncio.Lock()
CACHE={}
LAST_CALL=0.0

class PlaceSearch(Input):
    query:str=Field(min_length=3,max_length=200)

@router.post('/search-place')
async def search_place(data:PlaceSearch,user=Depends(current_user)):
    """Explicit search only, never per-keystroke autocomplete or bulk geocoding."""
    global LAST_CALL
    key='place:'+data.query.casefold()
    async with LOCK:
        hit=CACHE.get(key)
        if hit and hit[0]>time.monotonic():return hit[1]
        await asyncio.sleep(max(0,1.1-(time.monotonic()-LAST_CALL)));LAST_CALL=time.monotonic()
        try:
            async with httpx.AsyncClient(timeout=12,headers={'User-Agent':'FleetFlow/0.7 (transport booking; http://localhost:5173)'}) as client:
                r=await client.get(os.getenv('GEOCODING_BASE_URL','https://nominatim.openstreetmap.org').rstrip('/')+'/search',
                    params={'q':data.query,'format':'jsonv2','countrycodes':'vn','limit':5})
                r.raise_for_status()
                result={'items':[{'label':x['display_name'][:200],'latitude':float(x['lat']),'longitude':float(x['lon'])} for x in r.json()]}
        except (httpx.HTTPError,ValueError,KeyError,TypeError):
            raise HTTPException(503,'Chưa tìm được địa chỉ. Thử ghi thêm tỉnh/thành hoặc chọn điểm trên bản đồ.')
        if len(CACHE)>500:CACHE.clear()
        CACHE[key]=(time.monotonic()+86400,result)
        return result

def validate_division(province,ward):
    p=PROVINCES.get(province)
    if not p or not any(w['code']==ward for w in p['wards']):
        raise ValueError('Phường/xã không thuộc tỉnh/thành đã chọn.')

@router.get('/provinces')
def provinces(user=Depends(current_user)):
    return {'source':DATA['source'],'retrieved':DATA['retrieved'],'items':[{'code':p['code'],'name':p['name']} for p in PROVINCES.values()]}

@router.get('/provinces/{code}/wards')
def wards(code:int,user=Depends(current_user)):
    if code not in PROVINCES:raise HTTPException(404,'Không có tỉnh/thành này.')
    return [{'code':w['code'],'name':w['name']} for w in PROVINCES[code]['wards']]

class SearchAddress(Input):
    street:str=Field(min_length=3,max_length=200)
    province_code:int
    ward_code:int
    @model_validator(mode='after')
    def valid(self):
        validate_division(self.province_code,self.ward_code)
        return self

@router.post('/geocode')
async def geocode(data:SearchAddress,user=Depends(current_user)):
    global LAST_CALL
    p=PROVINCES[data.province_code]
    w=next(w for w in p['wards'] if w['code']==data.ward_code)
    query=f"{data.street}, {w['name']}, {p['name']}, Việt Nam"
    async with LOCK:
        cached=CACHE.get(query)
        if cached and cached[0]>time.monotonic():return cached[1]
        try:
            async with httpx.AsyncClient(timeout=12,headers={'User-Agent':'FleetFlow-Educational/0.6 (local transport address search)'}) as client:
                # New ward names may not be indexed yet. Broaden only this explicit
                # search; always keep the user's full address for human verification.
                variants=list(dict.fromkeys([query,f"{data.street}, {p['name']}, Việt Nam",f"{data.street.split(',')[-1].strip()}, {p['name']}, Việt Nam"]))
                results=[]
                for candidate in variants:
                    await asyncio.sleep(max(0,1.1-(time.monotonic()-LAST_CALL)))
                    LAST_CALL=time.monotonic()
                    r=await client.get(os.getenv('GEOCODING_BASE_URL','https://nominatim.openstreetmap.org').rstrip('/')+'/search',params={'q':candidate,'format':'jsonv2','countrycodes':'vn','limit':5,'addressdetails':1})
                    r.raise_for_status()
                    results=[{'label':item['display_name'],'latitude':float(item['lat']),'longitude':float(item['lon'])} for item in r.json()]
                    if results:break
        except (httpx.HTTPError,ValueError,KeyError,TypeError):
            raise HTTPException(503,'Chưa tìm được từ dịch vụ địa chỉ. Bạn có thể đặt ghim trên bản đồ và giữ nguyên số nhà/đường đã nhập.')
        result={'items':results,'provider':'Nominatim / OpenStreetMap','notice':'Kết quả tham khảo; xác nhận lại ghim và số nhà. Bản đồ có thể chưa có mọi số nhà.'}
        if len(CACHE)>500:CACHE.clear()
        CACHE[query]=(time.monotonic()+86400,result)
        return result
