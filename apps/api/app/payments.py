"""Tariff-based VND invoices, local VietQR payloads and authenticated SePay receipts."""
import binascii,hashlib,hmac,io,json,os,re,unicodedata
from decimal import Decimal,ROUND_CEILING
from typing import Literal
import qrcode,qrcode.image.svg
from fastapi import APIRouter,Depends,HTTPException,Header,Request,Response
from pydantic import BaseModel,ConfigDict,Field,model_validator
from sqlalchemy import select,func
from sqlalchemy.orm import Session
from .database import get_db
from .models import User,Setting,TransportRequest,Trip,Allocation,Tariff,Invoice,PaymentReceipt,uid,now
from .schemas import Input
from .security import current_user,dispatcher,staff
from .operations import admin
from .pagination import list_page
from . import workflows as wf

router=APIRouter(prefix='/api')
class Merchant(Input):
    bank_bin:str=Field(pattern=r'^\d{6}$')
    bank_name:str=Field(min_length=2,max_length=80)
    account_number:str=Field(pattern=r'^\d{6,19}$')
    account_name:str=Field(min_length=2,max_length=80)

def merchant(db):
    item=db.get(Setting,'payment_merchant')
    return json.loads(item.value) if item else None

def price_policy(db):
    item=db.get(Setting,'pricing_policy')
    return json.loads(item.value) if item else {'minimum_total':0,'maximum_total':500000000,'demo_pricing':False}

class PricePolicy(Input):
    minimum_total:int=Field(ge=0,le=500000000,strict=True)
    maximum_total:int=Field(ge=1,le=500000000,strict=True)
    demo_pricing:bool=False
    @model_validator(mode='after')
    def bounds(self):
        if self.minimum_total>self.maximum_total:raise ValueError('Cước tối thiểu không được lớn hơn tối đa.')
        return self

@router.get('/pricing/policy')
def pricing_policy(db:Session=Depends(get_db),user:User=Depends(staff)):return price_policy(db)

@router.put('/pricing/policy')
def save_price_policy(data:PricePolicy,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);item=db.get(Setting,'pricing_policy')
    if not item:item=Setting(key='pricing_policy',value='');db.add(item)
    item.value=json.dumps(data.model_dump());wf.audit(db,user,'pricing.policy','pricing',data.model_dump());db.commit();return data.model_dump()

@router.get('/payments/config')
def payment_config(db:Session=Depends(get_db),user:User=Depends(admin)):
    return {'merchant':merchant(db),'webhook_configured':len(os.getenv('SEPAY_WEBHOOK_KEY',''))>=32,
      'webhook_path':'/api/payments/webhook/sepay','currency':'VND','pricing':'passenger_per_seat,cargo_max_kg_m3_per_leg'}

@router.put('/payments/config')
def configure(data:Merchant,db:Session=Depends(get_db),user:User=Depends(admin)):
    wf.write_lock(db);item=db.get(Setting,'payment_merchant')
    if not item:item=Setting(key='payment_merchant',value='');db.add(item)
    item.value=json.dumps(data.model_dump(),ensure_ascii=False)
    wf.audit(db,user,'payment.config','merchant',{'bank_bin':data.bank_bin,'account_ending':data.account_number[-4:]});db.commit()
    return payment_config(db,user)

class TariffInput(Input):
    origin_id:str=Field(min_length=1,max_length=80)
    destination_id:str=Field(min_length=1,max_length=80)
    kind:Literal['passenger','cargo']
    seat_price:int=Field(default=0,ge=0,le=100000000,strict=True)
    kg_price:int=Field(default=0,ge=0,le=100000000,strict=True)
    m3_price:int=Field(default=0,ge=0,le=100000000,strict=True)
    minimum:int=Field(default=0,ge=0,le=100000000,strict=True)
    active:bool=True
    version:int=Field(default=0,ge=0)
    @model_validator(mode='after')
    def check(self):
        if self.origin_id==self.destination_id:raise ValueError('Chặng đi và đến phải khác nhau.')
        if self.kind=='passenger' and (self.seat_price<=0 or self.kg_price or self.m3_price):raise ValueError('Chặng khách cần giá một ghế; không nhập giá kg/m³.')
        if self.kind=='cargo' and (self.seat_price or self.kg_price<=0 or self.m3_price<=0):raise ValueError('Chặng hàng cần cả giá/kg và giá/m³ dương.')
        return self

def tariff_view(t):return {k:getattr(t,k) for k in ('id','origin_id','destination_id','kind','seat_price','kg_price','m3_price','minimum','active','version','updated_at')}

