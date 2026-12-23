import {useState} from 'react'
import {ArrowRight,Camera,ChevronDown} from 'lucide-react'
import {dateTime,goodsNames,loadLabel,type FleetVehicle} from './operations-types'
import type {SubmitOperation} from './OperationalForms'
import './yard.css'

export function PhotoInput({save,onReading}:{onReading?:(busy:boolean)=>void;save?:(photo:string)=>void}){
 const [image,setImage]=useState(''),[error,setError]=useState(''),[reading,setReading]=useState(false)
 async function read(file:File){
  setError('');setReading(true);onReading?.(true);setImage('')
  try{
   if(file.size>15*1024*1024||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error()
   const bitmap=await createImageBitmap(file)
   const canvas=document.createElement('canvas')
   for(const width of [720,540,360,240]){
    const scale=Math.min(1,width/Math.max(bitmap.width,bitmap.height))
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    const ctx=canvas.getContext('2d')!
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
    const photo=canvas.toDataURL('image/jpeg',.79).split(',')[1]
    if(photo.length<=62000){bitmap.close();setImage(photo);save?.(photo);return}
   }
   bitmap.close();throw Error()
  }catch{setError('Hãy chọn ảnh JPG, PNG hoặc WebP tối đa 15 MB.')}
  finally{setReading(false);onReading?.(false)}
 }
 return <div className="yard-photo">
  <label className="ff-button"><Camera size={16}/>{reading?'Đang đọc ảnh…':save?'Đổi ảnh xe':'Chọn ảnh xe (tùy chọn)'}
   <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={reading} onChange={e=>{const f=e.target.files?.[0];if(f)void read(f);e.target.value=''}}/>
  </label>
  {!save&&<><input type="hidden" name="photo" value={image}/>{image&&<img alt="Ảnh xe đã chọn" src={'data:image/jpeg;base64,'+image}/>}</>}
  {error&&<span role="alert">{error}</span>}
 </div>
}

function Illustration({truck}:{truck:boolean}){
 return <svg viewBox="0 0 260 104" aria-hidden="true">
  <ellipse cx="130" cy="89" rx="106" ry="5" fill="#224538" opacity=".13"/>
  <path d="M31 67H228V82H31Z" fill="#203d38"/>
  {truck?<g>
   <rect x="26" y="12" width="143" height="61" rx="4" fill="#fdfefd" stroke="#90aa9d"/>
   <path d="M29 64H143L168 41V73H29Z" fill="#bfdf86"/>
   <path d="M175 28H208Q217 28 220 37L233 59V78H175Z" fill="#237054"/>
   <path d="M189 34H213L225 55H189Z" fill="#183b3d"/><path d="M191 35H204L192 52Z" fill="#bad9d1"/>
   <path d="M185 61h9M228 68h6" stroke="#ffe5a8" strokeWidth="4"/>
   <text x="48" y="49" fontSize="19" fontWeight="800" fill="#195b45">fleetflow</text>
  </g>:<g>
   <path d="M23 76V33Q23 17 39 17H206Q221 17 225 30L236 61V78H23Z" fill="#217154"/>
   <path d="M23 58H145L190 42L151 70H23Z" fill="#c4ea90"/>
   <path d="M31 48V29Q31 24 39 24H216L227 48Z" fill="#183a3b"/>
   {[55,84,113,142,171,200].map(x=><path key={x} d={'M'+x+' 24v24'} stroke="#55917f" strokeWidth="3"/>)}
   <path d="M203 25H215L225 47H203Z" fill="#a9ccc4"/><rect x="179" y="53" width="22" height="23" rx="2" fill="#163936"/><path d="M227 66h8" stroke="#fff2b4" strokeWidth="5"/>
  </g>}
  {(truck?[53,82,206]:[60,166]).map(x=><g key={x}><circle cx={x} cy="78" r="13" fill="#192e2a"/><circle cx={x} cy="78" r="7" fill="#dce4dc"/><circle cx={x} cy="78" r="3" fill="#708c80"/></g>)}
 </svg>
}

export function VehicleYard({cargo,rows,book,edit,archive,toggle,run,busy,manual}:{
 cargo:(v:FleetVehicle)=>void;rows:FleetVehicle[];book:(v:FleetVehicle)=>void;edit:(v:FleetVehicle)=>void;archive:boolean;toggle:()=>void;run:SubmitOperation;busy:boolean;manual:()=>void
}){
 if(rows.some(v=>v.image===undefined))return <p className="yard-tools" role="status">Đang kiểm tra lịch xe…</p>
 return <>
 <div className="yard-tools">
  <span>{archive?'Khôi phục xe để lập chuyến mới.':'Chọn xe sẵn sàng để lập chuyến.'}</span>
  <div>{!archive&&<button className="ff-text-button" onClick={manual}>Lập lịch thủ công</button>}
  <button className="ff-button" onClick={toggle}>{archive?'Về đội xe':'Xe đã ngừng dùng'}</button></div>
 </div>
 {!rows.length&&<p>{archive?'Chưa có xe ngừng dùng.':'Không tìm thấy xe. Bạn có thể thêm xe hoặc đổi bộ lọc.'}</p>}
 <div className="yard-grid">{rows.filter(v=>(v.status==="inactive")===archive).map(v=>{
  const trip=v.journey, retired=v.status==='inactive',ready=v.status==='active'&&!trip&&v.image!==undefined
  const status=retired?'Ngừng dùng':v.status==='maintenance'?'Bảo trì':trip?.status==='in_progress'?'Đang bận':trip?'Đã có lịch':ready?'Sẵn sàng':'Đang tải…'
  const state=(status:string)=>run('/vehicles/'+v.id+'/state',{status},'Đã cập nhật xe '+v.plate+'.','PUT')
  return <article key={v.id} className={'yard-card'+(ready?'':' unavailable')}>
   <button className="yard-book" disabled={busy||!ready} onClick={()=>book(v)}>
    <span className="yard-top"><b>{v.plate}</b><span>{status}</span></span>
    <span className="yard-art">{v.image?<img src={'/api/vehicles/'+v.id+'/photo?v='+v.image} alt=""/>:<Illustration truck={v.kind==='cargo'}/>}</span>
    <strong>{v.name}</strong>
    <span>{v.kind==='cargo'?'Xe tải':'Xe khách'} · {loadLabel(v)}</span>
    {!!v.features.length&&<span>{v.features.map(f=>goodsNames[f]||f).join(' · ')}</span>}
    {v.min_temp!=null&&<span>{v.min_temp} đến {v.max_temp} °C</span>}
    {trip&&<span className="yard-itinerary">{trip.origin} → {trip.destination}<br/>{trip.code} · {dateTime(trip.start)}</span>}
    {ready&&<span className="yard-cta">Lập chuyến <ArrowRight size={16}/></span>}
   </button>
   <details><summary>Hồ sơ xe <ChevronDown size={15}/></summary>
    <PhotoInput save={photo=>void run('/vehicles/'+v.id+'/photo',{photo},'Đã lưu ảnh xe.','PUT')}/>
    {v.kind==='cargo'&&!retired&&<button className="ff-button" onClick={()=>cargo(v)}>Khoang và quy tắc xếp hàng</button>}
    {v.kind==='cargo'&&!retired&&<button className="ff-text-button" onClick={()=>edit(v)}>Điều kiện chở hàng</button>}
    {!trip&&<button className="ff-button" disabled={busy} onClick={()=>void state(v.status==='active'?'maintenance':'active')}>{retired?'Khôi phục xe':ready?'Chuyển bảo trì':'Đưa vào hoạt động'}</button>}
    {!trip&&!retired&&<button className="ff-text-button yard-remove" disabled={busy} onClick={()=>{if(window.confirm('Gỡ '+v.plate+' khỏi đội xe? Lịch sử được giữ lại và bạn có thể khôi phục xe.'))void state('inactive')}}>Gỡ khỏi đội xe</button>}
   </details>
  </article>
 })}</div></>
}
