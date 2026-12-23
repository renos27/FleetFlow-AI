"""Authenticated FleetFlow UI/API ingress; Ollama and database stay on localhost."""
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware

from .webhook_gateway import app as restricted_app, UPSTREAM, LOCAL_TLS

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.router.routes.extend(restricted_app.router.routes)
app.user_middleware = list(restricted_app.user_middleware)
app.add_middleware(GZipMiddleware,minimum_size=1000,compresslevel=4)


@app.middleware('http')
async def public_map_referrer(request, call_next):
    response = await call_next(request)
    # OSM browser tiles require an identifying Referer. Send only the origin
    # cross-site; preserve no-referrer for the GPS capability page.
    if request.url.path != '/driver-location':
        response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    if request.method in ('GET','HEAD') and response.status_code==200:
        if request.url.path.startswith('/assets/'):
            response.headers['Cache-Control']='public, max-age=31536000, immutable'
        elif request.url.path.startswith('/fonts/'):
            response.headers['Cache-Control']='public, max-age=86400'
    return response

HOP = {'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
       'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length', 'content-encoding'}


@app.api_route('/api/{path:path}', methods=['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
async def api_proxy(path: str, request: Request):
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 2 * 1024 * 1024:
            raise HTTPException(413, 'Request too large')
    # Preserve Origin so the backend's allowlist remains authoritative.
    headers = {k: v for k, v in request.headers.items()
               if k.lower() not in HOP | {'host', 'forwarded', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-for'}}
    try:
        async with httpx.AsyncClient(timeout=120, trust_env=False, verify=LOCAL_TLS) as client:
            result = await client.request(request.method, UPSTREAM + request.url.path,
                                          params=request.query_params.multi_items(),
                                          headers=headers, content=bytes(body))
        response = Response(result.content, status_code=result.status_code)
        for key, value in result.headers.multi_items():
            if key.lower() in HOP:
                continue
            if key.lower() == 'set-cookie' and '; secure' not in value.lower():
                value += '; Secure'
            response.headers.append(key, value)
        return response
    except httpx.HTTPError:
        raise HTTPException(503, 'FleetFlow server unavailable; retry shortly')


app.mount('/', StaticFiles(directory=Path(__file__).resolve().parents[2] / 'web' / 'dist', html=True), name='fleetflow-web')
