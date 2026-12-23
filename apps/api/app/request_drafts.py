"""Private manual drafts; never submits or approves."""
import json
from datetime import datetime,timezone
from fastapi import APIRouter,Depends,HTTPException,Request,Response
from pydantic import Field,TypeAdapter
from sqlalchemy import select,func
from sqlalchemy.orm import Session
from .database import get_db
from .models import Setting,uid
from .schemas import Input,RequestInput
from .security import current_user
from .pagination import list_page

router=APIRouter(prefix='/api')
FIELDS=set(RequestInput.model_fields)
class DraftInput(Input):
    fields:dict=Field(default_factory=dict)
    text:str=Field(default='',max_length=2000)
def access(user):
    if user.role not in ('customer','dispatcher','manager'):raise HTTPException(403,'Chỉ khách, điều phối hoặc giám đốc được quản lý bản nháp.')
def prefix(user):return 'draft:'+user.id+':'
def validate(fields):
    if not set(fields)<=FIELDS:raise HTTPException(422,'Bản nháp chứa trường không thuộc yêu cầu vận chuyển.')
    if len(json.dumps(fields))>20000:raise HTTPException(422,'Bản nháp quá dài.')
    for key,value in list(fields.items()):
        try:
            adapter=TypeAdapter(RequestInput.model_fields[key].rebuild_annotation())
            fields[key]=adapter.dump_python(adapter.validate_python(value),mode='json')
        except ValueError:raise HTTPException(422,'Kiểm tra kiểu dữ liệu của trường '+key)
    required=['kind','pickup_id','dropoff_id','pickup_earliest','pickup_latest','delivery_latest']
    required+=['seats'] if fields.get('kind')=='passenger' else ['kg','m3'] if fields.get('kind')=='cargo' else []
    if 'frozen' in fields.get('goods',[]):required+=['min_temp','max_temp']
    missing=[k for k in required if fields.get(k) is None or fields.get(k)=='']
    errors=[]
    for key in ('pickup_earliest','pickup_latest','delivery_latest'):
        if fields.get(key):
            try:
                if datetime.fromisoformat(fields[key]).utcoffset() is None:raise ValueError()
            except (ValueError,TypeError):errors.append(key+': cần ngày giờ và múi giờ rõ ràng')
    if not missing and not errors:
        try:RequestInput.model_validate({'contact_name':'Bản nháp',**fields})
        except ValueError as e:errors.append('Kiểm tra thứ tự giờ, lượng cần chở và điều kiện hàng trước khi gửi.')
    return missing,errors

@router.post('/request-drafts',status_code=201)
def save(data:DraftInput,db:Session=Depends(get_db),user=Depends(current_user)):
    access(user);missing,errors=validate(data.fields)
    ident=uid();result={'id':ident,'status':'draft','intent':'lookup' if user.role=='manager' else 'transport_request','created_at':datetime.now(timezone.utc).isoformat(),
      'fields':data.fields,'text':data.text,'missing':missing,'errors':errors,'requires_confirmation':True}
    db.add(Setting(key=prefix(user)+ident,value=json.dumps(result)));db.commit();return result

@router.get('/request-drafts')
def drafts(request:Request,response:Response,db:Session=Depends(get_db),user=Depends(current_user)):
    access(user)
    return [json.loads(s.value) for s in list_page(db,select(Setting).where(Setting.key.startswith(prefix(user)),func.json_extract(Setting.value,'$.status')!='discarded').order_by(Setting.key.desc()),request,response)]

@router.delete('/request-drafts/{ident}')
def discard(ident:str,db:Session=Depends(get_db),user=Depends(current_user)):
    access(user);item=db.get(Setting,prefix(user)+ident)
    if not item:raise HTTPException(404,'Không có bản nháp trong tài khoản này.')
    # Retain the private draft so the user can recover it; normal listing hides it.
    v=json.loads(item.value);v['status']='discarded';item.value=json.dumps(v);db.commit();return {'ok':True}
