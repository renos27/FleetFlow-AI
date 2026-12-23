import {useEffect,useState} from 'react';
import {api} from './api';
import type {MatchResult} from './operations-types';
import './tripScore.css';

type Row=MatchResult['candidates'][number];
const labels={gps:'GPS gần điểm đón',detour:'Ít phát sinh thời gian',route:'Phù hợp tuyến',capacity:'Tận dụng chỗ trống',wait:'Ít chờ đón'};
type Factor=keyof typeof labels;
const number=new Intl.NumberFormat('vi-VN',{maximumFractionDigits:2});
type Reason={ai_used:boolean;analysis_id?:string;trip_id?:string;text?:string};

export function TripScore({row,analysis}:{row:Row;analysis?:string}){
 const [reason,setReason]=useState<Reason|null>(null);
 useEffect(()=>{
   setReason(null);
   if(!analysis)return;
   const controller=new AbortController();
   const timeout=setTimeout(()=>controller.abort(),17000);
   let active=true;
   api<Reason>('/ai/explain/'+analysis,{method:'POST',body:'{}',signal:controller.signal})
     .then(data=>{if(active)setReason(data)})
     .catch(()=>{if(active)setReason({ai_used:false})})
     .finally(()=>clearTimeout(timeout));
   return ()=>{active=false;clearTimeout(timeout);controller.abort()};
 },[analysis]);
 const parts=row.score_parts,weights=row.score_weights;
 if(row.score==null||!parts||!weights)return null;
 return <section className="ff-score" aria-label="Điểm ưu tiên">
   <div><strong>{number.format(row.score)} / 100 điểm</strong>
    <span>Nhóm {row.priority_group}{(row.equal_priority_count??0)>1?' · '+row.equal_priority_count+' xe cùng mức ưu tiên':''}</span>
   </div>
   <details><summary>Cách tính điểm</summary>
    <dl>{(Object.keys(labels) as Factor[]).map(key=><div key={key}><dt>{labels[key]}</dt>
     <dd>{parts[key]==null?'Thiếu dữ liệu':number.format(parts[key])} / {weights[key]}</dd></div>)}</dl>
    <p>Điểm GPS giảm dần về 0 ở 10 km. Điểm chờ dựa trên khung giờ đón. Điểm tuyến tính theo độ lệch lớn nhất của hai điểm. Với hàng, mức tận dụng là trung bình tỷ lệ dùng tải trọng và thể tích còn trống.</p>
   </details>
   {analysis&&<p role="status">{!reason?'Qwen đang chọn lý do nổi bật. Bạn có thể duyệt ngay.':reason.ai_used&&reason.analysis_id===analysis&&reason.trip_id===row.trip_id?<><b>Qwen nhấn mạnh · </b>{reason.text}</>:'Chưa có diễn giải từ Qwen. Điểm và quyền duyệt vẫn giữ nguyên.'}</p>}
 </section>
}
