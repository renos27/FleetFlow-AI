import {useEffect,useState} from 'react';
export type PageMeta={page:number;page_size:number;total:number;pages:number};
export function Pagination({meta,onChange,busy=false}:{meta:PageMeta;onChange:(page:number,size:number)=>void;busy?:boolean}){
 if(meta.pages<=1&&meta.page<=1&&meta.page_size===25)return null;
 return <nav className="ff-pagination" aria-label="Phân trang"><span>{meta.total.toLocaleString('vi-VN')} bản ghi · Trang {meta.page}/{meta.pages}</span><div className="ff-actions"><label>Số dòng<select aria-label="Số dòng mỗi trang" value={meta.page_size} disabled={busy} onChange={e=>onChange(1,Number(e.target.value))}>{[10,25,50,100].map(n=><option key={n} value={n}>{n}</option>)}</select></label><button className="ff-button" disabled={busy||meta.page<=1} onClick={()=>onChange(meta.page-1,meta.page_size)}>Trang trước</button><button className="ff-button" disabled={busy||meta.page>=meta.pages} onClick={()=>onChange(meta.page+1,meta.page_size)}>Trang sau</button></div></nav>
}
const names:Record<string,string>={requests:'Yêu cầu',trips:'Chuyến xe',vehicles:'Phương tiện',drivers:'Tài xế',locations:'Điểm phục vụ',route_proposals:'Đề nghị đổi tuyến'};
export function WorkspacePagination({resources,meta,params,setParams,busy}:{resources:string[];meta:Record<string,PageMeta>;params:Record<string,string>;setParams:(value:Record<string,string>)=>void;busy:boolean}){
 const [active,setActive]=useState(resources[0]),[term,setTerm]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState('');
 const resource=resources.includes(active)?active:resources[0];
 useEffect(()=>{setTerm(params[resource+'_q']||'');setFrom(params.date_from||'');setTo(params.date_to||'')},[resource,params]);
 if(!resource||!meta[resource])return null;
 const applied=resources.some(r=>params[r+'_q']||(meta[r]?.page??1)>1)||(resources.includes('trips')&&(params.date_from||params.date_to));
 if(resources.length===1&&!meta[resource].total&&!applied)return null;
 const pages=meta[resource].pages;
 return <details className="ff-data-controls" open={Boolean(applied)}>
 <summary>Tìm kiếm và lọc{applied?' · Đang áp dụng':''}{pages>1?' · Trang '+meta[resource].page+'/'+pages:''}</summary><form className="ff-actions" onSubmit={e=>{e.preventDefault();setParams({...params,[resource+'_q']:term,[resource+'_page']:'1',...(resource==='trips'?{date_from:from,date_to:to}:{})})}}>{resources.length>1&&<label>Danh sách<select aria-label="Danh sách phân trang" value={resource} onChange={e=>setActive(e.target.value)}>{resources.map(r=><option key={r} value={r}>{names[r]}</option>)}</select></label>}<label>Tìm trên toàn bộ danh sách<input aria-label="Tìm trên toàn bộ danh sách" value={term} maxLength={100} placeholder={resource==='trips'?'Mã chuyến, biển số, tài xế, điểm đi qua':'Mã hoặc tên'} onChange={e=>setTerm(e.target.value)}/></label>{resource==='trips'&&<><label>Lịch từ ngày<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>Lịch đến ngày<input type="date" value={to} min={from} onChange={e=>setTo(e.target.value)}/></label></>}<button className="ff-button" disabled={busy}>Tìm dữ liệu</button>{(params[resource+'_q']||(resource==='trips'&&(from||to)))&&<button type="button" className="ff-button" onClick={()=>setParams({...params,[resource+'_q']:'',[resource+'_page']:'1',...(resource==='trips'?{date_from:'',date_to:''}:{})})}>Xóa bộ lọc</button>}</form><Pagination meta={meta[resource]} busy={busy} onChange={(page,size)=>setParams({...params,[resource+'_page']:String(page),[resource+'_size']:String(size)})}/></details>
}
