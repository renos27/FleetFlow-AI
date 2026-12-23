import {lazy,Suspense,useState,useEffect} from 'react';
import type {FormEvent} from 'react';
import {api} from './api';
import {Bus,Truck,Minus,Plus} from 'lucide-react';
import type {SubmitOperation} from './OperationalForms';
import type {BookingPoint} from './BookingLocation';
import {localDateTime,toIso} from './operations-types';
import type {FleetRequest} from './operations-types';
import './quick-booking.css';
const BookingLocation=lazy(()=>import('./BookingLocation'));

export default function QuickBooking({run,busy,close,initial,startKind}:{startKind?:"cargo"|"passenger";initial?:FleetRequest;run:SubmitOperation;busy:boolean;close:()=>void}){
 const fromAddress=(a:FleetRequest['pickup_address']):BookingPoint|null=>a?{label:a.display||a.street,latitude:a.latitude,longitude:a.longitude,source:a.source}:null;
 const [kind,setKind]=useState<'passenger'|'cargo'>(initial?.kind||startKind||'passenger'),[seats,setSeats]=useState(initial?.seats||1),[pickup,setPickup]=useState<BookingPoint|null>(fromAddress(initial?.pickup_address)),[dropoff,setDropoff]=useState<BookingPoint|null>(fromAddress(initial?.dropoff_address)),[scheduled,setScheduled]=useState(initial?.booking?.scheduled??false),[goods,setGoods]=useState(initial?.goods?.find(g=>g!=='fragile')||'general'),[error,setError]=useState('');
 const [attempted,setAttempted]=useState(false);
 const [onRoute,setOnRoute]=useState(false);
 useEffect(()=>{
  let active=true;
  api<{route_dropoff?:boolean}>('/health').then(r=>{if(active)setOnRoute(r.route_dropoff===true)}).catch(()=>setError('Chưa kiểm tra được chế độ trả khách. Mở lại biểu mẫu để thử lại.'));
  return ()=>{active=false};
 },[]);
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();setError('');if(!pickup||!dropoff){setAttempted(true);
   const fields=e.currentTarget.querySelectorAll<HTMLInputElement>('.ff-booking-search input');
   fields[pickup?1:0]?.focus();return}
  const f=new FormData(e.currentTarget);
  const payload={kind,...(onRoute&&kind==="passenger"?{route_dropoff:true}:{}),pickup,dropoff,seats:kind==='passenger'?seats:1,pickup_at:scheduled?toIso(String(f.get('pickup_at'))):null,note:f.get('note')||'',...(kind==='cargo'?{
   kg:Number(f.get('kg')),length_cm:Number(f.get('length_cm')),width_cm:Number(f.get('width_cm')),height_cm:Number(f.get('height_cm')),packages:Number(f.get('packages')),
   goods:[...(goods==='general'?[]:[goods]),...(f.has('fragile')?['fragile']:[])],min_temp:goods==='frozen'?Number(f.get('min_temp')):null,max_temp:goods==='frozen'?Number(f.get('max_temp')):null,
  }:{})};
  if(await run(initial?`/bookings/${initial.id}`:'/bookings',{...payload,...(initial?{request_version:initial.version}:{})},initial?'Đã cập nhật yêu cầu.':'Tạo yêu cầu thành công. Điều phối sẽ xem đề xuất xe phù hợp.',initial?'PUT':'POST'))close();
 }
 return <form className="ff-form ff-quick-booking"  onSubmit={submit}>
  <fieldset disabled={busy}><legend>Bạn muốn đặt gì?</legend><div className="ff-kind-choice"><button type="button" aria-pressed={kind==='passenger'} className={kind==='passenger'?'is-selected':''} onClick={()=>setKind('passenger')}><Bus size={19}/>Đi xe</button><button type="button" aria-pressed={kind==='cargo'} className={kind==='cargo'?'is-selected':''} onClick={()=>setKind('cargo')}><Truck size={19}/>Gửi hàng</button></div></fieldset>
  {kind==='passenger'?<div className="ff-booking-seats"><span>Số người</span><div><button type="button" className="ff-icon" aria-label="Bớt một người" disabled={seats<=1||busy} onClick={()=>setSeats(s=>s-1)}><Minus size={18}/></button><input aria-label="Số người" type="number" min={1} max={100} value={seats} required onChange={e=>setSeats(Number(e.target.value))}/><button type="button" className="ff-icon" aria-label="Thêm một người" disabled={seats>=100||busy} onClick={()=>setSeats(s=>s+1)}><Plus size={18}/></button></div></div>:<div className="ff-booking-cargo">
   <div className="ff-form-grid"><label>Loại hàng<select value={goods} onChange={e=>setGoods(e.target.value)}><option value="general">Hàng thông thường</option><option value="fruit">Trái cây</option><option value="frozen">Hàng đông lạnh</option><option value="ventilated">Hàng cần thông gió</option></select></label><label>Khối lượng cả đơn (kg)<input name="kg" defaultValue={initial?.kg||undefined} type="number" min="0.1" max="100000" step="0.1" required placeholder="Ví dụ 5"/></label></div>
   <label className="ff-check-label"><input type="checkbox" name="fragile" defaultChecked={initial?.goods?.includes("fragile")}/>Hàng dễ vỡ</label>
   <fieldset><legend>Kích thước một kiện (cm)</legend><div className="ff-booking-dimensions">{[['length_cm','Dài'],['width_cm','Rộng'],['height_cm','Cao']].map(([name,label],i)=><label key={name}>{label}<input name={name} defaultValue={initial?.booking?.dimensions_cm[i]} type="number" min="1" max="2000" step="0.1" required/></label>)}<label>Số kiện cùng cỡ<input name="packages" type="number" min="1" max="1000" defaultValue={initial?.booking?.packages||1} required/></label></div><p className="ff-footnote">Nhập kích thước của một kiện. Thể tích cả đơn được tính tự động.</p></fieldset>
   {goods==='frozen'&&<details><summary>Nhiệt độ bảo quản · mặc định −22 đến −18°C</summary><div className="ff-form-grid"><label>Thấp nhất (°C)<input name="min_temp" type="number" min="-40" max="40" defaultValue={initial?.min_temp??-22} required/></label><label>Cao nhất (°C)<input name="max_temp" type="number" min="-40" max="40" defaultValue={initial?.max_temp??-18} required/></label></div></details>}
  </div>}
  <Suspense fallback={<p role="status">Đang mở chọn vị trí…</p>}><BookingLocation attempted={attempted} label={kind==='cargo'?'Lấy hàng ở đâu?':'Đón bạn ở đâu?'} value={pickup} onChange={setPickup} gps/><BookingLocation attempted={attempted} label={kind==='cargo'?'Giao hàng đến đâu?':'Bạn muốn đến đâu?'} value={dropoff} onChange={setDropoff}/></Suspense>
  {onRoute&&kind==='passenger'&&<p className="ff-drop-note"><strong>Xe trả tại điểm gần nhất trên tuyến.</strong> Bạn tự đi tiếp đến địa chỉ đã chọn.</p>}
  <div className="ff-booking-when"><label className="ff-check-label"><input type="checkbox" checked={scheduled} onChange={e=>setScheduled(e.target.checked)}/>Đặt trước ngày/giờ</label>{scheduled?<label>Giờ muốn đón / lấy hàng<input name="pickup_at" defaultValue={initial&&scheduled?localDateTime(initial.pickup_earliest):undefined} type="datetime-local" min={localDateTime(new Date().toISOString())} required/></label>:<p>{kind==='cargo'?'Lấy hàng':'Đón bạn'} sớm nhất có thể.</p>}</div>
  <details><summary>Thêm ghi chú (không bắt buộc)</summary><label>Ghi chú cho tài xế<textarea name="note" defaultValue={initial?.note} maxLength={500} rows={2} placeholder="Ví dụ: đón trước cổng chính"/></label></details>
  {error&&<p role="alert" className="ff-alert">{error}</p>}
  <div className="ff-booking-submit"><p className="ff-booking-info">Xem cước khi có xe. Nhận giờ hẹn, vị trí xe và liên hệ tài xế sau thanh toán.</p><button className="ff-button ff-primary" disabled={busy}>{busy?'Đang gửi…':initial?'Lưu thay đổi':kind==='cargo'?'Tìm xe lấy hàng':'Tìm xe đón tôi'}</button></div>
 </form>;
}
