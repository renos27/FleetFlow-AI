import {useEffect,useState} from 'react'
import {ArrowRight,MapPinned,Clock3,ChevronRight,ArrowUpRight,ChartNoAxesCombined} from 'lucide-react'
import {api} from './api'
import {dateTime,clock,type FleetTrip,type Workspace,type MatchResult} from './operations-types'
import './role-home.css'

type Go=(path:string)=>void
type Kind='passenger'|'cargo'
export function CustomerStart({book}:{book:(kind:Kind)=>void}){
 return <div className="rh-services">
 {(['passenger','cargo'] as const).map(kind=>{
 const ride=kind==='passenger'
 return <button key={kind} onClick={()=>book(kind)}>
 <span><strong>{ride?'Đi xe':'Gửi hàng'}</strong><small>{ride?'Chọn điểm đón và điểm đến':'Đặt xe lấy hàng theo tuyến'}</small></span>
 <svg viewBox="0 0 116 60" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
 <path d="M3 49h109M12 42h-8m13-9H8" opacity=".4"/>
 {ride?<><path d="M23 44V17Q23 8 32 8H87Q95 8 97 17l5 18v9Z" fill="#d3eac2"/><path d="M29 15h45v14H29zm52 0h10l4 14H81z" fill="#fff"/><path d="M44 16v13m15-13v13m-30 7h43"/></>:<><path d="M21 44V9h51v35Z" fill="#d3eac2"/><path d="M72 19h18l12 15v10H72Z" fill="#fff"/><path d="M80 24h8l6 8H80Z" fill="#d3eac2"/><path d="M33 34V19h24v15zm12-15v6"/></>}
 {[38,86].map(x=><circle key={x} cx={x} cy="44" r="6" fill="white" strokeWidth="4"/>)}
 </svg><ArrowRight size={20}/></button>})}
 </div>
}

export function DriverRoute({trip,go}:{trip:FleetTrip;go:Go}){
 const next=trip.stops.find(s=>s.seq>trip.current_seq)
 const end=trip.stops.at(-1)
 if(!next||!end||!['in_progress','planned'].includes(trip.status))return null
 return <section className="rh-road"><div><span><MapPinned size={17}/>{trip.status==='planned'?'Khởi hành tại':'Điểm tiếp theo'} · {next.seq}/{trip.stops.length}</span>
 <h2>{next.name}</h2><p><Clock3 size={16}/>{dateTime(next.arrival)} · {trip.vehicle.plate}</p></div>
 <div className="rh-progress"><div aria-hidden="true">{trip.stops.map(s=><i key={s.id} className={s.seq<next.seq?'done':s.seq===next.seq?'next':''}/>)}</div>
 <span>{next===end?'Điểm cuối tuyến':'Đến '+end.name} · {clock(end.arrival)}</span></div>
 <button className="ff-button" onClick={()=>go('routes')}>Đề nghị đổi tuyến <ArrowUpRight size={16}/></button></section>
}

export function DispatchStart({data,go}:{data:Workspace;go:Go}){
 const d=data.dashboard
 return <div className="rh-desk">{[
 ['requests','Chờ điều phối',d.pending_requests,'Chọn xe'],
 ['routes','Đổi tuyến',d.pending_routes,'Xem đề nghị'],
 ['journal','Đang chạy',d.active_trips,'Mở bản đồ'],
 ['trips','Đã lên lịch',d.planned_trips,'Xem lịch xe']
 ].map(([id,title,count,hint])=><button key={id} onClick={()=>go(String(id))}><span>{title}</span><strong>{count}</strong><small>{hint}<ChevronRight size={15}/></small></button>)}</div>
}