@router.get('/tariffs')
def tariffs(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(staff)):
    from .models import Location
    return [{**tariff_view(t),'origin':db.get(Location,t.origin_id).name,'destination':db.get(Location,t.destination_id).name} for t in list_page(db,select(Tariff).order_by(Tariff.kind,Tariff.origin_id,Tariff.destination_id),request,response)]

@router.put('/tariffs')
def save_tariff(data:TariffInput,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    from .models import Location
    wf.write_lock(db)
    for ident in (data.origin_id,data.destination_id):wf.get_or_404(db,Location,ident)
    t=db.scalar(select(Tariff).where(Tariff.origin_id==data.origin_id,Tariff.destination_id==data.destination_id,Tariff.kind==data.kind))
    if t:wf.require_version(t,data.version)
    elif data.version:raise HTTPException(409,'Bảng giá không còn tồn tại. Tải lại.')
    else:t=Tariff(origin_id=data.origin_id,destination_id=data.destination_id,kind=data.kind,version=0);db.add(t)
    for key in ('seat_price','kg_price','m3_price','minimum','active'):setattr(t,key,getattr(data,key))
    t.version+=1;t.updated_at=now();db.flush();wf.audit(db,user,'tariff.update',t.id,tariff_view(t));db.commit();return tariff_view(t)

def authorized_request(db,user,ident):
    r=wf.get_or_404(db,TransportRequest,ident)
    if user.role not in ('dispatcher','manager') and not(user.role=='customer' and r.owner_id==user.id):raise HTTPException(403,'Bạn không có quyền xem thanh toán của yêu cầu này.')
    return r

def quote(db,r):
    a=db.scalar(select(Allocation).where(Allocation.request_id==r.id,Allocation.status!='cancelled'))
    if not a or r.status in ('cancelled','rejected','expired','pending'):raise HTTPException(409,'Chỉ tính cước sau khi có phân công hiệu lực.')
    trip=db.get(Trip,a.trip_id)
    def rate(origin,dest):return db.scalar(select(Tariff).where(Tariff.origin_id==origin,Tariff.destination_id==dest,Tariff.kind==r.kind,Tariff.active==True))
    direct=rate(r.pickup_id,r.dropoff_id)
    section=[s for s in trip.stops if a.pickup_seq<=s.seq<=a.dropoff_seq]
    pairs=[(section[0],section[-1])] if direct else list(zip(section,section[1:]))
    lines=[];total=0
    for start,end in pairs:
        tariff=direct if direct else rate(start.location_id,end.location_id)
        if not tariff:raise HTTPException(409,f'Chưa có bảng giá {start.location.name} → {end.location.name} ({"khách" if r.kind=="passenger" else "hàng"}).')
        raw=Decimal(tariff.seat_price)*r.seats if r.kind=='passenger' else max(Decimal(tariff.kg_price)*Decimal(str(r.kg)),Decimal(tariff.m3_price)*Decimal(str(r.m3)))
        amount=int(max(raw,Decimal(tariff.minimum)).to_integral_value(rounding=ROUND_CEILING));total+=amount
        lines.append({'origin':start.location.name,'destination':end.location.name,'tariff_id':tariff.id,'tariff_version':tariff.version,'amount':amount,
          'seat_price':tariff.seat_price,'kg_price':tariff.kg_price,'m3_price':tariff.m3_price,'minimum':tariff.minimum})
    policy=price_policy(db);raw_total=total
    total=min(max(total,policy['minimum_total']),policy['maximum_total'])
    if not 0<total<=500000000:raise HTTPException(422,'Tổng cước ngoài giới hạn hỗ trợ 1–500 triệu đồng.')
    return {'amount':total,'currency':'VND','kind':r.kind,'seats':r.seats,'kg':r.kg,'m3':r.m3,'trip_id':trip.id,'route_revision':trip.route_revision,
      'unadjusted_amount':raw_total,'price_policy':policy,
      'basis':'Giá toàn chặng nếu đã khai báo; nếu không, cộng các chặng liền kề. Hàng: mỗi chặng lấy max(kg × giá/kg, m³ × giá/m³, tối thiểu); làm tròn lên 1 đồng. Sau đó áp dụng giới hạn tổng cước của doanh nghiệp.','lines':lines}

def invoice_view(db,i):
    r=db.get(TransportRequest,i.request_id)
    cancelled=r.status in ('cancelled','rejected','expired')
    review=db.scalar(select(func.coalesce(func.sum(PaymentReceipt.amount),0)).where(PaymentReceipt.invoice_id==i.id,PaymentReceipt.status.in_(['review_cancelled','review_assignment'])))
    return {k:getattr(i,k) for k in ('id','request_id','code','amount','paid_amount','created_at','paid_at','version')}|{
      'status':'refund_review' if cancelled and (i.paid_amount or review) else 'void' if cancelled else 'needs_review' if review else i.status,
      'review_amount':review,
      'overpaid':max(0,i.paid_amount-i.amount),'bank':i.bank_snapshot,'fare':i.fare_snapshot,
      'qr_available':not cancelled and not review and r.status!='pending' and i.status in ('pending','partial'),'currency':'VND'}

@router.get('/requests/{ident}/payment')
def payment_detail(ident:str,db:Session=Depends(get_db),user:User=Depends(current_user)):
    r=authorized_request(db,user,ident);i=db.scalar(select(Invoice).where(Invoice.request_id==r.id))
    if i:return {'invoice':invoice_view(db,i),'quote':None,'error':None,'merchant_ready':bool(merchant(db))}
    try:fare=quote(db,r);error=None
    except HTTPException as exc:fare=None;error=exc.detail
    return {'invoice':None,'quote':fare,'error':error,'merchant_ready':bool(merchant(db))}

@router.post('/requests/{ident}/invoice',status_code=201)
def issue_invoice(ident:str,db:Session=Depends(get_db),user:User=Depends(current_user)):
    wf.write_lock(db);r=authorized_request(db,user,ident)
    if r.code.startswith('SIM-'):raise HTTPException(409,'Đơn mô phỏng không được phát hành VietQR hoặc thu tiền thật.')
    i=db.scalar(select(Invoice).where(Invoice.request_id==r.id))
    if i:return invoice_view(db,i)
    bank=merchant(db)
    if not bank:raise HTTPException(409,'Quản trị chưa cấu hình tài khoản nhận tiền.')
    fare=quote(db,r);i=Invoice(request_id=r.id,code='FF'+uid().replace('-','')[:16].upper(),amount=fare['amount'],fare_snapshot=fare,bank_snapshot=bank)
    db.add(i);db.flush();wf.audit(db,user,'invoice.issue',r.id,{'invoice_id':i.id,'amount':i.amount,'route_revision':fare['route_revision']});db.commit();return invoice_view(db,i)

def tlv(tag,value):
    size=len(value.encode('utf-8'))
    if size>99:raise ValueError('QR field too long')
    return tag+str(size).zfill(2)+value

def vietqr_payload(bank,amount,code):
    # NAPAS account transfer, VND, dynamic amount and transaction description.
    beneficiary=tlv('00',bank['bank_bin'])+tlv('01',bank['account_number'])
    provider=tlv('00','A000000727')+tlv('01',beneficiary)+tlv('02','QRIBFTTA')
    name=unicodedata.normalize('NFKD',bank['account_name'].replace('đ','d').replace('Đ','D')).encode('ascii','ignore').decode().upper()[:25]
    value=tlv('00','01')+tlv('01','12')+tlv('38',provider)+tlv('53','704')+tlv('54',str(amount))+tlv('58','VN')+tlv('59',name)+tlv('62',tlv('08',code))+'6304'
    return value+format(binascii.crc_hqx(value.encode('utf-8'),0xFFFF),'04X')

@router.get('/invoices/{ident}/qr.svg')
def qr(ident:str,db:Session=Depends(get_db),user:User=Depends(current_user)):
    i=wf.get_or_404(db,Invoice,ident);authorized_request(db,user,i.request_id)
    if not invoice_view(db,i)['qr_available']:raise HTTPException(409,'Hóa đơn không còn nhận thanh toán. Tải lại trạng thái.')
    image=qrcode.make(vietqr_payload(i.bank_snapshot,max(0,i.amount-i.paid_amount),i.code),image_factory=qrcode.image.svg.SvgPathImage,box_size=8,border=4)
    out=io.BytesIO();image.save(out)
    return Response(out.getvalue(),media_type='image/svg+xml',headers={'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"})

class BankEvent(BaseModel):
    model_config=ConfigDict(extra='ignore',str_strip_whitespace=True)
    id:int=Field(gt=0)
    gateway:str=Field(min_length=2,max_length=80)
    accountNumber:str=Field(min_length=6,max_length=30)
    transferType:Literal['in','out']
    transferAmount:int=Field(gt=0,le=100000000000,strict=True)
    content:str=Field(default='',max_length=2000)
    code:str|None=Field(default=None,max_length=100)
    referenceCode:str=Field(default='',max_length=100)

def record_event(db,data,provider='sepay',actor=None):
    fingerprint=hashlib.sha256(data.model_dump_json().encode()).hexdigest()
    ref=data.referenceCode.upper() if data.referenceCode else provider+':'+str(data.id)
    codes=set(re.findall(r'(?<![A-Z0-9])FF[A-F0-9]{16}(?![A-Z0-9])',f'{data.code or ""} {data.content}'.upper()))
    i=db.scalar(select(Invoice).where(Invoice.code==next(iter(codes)))) if len(codes)==1 else None
    old=db.scalar(select(PaymentReceipt).where(((PaymentReceipt.provider==provider)&(PaymentReceipt.transaction_id==str(data.id)))|(PaymentReceipt.reference==ref)))
    if old:
        if old.provider==provider and old.payload_hash!=fingerprint:raise HTTPException(409,'Mã giao dịch đã được ghi nhận với nội dung khác.')
        if old.provider!=provider and (not i or old.invoice_id!=i.id or old.amount!=data.transferAmount or data.transferType!='in'):raise HTTPException(409,'Tham chiếu ngân hàng đã được đối soát với nội dung khác.')
        return {'success':True,'duplicate':True,'status':old.status}
    state='unmatched'
    if data.transferType!='in':state='outgoing_ignored'
    elif i:
        r=db.get(TransportRequest,i.request_id)
        expected=i.bank_snapshot
        bank_name=re.sub('[^A-Z0-9]','',data.gateway.upper());configured=re.sub('[^A-Z0-9]','',expected['bank_name'].upper())
        bank_ok=bank_name==configured or (expected['bank_bin']=='970422' and bank_name in ('MB','MBBANK','NGANHANGQUANDOI'))
        if data.accountNumber!=expected['account_number'] or not bank_ok:state='wrong_account'
        elif r.status in ('cancelled','rejected','expired') or i.status=='void':state='review_cancelled'
        elif r.status=='pending':state='review_assignment'
        else:
            i.paid_amount+=data.transferAmount;i.version+=1
            i.status='paid' if i.paid_amount>=i.amount else 'partial'
            if i.status=='paid':i.paid_at=now()
            state='overpaid' if i.paid_amount>i.amount else i.status
    receipt=PaymentReceipt(provider=provider,transaction_id=str(data.id),invoice_id=i.id if i else None,amount=data.transferAmount,status=state,reference=ref,payload_hash=fingerprint)
    db.add(receipt);db.flush()
    if i:
        from .models import Notification,AuditLog
        r=db.get(TransportRequest,i.request_id)
        if r.owner_id:db.add(Notification(user_id=r.owner_id,title='Cập nhật thanh toán',message=f'{r.code}: đã nhận thông tin đối soát, mở thanh toán để xem số tiền và trạng thái.',entity_id=r.id))
        if actor:wf.audit(db,actor,'payment.manual_confirm',r.id,{'invoice_id':i.id,'receipt_id':receipt.id,'amount':data.transferAmount,'state':state})
        else:
            # An external bank event has no human approver. Evidence stays in the immutable receipt ledger.
            pass
    db.commit();return {'success':True,'duplicate':False,'status':state}

@router.post('/payments/webhook/sepay',status_code=201)
def webhook(data:BankEvent,authorization:str|None=Header(default=None),db:Session=Depends(get_db)):
    key=os.getenv('SEPAY_WEBHOOK_KEY','')
    if len(key)<32:raise HTTPException(503,'Kênh đối soát tự động chưa được cấu hình.')
    if not hmac.compare_digest(authorization or '', 'Apikey '+key):raise HTTPException(401,'Webhook không hợp lệ.')
    wf.write_lock(db);return record_event(db,data)

class ManualReceipt(Input):
    invoice_version:int=Field(ge=1)
    amount:int=Field(gt=0,le=500000000,strict=True)
    bank_reference:str=Field(min_length=6,max_length=100,pattern=r'^[A-Za-z0-9._-]+$')
    checked_statement:Literal[True]

@router.post('/invoices/{ident}/confirm-bank-receipt')
def manual_receipt(ident:str,data:ManualReceipt,db:Session=Depends(get_db),user:User=Depends(dispatcher)):
    wf.write_lock(db);i=wf.get_or_404(db,Invoice,ident);wf.require_version(i,data.invoice_version)
    event=BankEvent(id=int(hashlib.sha256(data.bank_reference.encode()).hexdigest()[:12],16),gateway=i.bank_snapshot['bank_name'],accountNumber=i.bank_snapshot['account_number'],transferType='in',transferAmount=data.amount,content=i.code,referenceCode=data.bank_reference)
    return record_event(db,event,'bank_statement',user)

@router.get('/payments/receipts')
def receipts(request:Request,response:Response,db:Session=Depends(get_db),user:User=Depends(staff)):
    return [{k:getattr(r,k) for k in ('id','provider','transaction_id','invoice_id','amount','status','reference','created_at')} for r in list_page(db,select(PaymentReceipt).order_by(PaymentReceipt.created_at.desc()),request,response)]
