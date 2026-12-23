import {useEffect,useRef,useState} from 'react';
import {LocateFixed,MapPin,Search} from 'lucide-react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {streetQuery,sameStreet,needsPin} from './addressMatch';
import {api} from './api';

export type BookingPoint={label:string;latitude:number;longitude:number;source:'pin'|'search'|'gps'};
export default function BookingLocation({label,value,onChange,gps=false,attempted=false}:{attempted?:boolean;label:string;value:BookingPoint|null;onChange:(p:BookingPoint|null)=>void;gps?:boolean}){
 const [text,setText]=useState(value?.label||''),[results,setResults]=useState<BookingPoint[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[showMap,setShowMap]=useState(false);
 const [focusPoint,setFocusPoint]=useState<BookingPoint|null>(null);
 const element=useRef<HTMLDivElement>(null),map=useRef<L.Map|null>(null),marker=useRef<L.CircleMarker|null>(null),textRef=useRef(text);
 textRef.current=text;
 function choose(p:BookingPoint){setFocusPoint(null);onChange(p);setText(p.label);setResults([]);setError('')}
 async function search(){
  if(busy)return;
  if(text.trim().length<3){setError('Nhập địa chỉ kèm tỉnh/thành, hoặc chọn trên bản đồ.');return}
  setBusy(true);setError('');setResults([]);
  try{
   const query=text.trim();
   const lookup=(q:string)=>api<{items:Omit<BookingPoint,'source'>[]}>('/maps/search-place',{method:'POST',body:JSON.stringify({query:q})});
   let r=await lookup(query);
   const street=streetQuery(query);
   if(street){
    r.items=r.items.filter(p=>sameStreet(query,p.label));
    if(!r.items.length&&textRef.current.trim()===query){
     r=await lookup(street.join(', '));
     r.items=r.items.filter(p=>sameStreet(query,p.label));
    }
    r.items.sort((a,b)=>Number(needsPin(query,a.label))-Number(needsPin(query,b.label)));
   }
   if(textRef.current.trim()!==query)return;
   setResults(r.items.map(p=>({...p,source:'search'})));
   if(!r.items.length)setError('Chưa tìm thấy. Thử nhập tên đường, thành phố hoặc đặt ghim trên bản đồ.');
  }
  catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 function locate(){
  if(!navigator.geolocation){setError('Thiết bị không hỗ trợ định vị. Bạn có thể nhập địa chỉ hoặc chọn trên bản đồ.');return}
  setBusy(true);setError('');navigator.geolocation.getCurrentPosition(p=>{
   setBusy(false);if(p.coords.accuracy>200){setError('Vị trí chưa đủ chính xác. Chọn lại trên bản đồ để xác nhận điểm đón.');setShowMap(true);return}
   choose({label:'Vị trí hiện tại của tôi',latitude:p.coords.latitude,longitude:p.coords.longitude,source:'gps'});
  },()=>{setBusy(false);setError('Chưa lấy được vị trí. Cho phép định vị hoặc nhập địa chỉ.')},{enableHighAccuracy:true,timeout:15000,maximumAge:0});
 }
 useEffect(()=>{
  if(!showMap||!element.current)return;
  const m=L.map(element.current,{center:value?[value.latitude,value.longitude]:[10.776,106.7],zoom:value?15:12,scrollWheelZoom:false});map.current=m;
  let alive=true;
  api<{tile_url:string;attribution:string}>('/maps/config').then(c=>{if(alive)L.tileLayer(c.tile_url,{attribution:c.attribution,maxZoom:19}).addTo(m)}).catch(()=>setError('Không tải được nền bản đồ. Thử tìm bằng địa chỉ.'));
  m.on('click',(e:L.LeafletMouseEvent)=>{
   if(e.latlng.lat<6||e.latlng.lat>24||e.latlng.lng<101||e.latlng.lng>118){setError('Hãy chọn điểm trong Việt Nam.');return}
   choose({label:textRef.current.trim()||'Điểm đã chọn trên bản đồ',latitude:e.latlng.lat,longitude:e.latlng.lng,source:'pin'});
  });
  const observer=new ResizeObserver(()=>m.invalidateSize());observer.observe(element.current);
  return()=>{alive=false;observer.disconnect();m.remove();map.current=null;marker.current=null};
 },[showMap]);
 useEffect(()=>{const m=map.current;if(!m)return;marker.current?.remove();if(value){marker.current=L.circleMarker([value.latitude,value.longitude],{radius:8,color:'#256147',fillOpacity:1}).addTo(m);m.setView([value.latitude,value.longitude],value.source==='pin'?Math.max(15,m.getZoom()):15)}},[value,showMap]);
 useEffect(()=>{
  if(showMap&&focusPoint)map.current?.setView([focusPoint.latitude,focusPoint.longitude],17);
 },[showMap,focusPoint]);
 return <section className="ff-booking-place" aria-label={label}>
  <label>{label}<div className="ff-booking-search"><MapPin size={18}/><input aria-label={label} aria-invalid={attempted&&!value} enterKeyHint="search" value={text} placeholder="Số nhà, tên đường, tỉnh/thành" maxLength={200} onChange={e=>{setError('');setFocusPoint(null);setText(e.target.value);onChange(null);setResults([])}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void search()}}}/><button type="button" className="ff-icon" aria-label={`Tìm ${label.toLowerCase()}`} disabled={busy} onClick={()=>void search()}><Search size={17}/>Tìm</button></div></label>
  <div className="ff-booking-place-actions">{gps&&<button type="button" className="ff-button" disabled={busy} onClick={locate}><LocateFixed size={16}/>Dùng vị trí của tôi</button>}<button type="button" className="ff-button" onClick={()=>setShowMap(v=>!v)}>{showMap?'Ẩn bản đồ':'Chọn trên bản đồ'}</button></div>
  {!value&&!busy&&!error&&!results.length&&!showMap&&(attempted||text.trim())&&<p className="ff-place-hint" role={attempted?'alert':'status'}>{text.trim()?'Bấm Tìm rồi chọn một địa chỉ trong danh sách.':'Nhập địa chỉ hoặc chọn điểm trên bản đồ.'}</p>}
  {busy&&<p role="status">Đang tìm vị trí…</p>}{error&&<p role="alert">{error}</p>}
  {results.length>0&&<ul className="ff-booking-results">{results.map((p,i)=><li key={i}><button type="button" onClick={()=>{
    if(needsPin(text,p.label)){
      onChange(null);
      setResults([]);
      setShowMap(true);
      setError('Mới tìm được tên đường. Chạm đúng số nhà trên bản đồ để xác nhận.');
      setFocusPoint(p);
    }else choose(p);
  }}>{p.label}{needsPin(text,p.label)&&<strong> · Cần ghim số nhà</strong>}</button></li>)}</ul>}
  {value&&<p className="ff-booking-selected" role="status">Đã chọn: {value.label}</p>}
  {showMap&&<>{!error&&<p className="ff-footnote">Chạm vào bản đồ để đặt hoặc di chuyển ghim.</p>}<div className="ff-booking-map" ref={element}/></>}
 </section>;
}