type Performance={total_requests:number;matched_requests:number;match_rate:number|null;summaries?:{ai:{analyses:number}}}
type Receipt={status:string;amount:number;created_at:string}
const vn=(v:number)=>v.toLocaleString('vi-VN')
const day=(d:Date)=>d.toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit'})
export function ManagerStart({data,go}:{data:Workspace;go:Go}){
 const d=data.dashboard
 const [report,setReport]=useState<Performance|null>()
 const [receipts,setReceipts]=useState<Receipt[]|null>()
 useEffect(()=>{
  let alive=true
  function refresh(){
   if(document.hidden)return
   api<Performance>('/reports?page_size=10').then(v=>{if(alive)setReport(v)}).catch(()=>{if(alive)setReport(null)})
   api<Receipt[]>('/payments/receipts?page_size=100').then(v=>{if(alive)setReceipts(v)}).catch(()=>{if(alive)setReceipts(null)})
  }
  refresh()
  const timer=setInterval(refresh,60000)
  return ()=>{alive=false;clearInterval(timer)}
 },[d.total_requests,d.assigned_requests])
 const days=Array.from({length:7},(_,i)=>new Date(Date.now()-(6-i)*86400000))
 const paid=receipts?.filter(r=>r.status==='paid')||[]
 const values=days.map(d=>paid.filter(r=>new Date(r.created_at).toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})===d.toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})).reduce((s,r)=>s+r.amount,0))
 const rate=report?.match_rate
 return <div className="rh-management">
 <section><div className="rh-heading"><h2>Tiền đã ghi nhận</h2><button className="ff-text-button" onClick={()=>go('pricing')}>Thu tiền <ArrowUpRight size={16}/></button></div>
 <strong>{receipts?vn(values.reduce((a,b)=>a+b,0))+' ₫':'—'}</strong>
 <p>{receipts===null?'Chưa tải được giao dịch':receipts?'7 ngày qua · Chỉ tính giao dịch đủ tiền trong 100 lượt gần nhất':'Đang tải giao dịch…'}</p>
 {receipts&&<div className="rh-bars" aria-label="Tiền ghi nhận từng ngày">{days.map((d,i)=><div key={day(d)} title={day(d)+' · '+vn(values[i])+' ₫'}><span>{values[i]?new Intl.NumberFormat('vi-VN',{notation:'compact'}).format(values[i]):'0'}</span><i style={{height:Math.max(1,62*values[i]/Math.max(...values,1))}}/><small>{day(d)}</small></div>)}</div>}</section>
 <section><div className="rh-heading"><h2>Tỷ lệ ghép chuyến</h2><button className="ff-text-button" onClick={()=>go('reports')}><ChartNoAxesCombined size={16}/> Báo cáo</button></div>
 <strong>{rate==null?'—':vn(rate)+'%'}</strong><p>{report?report.matched_requests+' / '+report.total_requests+' yêu cầu trong báo cáo':report===null?'Chưa tải được báo cáo':'Đang tải báo cáo…'}</p>
 <div className="rh-meter"><i style={{width:(rate||0)+'%'}}/></div>
 <button onClick={()=>go('journal')}>Chuyến đang chạy · {d.total_vehicles} xe trong đội<b>{d.active_trips}</b><ChevronRight size={16}/></button>
 <button onClick={()=>go('requests')}>Yêu cầu chờ điều phối<b>{d.pending_requests}</b><ChevronRight size={16}/></button>
 <button onClick={()=>go('history')}>Lượt phân tích ghép chuyến<b>{report?.summaries?.ai.analyses??'—'}</b><ChevronRight size={16}/></button>
 <button onClick={()=>go('routes')}>Đề nghị đổi tuyến cần theo dõi<b>{d.pending_routes}</b><ChevronRight size={16}/></button>
 </section></div>
}

export function Comparison({match}:{match:MatchResult}){
 if(match.candidates.length<2)return null
 return <div className="rh-compare"><h3>So sánh xe đề xuất</h3>
 <div><span>Biển số</span><span>Cách điểm đón</span><span>Đi thêm</span><span>Còn trống</span><span>Điểm</span></div>
 {match.candidates.map(c=>{
 const s=c.spatial
 return <button key={c.trip_id} onClick={()=>{
 const el=document.getElementById('choice-'+c.trip_id)
 el?.focus({preventScroll:true});el?.scrollIntoView({block:'start'})
 }}><b>{c.plate}</b><span>{s?.gps.used&&s.vehicle_to_pickup_m!=null?vn(Math.round(s.vehicle_to_pickup_m/10)/100)+' km':'—'}</span><span>{s?.added_duration_s==null?'—':Math.ceil(s.added_duration_s/60)+' phút'}</span><span>{c.kind==='cargo'?vn(c.min_kg)+' kg · '+vn(c.min_m3)+' m³':c.min_seats+' ghế'}</span><b>{c.score==null?'—':vn(c.score)}</b></button>
 })}<small>Chọn một dòng để kiểm tra xe trước khi duyệt. Dấu — là dữ liệu chưa có.</small></div>
}