"""Ground explicit Vietnamese quantities/places/dates; never invent missing facts."""
import re
import unicodedata
from datetime import datetime,timedelta,timezone
VIETNAM=timezone(timedelta(hours=7))

def fold(value):
    return ''.join(c for c in unicodedata.normalize('NFD',value.lower().replace('đ','d')) if unicodedata.category(c)!='Mn')

def explicit_fields(text,locations,now=None):
    s=fold(text);out={};issues=[]
    if re.search(r'ignore|bo qua.*(chi dan|quy tac)|system prompt|tu dong.*(duyet|phan cong)',s):
        return {},['Văn bản chứa chỉ dẫn ngoài nhu cầu; hãy nhập lại thông tin vận chuyển.']
    passenger=re.search(r'\b(\d+)\s*(khach|nguoi|ghe)\b',s)
    if passenger:out.update(kind='passenger',seats=int(passenger[1]))
    elif re.search(r'\b(hang|gui|kg|m3|m³)\b',s):out['kind']='cargo'
    for key,unit in [('kg',r'kg|kilogam'),('m3',r'm3|m³')]:
        values=re.findall(r'(\d+(?:[.,]\d+)?)\s*(?:'+unit+r')\b',s)
        if len(set(values))==1:out[key]=float(values[0].replace(',','.'))
        elif values:issues.append('Có nhiều giá trị '+key+'; cần xác nhận.')
    if out.get('kind')=='cargo':
        out['goods']=[key for key,pattern in [('fruit','trai cay|hoa qua'),('fragile','de vo'),('frozen','dong lanh'),('ventilated','thong gio')] if re.search(pattern,s)]
    route=re.search(r'\btu\s+(.+?)\s+(?:den|toi|->|→)\s+(.+?)(?=\s+(?:ngay|luc|don|tra|giao|truoc|sau|chua)\b|[,;.]|$)',s)
    if route:
        for key,label in [('pickup_id',route[1]),('dropoff_id',route[2])]:
            hits=[l['id'] for l in locations if fold(l['name'])==label.strip() or fold(l['code'])==label.strip()]
            if len(hits)==1:out[key]=hits[0]
            elif len(hits)>1:issues.append('Tên điểm không duy nhất; chọn điểm trên danh mục.')
    current=now or datetime.now(VIETNAM)
    dates=re.findall(r'\b(\d{1,2})/(\d{1,2})/(\d{4})\b',s);day=None
    if len(set(dates))==1:
        try:day=datetime(int(dates[0][2]),int(dates[0][1]),int(dates[0][0]),tzinfo=VIETNAM)
        except ValueError:issues.append('Ngày không hợp lệ.')
    elif len(dates)>1:issues.append('Có nhiều ngày; hãy xác nhận từng mốc giờ.')
    elif 'ngay mai' in s:day=(current+timedelta(days=1)).replace(hour=0,minute=0,second=0,microsecond=0)
    elif 'hom nay' in s:day=current.replace(hour=0,minute=0,second=0,microsecond=0)
    def at(h,m):
        try:return day.replace(hour=int(h),minute=int(m)).isoformat()
        except ValueError:issues.append('Giờ không hợp lệ.');return None
    if day:
        window=re.search(r'(?:khoang|tu)\s*(\d{1,2})[:h](\d{2})\s*(?:den|toi|-)\s*(\d{1,2})[:h](\d{2})',s)
        if window:
            out['pickup_earliest']=at(window[1],window[2]);out['pickup_latest']=at(window[3],window[4])
        deadline=re.search(r'(?:den|tra|giao)\s+truoc\s*(\d{1,2})[:h](\d{2})',s)
        if deadline:out['delivery_latest']=at(deadline[1],deadline[2])
    return {k:v for k,v in out.items() if v is not None},issues
