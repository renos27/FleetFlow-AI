"""Verified SQLite snapshots. Only local administrator-created snapshots restore."""
from pathlib import Path
from threading import RLock
from datetime import datetime,timezone,timedelta
import hashlib,json,re,sqlite3
from fastapi import APIRouter,Depends,HTTPException,Request,Response
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from pydantic import Field
from .database import get_db,DATA_DIR
from .models import uid,now
from .schemas import Input
from .operations import admin
from . import workflows as wf

router=APIRouter(prefix='/api/backups');LOCK=RLock();MAINTENANCE=False
class Restore(Input):
    confirmation:str=Field(pattern=r'^PHUC HOI$')

def directory(db):
    if db.bind.dialect.name!='sqlite':raise HTTPException(422,'Sao lưu trực tiếp hiện hỗ trợ cơ sở dữ liệu SQLite cục bộ.')
    root=Path(db.bind.url.database).resolve().parent/'backups';root.mkdir(exist_ok=True);return root

def atomic_json(path,data):
    temp=path.with_name(path.name+'.'+uid()+'.tmp')
    temp.write_text(json.dumps(data),encoding='utf-8');temp.replace(path)

def snapshot(db,source='manual'):
    root=directory(db);ident=uid();path=root/(ident+'.db');database=Path(db.bind.url.database).resolve()
    with sqlite3.connect(database.as_uri()+'?mode=ro',uri=True) as src,sqlite3.connect(path) as dst:src.backup(dst)
    with sqlite3.connect(path) as c:
        if c.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or c.execute('PRAGMA foreign_key_check').fetchall():raise HTTPException(409,'Bản sao chưa vượt qua kiểm tra toàn vẹn.')
    meta={'id':ident,'created_at':now(),'bytes':path.stat().st_size,'sha256':hashlib.sha256(path.read_bytes()).hexdigest(),'database':str(database),'source':source}
    atomic_json(root/(ident+'.json'),meta);return meta

def automatic_backup(db,at=None,force=False):
    """Catch up at startup and every 10 minutes; never delete existing snapshots."""
    instant=at or datetime.now(timezone.utc)
    with LOCK:
        if MAINTENANCE:return None
        root=directory(db);last=None
        for path in root.glob('*.json'):
            if path.name.startswith('_'):continue
            try:
                meta=json.loads(path.read_text(encoding='utf-8'))
                if meta.get('source')=='automatic' and (root/(meta['id']+'.db')).is_file():
                    timestamp=datetime.fromisoformat(meta['created_at'])
                    last=max(last,timestamp) if last else timestamp
            except (ValueError,KeyError):continue
        if not force and last and instant-last<timedelta(hours=24):return None
        try:
            meta=snapshot(db,'automatic')
            state={'last_success':meta['created_at'],'last_error':None,'next_due':(datetime.fromisoformat(meta['created_at'])+timedelta(hours=24)).isoformat()}
            atomic_json(root/'_automatic-state.json',state)
            return meta
        except Exception:
            atomic_json(root/'_automatic-state.json',{'last_success':last.isoformat() if last else None,'last_error':'Sao lưu thất bại. Kiểm tra quyền thư mục/dung lượng và nhật ký máy chủ.','last_attempt':instant.isoformat()})
            raise

@router.get('/status/automatic')
def automatic_status(db:Session=Depends(get_db),user=Depends(admin)):
    import os
    path=directory(db)/'_automatic-state.json'
    return {'enabled':os.getenv('FLEETFLOW_AUTO_BACKUP','1')=='1','interval_hours':24,'check_minutes':10,
      **(json.loads(path.read_text(encoding='utf-8')) if path.is_file() else {'last_success':None,'last_error':None,'next_due':None})}

def existing(db,ident):
    if not re.fullmatch(r'[a-f0-9-]{36}',ident):raise HTTPException(404,'Không tìm thấy bản sao.')
    root=directory(db);path=root/(ident+'.db');meta=root/(ident+'.json')
    if not path.is_file() or not meta.is_file():raise HTTPException(404,'Không tìm thấy bản sao.')
    return path,json.loads(meta.read_text(encoding='utf-8'))

@router.get('')
def listing(request:Request,response:Response,db:Session=Depends(get_db),user=Depends(admin)):
    import math
    items=[p for p in sorted(directory(db).glob('*.json'),key=lambda p:p.stat().st_mtime,reverse=True) if not p.name.startswith('_')]
    try:page=int(request.query_params.get('page',1));size=int(request.query_params.get('page_size',25))
    except ValueError:raise HTTPException(422,'Trang và số bản ghi phải là số nguyên.')
    if page<1 or not 1<=size<=100:raise HTTPException(422,'Trang từ 1, số dòng từ 1 đến 100.')
    pages=max(1,math.ceil(len(items)/size));page=min(page,pages)
    for k,v in {'page':page,'page-size':size,'total':len(items),'pages':pages}.items():response.headers['X-Pagination-'+k]=str(v)
    return [{k:v for k,v in json.loads(p.read_text(encoding='utf-8')).items() if k!='database'} for p in items[(page-1)*size:page*size]]

@router.post('',status_code=201)
def create(db:Session=Depends(get_db),user=Depends(admin)):
    with LOCK:
        meta=snapshot(db);wf.audit(db,user,'backup.create',meta['id'],{'bytes':meta['bytes'],'sha256':meta['sha256']});db.commit();return {k:v for k,v in meta.items() if k!='database'}

@router.get('/{ident}/download')
def download(ident:str,db:Session=Depends(get_db),user=Depends(admin)):
    path,meta=existing(db,ident);return FileResponse(path,filename='FleetFlow-'+ident+'.db',media_type='application/octet-stream')

@router.post('/{ident}/restore')
def restore(ident:str,data:Restore,db:Session=Depends(get_db),user=Depends(admin)):
    global MAINTENANCE
    with LOCK:
        path,meta=existing(db,ident);database=Path(db.bind.url.database).resolve()
        if meta['database']!=str(database) or hashlib.sha256(path.read_bytes()).hexdigest()!=meta['sha256']:raise HTTPException(409,'Bản sao không đúng cơ sở dữ liệu hoặc đã bị thay đổi.')
        with sqlite3.connect(path.as_uri()+'?mode=ro',uri=True) as src:
            if src.execute('PRAGMA integrity_check').fetchone()[0]!='ok' or src.execute('PRAGMA foreign_key_check').fetchall():raise HTTPException(409,'Bản sao không toàn vẹn.')
            with sqlite3.connect(database) as current:
                if src.execute('SELECT version_num FROM alembic_version').fetchone()!=current.execute('SELECT version_num FROM alembic_version').fetchone():raise HTTPException(409,'Phiên bản cơ sở dữ liệu khác nhau; cần chuyển đổi trước khi phục hồi.')
            safety=snapshot(db);actor_id=user.id;bind=db.bind;db.rollback();db.close();MAINTENANCE=True
            try:
                bind.dispose()
                with sqlite3.connect(database,timeout=15) as dest:src.backup(dest)
                from .models import LoginSession,AuditLog
                from sqlalchemy import delete
                with Session(bind) as after:
                    after.execute(delete(LoginSession))
                    from .models import User
                    if after.get(User,actor_id):after.add(AuditLog(actor_id=actor_id,action='backup.restore',entity_id=ident,details={'safety_backup':safety['id']}))
                    after.commit()
            finally:MAINTENANCE=False
        return {'ok':True,'login_required':True,'safety_backup':safety['id']}
