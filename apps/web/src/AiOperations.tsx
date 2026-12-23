import {useEffect,useState} from 'react';
import {api,apiPage} from './api';
import {Pagination} from './Pagination';
const initialPage={page:1,page_size:10,total:0,pages:1};
import {dateTime,num} from './operations-types';
import type {RouteProposal,MatchResult} from './operations-types';

type History={id:string;action:string;created_at:string;actor:string;entity_id:string;result:Partial<MatchResult>&{status?:string;requests?:{request_id:string;recommended_location_id?:string}[]}};
export function AiHistoryPanel({requestId,reloadKey}:{requestId?:string;reloadKey?:string}){
 const [rows,setRows]=useState<History[]>([]),[page,setPage]=useState(1),[meta,setMeta]=useState(initialPage),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;setBusy(true);apiPage<History>(`/ai/history?page=${page}&page_size=10${requestId?`&request_id=${encodeURIComponent(requestId)}`:''}`).then(v=>{if(active){setRows(v.items);setMeta(v.meta);setError('')}}).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setBusy(false)});return()=>{active=false}},[page,requestId,reloadKey]);
 return <details className="ff-ai-history"><summary>Lịch sử phân tích AI đã lưu</summary><p>Kết quả tại thời điểm phân tích; dữ liệu xe hoặc GPS mới có thể làm đề xuất cũ hết hiệu lực. Duyệt ghép luôn kiểm tra lại.</p>{busy&&<p role="status">Đang tải lịch sử…</p>}{error&&<p role="alert">{error}</p>}{!busy&&!rows.length&&<p>Chưa có lượt phân tích được lưu.</p>}{rows.map(r=><article className="ff-record" key={r.id}><div><strong>{r.action==='ai.reroute'?'Phân tích đổi tuyến':r.action==='ai.parse'?'Chuẩn hóa nhu cầu':r.action==='ai.lookup'?'AI tra cứu xe trống':'Đề xuất ghép chuyến'}</strong><p>{dateTime(r.created_at)} · {r.actor}</p><p>{r.result.policy==='fleetflow-weighted-v1'?'Chấm điểm theo quy tắc':r.result.ai_used?'Ollama đã phân tích':'Kiểm tra nghiệp vụ'} · {r.result.policy==='fleetflow-weighted-v1'?'5 tiêu chí':r.result.ai_model||'Không dùng model'} · {r.result.ai_status||r.result.status}</p><details><summary>Xem căn cứ và phiên bản</summary><p>Mã phân tích: {r.id}</p><p>Yêu cầu phiên bản: {r.result.request_version??'—'} · Snapshot: {r.result.snapshot_id||'—'}</p>{r.result.candidates?.map(c=><p key={c.trip_id}>{c.trip_code} · chuyến phiên bản {c.trip_version} · {c.ai_explanation||c.reasons.join('; ')||'Qua kiểm tra nghiệp vụ'}</p>)}</details></div></article>)}<Pagination meta={meta} busy={busy} onChange={p=>setPage(p)}/></details>
}

