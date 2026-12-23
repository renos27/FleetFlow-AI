import {useCallback,useEffect,useRef,useState} from 'react';
import {LocateFixed} from 'lucide-react';
import type {FleetTrip} from './operations-types';
import {trackDriver} from './driverGps';
import './driverSharing.css';

export function useDriverSharing(trips?:FleetTrip[]){
 const [active,setActive]=useState<{id:string;code:string;message:string}|null>(null);
 const [notice,setNotice]=useState('');
 const cleanup=useRef<(()=>void)|null>(null);
 const mounted=useRef(false);
 const stop=useCallback((message:string)=>{
   cleanup.current?.();
   cleanup.current=null;
   setActive(null);
   setNotice(message);
 },[]);
 useEffect(()=>{
   mounted.current=true;
   return ()=>{mounted.current=false;cleanup.current?.();cleanup.current=null};
 },[]);
 const status=trips?.find(t=>t.id===active?.id)?.status;
 useEffect(()=>{
   if(active && (status==='completed'||status==='cancelled'))stop('Đã kết thúc chuyến và dừng GPS.');
 },[active,status,stop]);
 function start(trip:FleetTrip){
   if(!mounted.current||cleanup.current)return;
   if(!window.isSecureContext||!navigator.geolocation){
     setNotice('Cần mở FleetFlow qua HTTPS trên thiết bị hỗ trợ GPS.');return;
   }
   setNotice('');
   const update=(message:string)=>setActive({id:trip.id,code:trip.code,message});
   update('Đang xin quyền và chờ vị trí đầu tiên…');
   let ended=false;
   const dispose=trackDriver(trip.id,update,message=>{ended=true;stop(message)});
   if(!ended)cleanup.current=dispose;
 }
 return {active,notice,start,stop};
}
type Sharing=ReturnType<typeof useDriverSharing>;
export function SharingStatus({gps}:{gps:Sharing}){
 if(!gps.active)return gps.notice?<p role="status" className="ff-driver-gps">{gps.notice}</p>:null;
 return <section className="ff-driver-gps" aria-label="Chia sẻ vị trí">
  <div><strong><LocateFixed size={18}/> GPS · {gps.active.code}</strong>
  <p role="status">{gps.active.message}</p>
  <small>Giữ trang và màn hình mở. Phiên kéo dài tối đa 8 giờ.</small></div>
  <button className="ff-button" onClick={()=>gps.stop('Thiết bị này đã dừng gửi vị trí.')}>Dừng chia sẻ GPS</button>
 </section>
}
export function DriverStart({trip,gps,busy,run}:{trip:FleetTrip;gps:Sharing;busy:boolean;run:(path:string,data:unknown,message:string)=>Promise<boolean>}){
 const [share,setShare]=useState(true);
 const planned=trip.status==='planned';
 if(!planned&&(trip.status!=='in_progress'||gps.active?.id===trip.id))return null;
 if(gps.active)return <p className="ff-driver-gps">Dừng GPS của chuyến {gps.active.code} trước khi chia sẻ cho chuyến này.</p>;
 async function begin(){
   if(planned){
     const saved=await run('/trips/'+trip.id+'/stop-event',{trip_version:trip.version,seq:trip.current_seq+1,event:'arrival'},'Đã bắt đầu chuyến và ghi giờ đến điểm đầu.');
     if(!saved||!share)return;
   }
   gps.start(trip);
 }
 return <section className="ff-driver-gps">
  <div><strong>{planned?'Điểm đầu · '+trip.stops[trip.current_seq]?.name:'GPS chưa bật trên thiết bị này'}</strong>
   {planned&&<p>Chỉ bắt đầu khi đã đến điểm đầu. Hệ thống sẽ ghi giờ đến.</p>}
   {planned&&<label><input type="checkbox" checked={share} onChange={e=>setShare(e.target.checked)} disabled={busy}/>Chia sẻ GPS từ thiết bị này</label>}
   {(!planned||share)&&<small>Điều phối, giám đốc và khách đã thanh toán của chuyến có thể xem vị trí. Bật GPS sẽ ngắt chia sẻ từ thiết bị trước.</small>}
  </div>
  <button type="button" className="ff-button ff-primary" disabled={busy} onClick={()=>void begin()}>
   {planned?(share?'Bắt đầu chuyến và bật GPS':'Bắt đầu chuyến'):'Bật GPS trên thiết bị này'}
  </button>
 </section>
}
