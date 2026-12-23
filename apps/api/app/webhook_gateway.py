"""Public ingress: exposes only SePay delivery, never the operational application."""
import hmac
import os
import httpx
import ssl
from dotenv import load_dotenv
from pathlib import Path
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import HTMLResponse

load_dotenv(Path(__file__).resolve().parents[3] / '.env', override=False)
app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
UPSTREAM = 'http://127.0.0.1:8000'
# Reuse the trust store only. Each request still has a private cookie jar.
LOCAL_TLS = ssl.create_default_context()
MAX_BODY = 65536

def authorize(request):
    key = os.getenv('SEPAY_WEBHOOK_KEY', '')
    if len(key) < 32:
        raise HTTPException(503, 'Payment channel is not configured')
    if not hmac.compare_digest(request.headers.get('authorization', '').encode('utf-8'), ('Apikey ' + key).encode('utf-8')):
        raise HTTPException(401, 'Unauthorized')

@app.middleware('http')
async def headers(request, call_next):
    response = await call_next(request)
    response.headers['Cache-Control'] = 'no-store'
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['Referrer-Policy'] = 'no-referrer'
    return response

@app.get('/healthz')
async def health(request: Request):
    authorize(request)
    try:
        async with httpx.AsyncClient(timeout=5, trust_env=False, verify=LOCAL_TLS) as client:
            result = await client.get(UPSTREAM + '/api/health')
            result.raise_for_status()
        return {'status': 'ok', 'mode': 'restricted-ingress'}
    except httpx.HTTPError:
        raise HTTPException(503, 'Upstream unavailable')

@app.post('/api/payments/webhook/sepay')
async def receive(request: Request):
    authorize(request)
    if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/json':
        raise HTTPException(415, 'JSON required')
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > MAX_BODY:
            raise HTTPException(413, 'Payload too large')
    try:
        async with httpx.AsyncClient(timeout=20, trust_env=False, verify=LOCAL_TLS) as client:
            result = await client.post(UPSTREAM + '/api/payments/webhook/sepay',
                content=bytes(body), headers={'Authorization': request.headers['authorization'],
                                            'Content-Type': 'application/json'})
        return Response(content=result.content, status_code=result.status_code,
                        media_type='application/json')
    except httpx.HTTPError:
        raise HTTPException(503, 'Delivery unavailable; retry later')

@app.get('/driver-location',response_class=HTMLResponse)
async def driver_page():
    return HTMLResponse((Path(__file__).parent/'driver_location.html').read_text(encoding='utf-8'),headers={
      'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      'Permissions-Policy':'geolocation=(self)'})

async def device_proxy(request,method,path):
    # The capability permits GPS upload and its own trip identity only, never fleet reads.
    auth=request.headers.get('authorization','')
    if not auth.startswith('Bearer ') or not 32<=len(auth[7:])<=200:raise HTTPException(401,'GPS link required')
    body=bytearray()
    if method=='POST':
        if request.headers.get('content-type','').split(';')[0].strip().lower()!='application/json':raise HTTPException(415,'JSON required')
        async for chunk in request.stream():
            body.extend(chunk)
            if len(body)>4096:raise HTTPException(413,'Payload too large')
    try:
        async with httpx.AsyncClient(timeout=10,trust_env=False, verify=LOCAL_TLS) as client:
            result=await client.request(method,UPSTREAM+path,headers={'Authorization':auth,'Content-Type':'application/json'},content=bytes(body) if method=='POST' else None)
        return Response(content=result.content,status_code=result.status_code,media_type='application/json')
    except httpx.HTTPError:raise HTTPException(503,'GPS server unavailable')

@app.get('/tracking/session')
async def device_info(request:Request):return await device_proxy(request,'GET','/api/tracking/session')

@app.post('/tracking/location')
async def device_position(request:Request):return await device_proxy(request,'POST','/api/tracking/location')