type Pickup={location_id:string;name:string;arrival:string;latitude:number|null;longitude:number|null;distance_m:number|null;access_duration_s:number|null;verified:boolean;warnings:string[];reason:string};
type RerouteResult={proposal_version:number;trip_version:number;analysis_id:string;status:string;ai_used:boolean;ai_status:string;warnings:string[];violations:string[];road_metrics:null|{old_distance_m:number;new_distance_m:number;delta_distance_m:number;delta_duration_s:number;basis:string};requests:{request_id:string;candidates:Pickup[];recommended_location_id?:string;reasons:string[]}[]};
export function RerouteAssistant({proposal,onSelect,onAnalysis}:{proposal:RouteProposal;onSelect:(id:string,point:string)=>void;onAnalysis:(id:string,blocked:boolean,versions?:{proposal_version:number;trip_version:number})=>void}){
 const [result,setResult]=useState<RerouteResult|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{setResult(null);onAnalysis('',false)},[proposal.id,proposal.version,proposal.trip_version]);
 async function analyse(){setBusy(true);setError('');try{const r=await api<RerouteResult>(`/route-proposals/${proposal.id}/analysis`,{method:'POST'});setResult(r);onAnalysis(r.analysis_id,r.violations.length>0,r)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 return <section className="ff-reroute-assistant"><h3>Đường đi và điểm đón thay thế</h3><p>Kiểm tra tuyến mới và chọn điểm đã có trên phần đường chưa đi. Khách vẫn phải xác nhận điểm hoặc giờ thay đổi.</p><button type="button" className="ff-button" disabled={busy} onClick={()=>void analyse()}>{busy?'Đang kiểm tra đường và AI…':'Phân tích tuyến & đề xuất điểm đón'}</button>{error&&<p role="alert">{error}</p>}{result&&<><p role="status">{result.ai_used?'Ollama đã chọn điểm từ danh sách hợp lệ':'Kết quả kiểm tra đường đi; dùng thứ tự dự phòng nếu AI không phản hồi'}.</p>{result.road_metrics&&<p>Đường cũ {num(result.road_metrics.old_distance_m/1000)} km → mới {num(result.road_metrics.new_distance_m/1000)} km · thay đổi {num(result.road_metrics.delta_duration_s/60)} phút lái xe. {result.road_metrics.basis}</p>}{[...result.violations,...result.warnings].map((s,i)=><p key={i} role={result.violations.includes(s)?'alert':undefined}>{s}</p>)}{result.requests.map(g=><div className="ff-pickup-group" key={g.request_id}><h4>{proposal.affected_requests.find(r=>r.id===g.request_id)?.code||g.request_id}</h4>{g.reasons.map(s=><p key={s}>{s}</p>)}{g.candidates.map(c=><article className="ff-record" key={c.location_id}><div><strong>{c.name}{g.recommended_location_id===c.location_id?' · AI đề xuất':''}</strong><p>{dateTime(c.arrival)} · tiếp cận {c.distance_m===null?'chưa xác định':`${num(c.distance_m/1000)} km`} · {c.verified?'Đã kiểm chứng điểm và đường tiếp cận':'Cần kiểm tra thực địa'}</p>{c.warnings.map(w=><p key={w}>{w}</p>)}{c.latitude!==null&&c.longitude!==null&&<a href={`https://www.openstreetmap.org/?mlat=${c.latitude}&mlon=${c.longitude}#map=18/${c.latitude}/${c.longitude}`} target="_blank" rel="noreferrer">Xem điểm hẹn trên bản đồ</a>}</div><button type="button" className="ff-button" disabled={result.violations.length>0} onClick={()=>onSelect(g.request_id,c.location_id)}>Chọn điểm này</button></article>)}</div>)}</>}</section>
}

export type EvidenceSummary={ai:{analyses:number;ranked:number;fallback:number;explained?:number;explanation_errors?:number;no_candidates?:number;stale?:number;legacy_ranked?:number;basis:string};reroutes:{total:number;statuses:Record<string,number>;measured_approved:number;delta_distance_m:number|null;delta_duration_s:number|null;basis:string}};
export function ReportEvidence({enabled,data}:{enabled:boolean;data?:EvidenceSummary}){
 if(!data)return null;
 return <section className="ff-report-evidence"><h3>AI và tác động đổi tuyến</h3><p>Đã phân tích {data.ai.analyses} lượt. {data.ai.explained==null?'Đang chờ cập nhật thống kê xếp hạng.':<>Xếp hạng thành công {data.ai.ranked} lượt · Không có xe phù hợp {data.ai.no_candidates} lượt · Dữ liệu đã thay đổi {data.ai.stale} lượt.</>}</p>
 <p>Qwen {enabled?'đang bật':'đang tắt'}{data.ai.explained!=null&&<> · {data.ai.explained} lần giải thích thành công · {data.ai.explanation_errors} lần lỗi hoặc quá hạn</>}</p>
 {data.ai.explained!=null&&data.ai.fallback>0&&<p>Chế độ xếp hạng cũ dùng phương án dự phòng {data.ai.fallback} lần.</p>}<p className="ff-footnote">{data.ai.basis}</p><p>{data.reroutes.total} đề nghị đổi tuyến · {data.reroutes.statuses.approved||0} tuyến đã kích hoạt · {data.reroutes.statuses.awaiting_customer||0} đang chờ khách.</p><p>Thay đổi đường: {data.reroutes.delta_distance_m===null?'chưa có mẫu đã đo':`${num(data.reroutes.delta_distance_m/1000)} km`} · thời gian mô hình: {data.reroutes.delta_duration_s===null?'chưa có mẫu đã đo':`${num(data.reroutes.delta_duration_s/60)} phút`} · {data.reroutes.measured_approved} tuyến có số liệu.</p><p className="ff-footnote">{data.reroutes.basis}</p></section>
}

type Draft={id:string;created_at:string;fields:Record<string,unknown>};
export function SavedDrafts({onApply,reloadKey=0}:{onApply:(fields:Record<string,unknown>)=>void;reloadKey?:number}){
 const [rows,setRows]=useState<Draft[]>([]);
 const [error,setError]=useState('');
 useEffect(()=>{
   const controller=new AbortController();
   api<Draft[]>('/request-drafts?page_size=10',{signal:controller.signal})
    .then(items=>{setRows(items);setError('')})
    .catch(e=>{if(!controller.signal.aborted)setError(e.message)});
   return ()=>controller.abort();
 },[reloadKey]);
 if(error)return <p role="alert">{error}</p>;
 if(!rows.length)return null;
 return <details className="ff-ai-history"><summary>Mở bản nháp đã lưu</summary>
  {rows.map(d=><div className="ff-record" key={d.id}>
    <span>{dateTime(d.created_at)} · {d.fields.kind==='cargo'?'Chở hàng':d.fields.kind==='passenger'?'Chở người':'Chưa phân loại'}</span>
    <button type="button" className="ff-button" disabled={!Object.keys(d.fields).length} onClick={()=>onApply(d.fields)}>Mở nháp</button>
  </div>)}
 </details>
}

export function StopEvents({trip,run,busy}:{trip:import('./operations-types').FleetTrip;run:(path:string,data:unknown,message:string)=>Promise<boolean>;busy:boolean}){
 const [arrived,setArrived]=useState(false),[error,setError]=useState('');const seq=trip.current_seq+1;
 useEffect(()=>{let alive=true;api<{progress:{seq:number;status:string}[]}>(`/trips/${trip.id}/history`).then(v=>{if(alive){setArrived(v.progress.some(p=>p.seq===seq&&p.status==='arrived'));setError('')}}).catch(e=>{if(alive)setError(e.message)});return()=>{alive=false}},[trip.id,trip.version,seq]);
 if(!['planned','in_progress'].includes(trip.status)||!trip.stops[seq-1])return null;
 return <div className="ff-stop-events"><p>Điểm kế tiếp: <strong>{trip.stops[seq-1].name}</strong>. Ghi giờ đến, xử lý đón/trả rồi ghi giờ rời. Giờ được lưu theo thời điểm server.</p>{error&&<p role="alert">{error}</p>}<button type="button" className="ff-button" disabled={busy} onClick={()=>void run(`/trips/${trip.id}/stop-event`,{trip_version:trip.version,seq,event:arrived?'departure':'arrival'},arrived?'Đã ghi giờ rời và cập nhật tiến độ.':'Đã ghi giờ đến thực tế.')}>{arrived?'Ghi giờ rời điểm':'Ghi giờ đến điểm'}</button></div>
}

export function CustomerSuggestions({request}:{request:import('./operations-types').FleetRequest}){
 const [result,setResult]=useState<{message?:string;reasons:string[]}|null>(null);
 const [error,setError]=useState(false);
 const [retry,setRetry]=useState(0);
 useEffect(()=>{
   let active=true;
   const controller=new AbortController();
   setError(false);setResult(null);
   api<{message?:string;reasons:string[]}>('/ai/request-result/'+request.id,{signal:controller.signal})
    .then(v=>{if(active)setResult(v)}).catch(()=>{if(active)setError(true)});
   return ()=>{active=false;controller.abort()};
 },[request.id,request.version,request.ai_state?.analysis_id,request.ai_state?.phase,retry]);
 if(error)return <button type="button" className="ff-button" onClick={()=>setRetry(x=>x+1)}>Thử tải lại kết quả tìm xe</button>;
 // Older responses can mix unrelated routes with a specific capacity failure.
 const reasons=result?.reasons??[];
 const specific=reasons.filter(r=>!r.startsWith('Chưa có tuyến đi qua')&&!r.startsWith('Chưa có khoang phù hợp'));
 const shown=specific.length?specific:reasons;
 return <div className="ff-drop-note" role="status">
  <strong>{request.ai_state?.phase==='awaiting_ai'?'Đang tìm xe phù hợp…':result?.message||'Đang kiểm tra yêu cầu…'}</strong>
  {!!shown.length&&<><ul>{shown.map(reason=><li key={reason}>{reason}</li>)}</ul>Bạn có thể sửa giờ hoặc điểm hẹn, hoặc chờ điều phối hỗ trợ.</>}
 </div>;
}
