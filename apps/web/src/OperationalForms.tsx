import {PhotoInput} from "./VehicleYard";
import { useEffect, useId, useRef, useState, lazy, Suspense } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bus,
  Plus,
  Truck,
  X,
} from "lucide-react";
import type { Location, User } from "./types";
import type {
  FleetRequest,
  FleetTrip,
  FleetVehicle,
  RouteProposal,
  Workspace,
} from "./operations-types";
import {RemoteSelect} from "./RemoteSelect";
import type {PreciseAddress} from './AddressPicker';
const AddressPicker=lazy(()=>import('./AddressPicker'));
const QuickBooking=lazy(()=>import('./QuickBooking'));
function AddressLoading(){return <p role="status">Đang mở bản đồ chọn điểm…</p>}
import {api} from './api';
import {RerouteAssistant,SavedDrafts} from './AiOperations';
import { goodsNames, localDateTime, toIso, tomorrow } from "./operations-types";

export type SubmitOperation = (
  path: string,
  data: unknown,
  message: string,
  method?: string,
) => Promise<boolean>;
export function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId();
  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.showModal();
    return () => {
      ref.current?.close();
      document.body.style.overflow = old;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="ff-dialog"
      aria-labelledby={id}
      onCancel={close}
    >
      <div className="ff-dialog-head">
        <h2 id={id}>{title}</h2>
        <button className="ff-icon" aria-label="Đóng cửa sổ" onClick={close}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function CargoFields({
  vehicle = false,
  initial,
}: {
  vehicle?: boolean;
  initial?: {features?: string[]; min_temp?: number | null; max_temp?: number | null};
}) {
  const [features, setFeatures] = useState<string[]>(initial?.features || []),
    [temp, setTemp] = useState(initial?.min_temp != null);
  const fields = vehicle
    ? {
        frozen: "Khoang lạnh / đông lạnh",
        fragile: "Trang bị bảo vệ hàng dễ vỡ",
        ventilated: "Khoang thông gió",
      }
    : goodsNames;
  return (
    <>
      <fieldset>
        <legend>
          {vehicle ? "Điều kiện chuyên chở" : "Thuộc tính hàng hóa"}
        </legend>
        <div className="ff-checkboxes">
          {Object.entries(fields).map(([key, label]) => (
            <label key={key}>
              <input
                name={vehicle ? "features" : "goods"}
                type="checkbox"
                value={key}
                checked={features.includes(key)}
                onChange={(e) => {
                  setFeatures(
                    e.target.checked
                      ? [...features, key]
                      : features.filter((f) => f !== key),
                  );
                  if (key === "frozen") setTemp(e.target.checked);
                }}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      {!vehicle && (
        <label className="ff-check-label">
          <input
            type="checkbox"
            checked={temp}
            disabled={features.includes("frozen")}
            onChange={(e) => setTemp(e.target.checked)}
          />
          Có yêu cầu nhiệt độ bảo quản
        </label>
      )}
      {(temp || features.includes("frozen")) && (
        <div className="ff-form-grid">
          <label>
            Nhiệt độ thấp nhất (°C)
            <input
              name="min_temp"
              type="number"
              min="-40"
              max="40"
              step="0.1"
              defaultValue={initial?.min_temp ?? -22}
              required
            />
          </label>
          <label>
            Nhiệt độ cao nhất (°C)
            <input
              name="max_temp"
              type="number"
              min="-40"
              max="40"
              step="0.1"
              defaultValue={initial?.max_temp ?? -18}
              required
            />
          </label>
        </div>
      )}
      {!vehicle && (
        <p className="ff-footnote">
          Khai báo điều kiện thực tế; trái cây không mặc định phải dùng xe lạnh.
        </p>
      )}
    </>
  );
}
export function cargoPayload(f: FormData, vehicle = false) {
  return {
    [vehicle ? "features" : "goods"]: f.getAll(vehicle ? "features" : "goods"),
    min_temp: f.has("min_temp") ? Number(f.get("min_temp")) : null,
    max_temp: f.has("max_temp") ? Number(f.get("max_temp")) : null,
  };
}

type RequestFormProps={startKind?:"cargo"|"passenger";initial?:FleetRequest;locations:Location[];user:User;run:SubmitOperation;busy:boolean;close:()=>void};
export function RequestForm(props:RequestFormProps){
 const [draft,setDraft]=useState<Partial<FleetRequest>|undefined>(),[revision,setRevision]=useState(0),[saved,setSaved]=useState(0);
 if(props.user.role==='customer')return <Suspense fallback={<AddressLoading/>}><QuickBooking startKind={props.startKind} initial={props.initial} run={props.run} busy={props.busy} close={props.close}/></Suspense>;
 return <>{!props.initial&&<SavedDrafts reloadKey={saved} onApply={fields=>{setDraft(fields as Partial<FleetRequest>);setRevision(v=>v+1)}}/>}<RequestFields key={revision} {...props} draft={draft} onDraftSaved={()=>setSaved(v=>v+1)}/></>;
}
function RequestFields({
  locations,
  user,
  run,
  busy,
  close,
  initial,
  draft,onDraftSaved,
}: {
  draft?:Partial<FleetRequest>;onDraftSaved:()=>void;
  initial?: FleetRequest;
  locations: Location[];
  user: User;
  run: SubmitOperation;
  busy: boolean;
  close: () => void;
}) {
  const base=initial||draft;
  const [kind, setKind] = useState(base?.kind || "passenger");
  const [pickupAddress,setPickupAddress]=useState<PreciseAddress|null>(base?.pickup_address||null),[dropoffAddress,setDropoffAddress]=useState<PreciseAddress|null>(base?.dropoff_address||null),[addressError,setAddressError]=useState('');
  const [pickup,setPickup]=useState(base?.pickup_id||locations.find(l=>l.code==="DNA")?.id||""),[dropoff,setDropoff]=useState(base?.dropoff_id||locations.find(l=>l.code==="NTR")?.id||"");
  const day = tomorrow();
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if(!pickupAddress||!dropoffAddress){setAddressError('Hãy chọn đủ tỉnh/phường, số nhà/đường và ghim cho cả điểm đón và điểm trả.');return}
    const data = {
      kind,
      contact_name: f.get("contact_name"),
      pickup_id: f.get("pickup_id"),
      dropoff_id: f.get("dropoff_id"),
      pickup_address:(({display,...v})=>v)(pickupAddress),
      dropoff_address:(({display,...v})=>v)(dropoffAddress),
      pickup_earliest: toIso(String(f.get("pickup_earliest"))),
      pickup_latest: toIso(String(f.get("pickup_latest"))),
      delivery_latest: toIso(String(f.get("delivery_latest"))),
      seats: kind === "passenger" ? Number(f.get("seats")) : 0,
      kg: kind === "cargo" ? Number(f.get("kg")) : 0,
      m3: kind === "cargo" ? Number(f.get("m3")) : 0,
      note: f.get("note"),
      ...(kind === "cargo"
        ? cargoPayload(f)
        : { goods: [], min_temp: null, max_temp: null }),
    };
    if (await run(initial ? `/requests/${initial.id}` : "/requests", {...data, ...(initial ? {request_version: initial.version} : {})}, "Đã lưu yêu cầu vận chuyển.", initial ? "PUT" : "POST")) close();
  }
  return (
    <form className="ff-form" onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend>Loại vận chuyển</legend>
        <div className="ff-kind-choice">
          <button
            type="button"
            className={kind === "passenger" ? "is-selected" : ""}
            aria-pressed={kind === "passenger"}
            onClick={() => setKind("passenger")}
          >
            <Bus size={19} />
            Chở người
          </button>
          <button
            type="button"
            className={kind === "cargo" ? "is-selected" : ""}
            aria-pressed={kind === "cargo"}
            onClick={() => setKind("cargo")}
          >
            <Truck size={19} />
            Chở hàng
          </button>
        </div>
      </fieldset>
      <label>
        Người liên hệ
        <input
          name="contact_name"
          minLength={2}
          maxLength={80}
          defaultValue={base?.contact_name ?? (user.role === "customer" ? user.name : "")}
          required
        />
      </label>
      <div className="ff-form-grid">
        <RemoteSelect resource="/locations" label="Chặng đón trên lịch xe" name="pickup_id" value={pickup} onChange={setPickup} initialLabel={base?.pickup||locations.find(l=>l.id===pickup)?.name}/>
        <RemoteSelect resource="/locations" label="Chặng trả trên lịch xe" name="dropoff_id" value={dropoff} onChange={setDropoff} initialLabel={base?.dropoff||locations.find(l=>l.id===dropoff)?.name}/>
        <label>
          Đón từ
          <input
            type="datetime-local"
            name="pickup_earliest"
            defaultValue={initial ? localDateTime(initial.pickup_earliest) : `${day}T10:00`}
            required
          />
        </label>
        <label>
          Đón trước
          <input
            type="datetime-local"
            name="pickup_latest"
            defaultValue={initial ? localDateTime(initial.pickup_latest) : `${day}T10:45`}
            required
          />
        </label>
        <label>
          Hạn trả / đến nơi
          <input
            type="datetime-local"
            name="delivery_latest"
            defaultValue={initial ? localDateTime(initial.delivery_latest) : `${day}T16:00`}
            required
          />
        </label>
      </div>
      <p className="ff-footnote">Chặng trên lịch dùng để kiểm tra xe và tính cước. Điều phối cần xem địa chỉ/ghim bên dưới trước khi chấp thuận đón/giao tận nơi; chọn ghim chưa tự thêm điểm vào tuyến xe.</p>
      <Suspense fallback={<AddressLoading/>}><AddressPicker label="Địa chỉ đón / nhận hàng" value={pickupAddress} onChange={setPickupAddress}/></Suspense>
      <Suspense fallback={<AddressLoading/>}><AddressPicker label="Địa chỉ trả / giao hàng" value={dropoffAddress} onChange={setDropoffAddress}/></Suspense>
      {addressError&&<p role="alert" className="ff-alert">{addressError}</p>}
      {kind === "passenger" ? (
        <label>
          Số hành khách
          <input
            name="seats"
            type="number"
            min="1"
            max="100"
            defaultValue={base?.seats ?? 2}
            required
          />
        </label>
      ) : (
        <>
          <div className="ff-form-grid">
            <label>
              Khối lượng (kg)
              <input
                name="kg"
                type="number"
                min="0.1"
                max="100000"
                step="0.1"
                defaultValue={base?.kg ?? 100}
                required
              />
            </label>
            <label>
              Thể tích (m³)
              <input
                name="m3"
                type="number"
                min="0.01"
                max="200"
                step="0.01"
                defaultValue={base?.m3 ?? 1}
                required
              />
            </label>
          </div>
          <CargoFields initial={base ? {features: base.goods||[], min_temp: base.min_temp??null, max_temp: base.max_temp??null} : undefined} />
        </>
      )}
      <label>
        Ghi chú
        <textarea name="note" rows={3} maxLength={500} defaultValue={base?.note} />
      </label>
      <div className="ff-form-end">
        <span>Điều phối kiểm tra trước khi phân công.</span>
        <button type="button" className="ff-button" disabled={busy} onClick={async e=>{
          const form=e.currentTarget.form;if(!form)return;const f=new FormData(form);
          const fields:Record<string,unknown>={kind,seats:kind==='passenger'?Number(f.get('seats')):0,kg:kind==='cargo'?Number(f.get('kg')):0,m3:kind==='cargo'?Number(f.get('m3')):0,note:f.get('note')||'',...(kind==='cargo'?cargoPayload(f):{})};
          for(const k of ['contact_name','pickup_id','dropoff_id'])if(String(f.get(k)||'').trim())fields[k]=f.get(k);
          for(const k of ['pickup_earliest','pickup_latest','delivery_latest'])if(f.get(k))fields[k]=toIso(String(f.get(k)));
          if(pickupAddress){const {display,...v}=pickupAddress;fields.pickup_address=v}if(dropoffAddress){const {display,...v}=dropoffAddress;fields.dropoff_address=v}
          try{await api('/request-drafts',{method:'POST',body:JSON.stringify({fields})});onDraftSaved();setAddressError('Đã lưu bản nháp riêng trên server; chưa gửi yêu cầu.')}catch(err){setAddressError((err as Error).message)}
        }}>Lưu nháp</button>
        <button className="ff-button ff-primary" disabled={busy}>
          {busy ? "Đang lưu…" : initial ? "Lưu thay đổi" : "Gửi yêu cầu"}
          <ArrowRight size={16} />
        </button>
      </div>
    </form>
  );
}
type EditableStop = { location_id: string; arrival: string; departure?:string };
export function RouteEditor({
  stops,
  setStops,
  locations,
  locked = 0,
  disabled = false,
}: {
  stops: EditableStop[];
  setStops: (s: EditableStop[]) => void;
  locations: Location[];
  locked?: number;
  disabled?: boolean;
}) {
  const [place,setPlace]=useState<PreciseAddress|null>(null),[placeName,setPlaceName]=useState(''),[placeBusy,setPlaceBusy]=useState(false),[placeError,setPlaceError]=useState(''),[created,setCreated]=useState<Record<string,string>>({});
  async function addPlace(){if(!place||placeName.trim().length<2){setPlaceError('Nhập tên điểm và chọn địa chỉ/ghim đầy đủ.');return}setPlaceBusy(true);setPlaceError('');try{const r=await api<Location>('/locations',{method:'POST',body:JSON.stringify({code:'P'+crypto.randomUUID().replaceAll('-','').slice(0,10).toUpperCase(),name:placeName.trim(),address:(place.display||place.street).slice(0,250),latitude:place.latitude,longitude:place.longitude})});setCreated(v=>({...v,[r.id]:r.name}));setStops([...stops,{location_id:r.id,arrival:stops.at(-1)?.arrival||`${tomorrow()}T16:00`}]);setPlaceName('');setPlaceError('Đã thêm điểm vào danh mục và cuối tuyến. Chỉnh giờ dự kiến trước khi lưu chuyến.')}catch(e){setPlaceError((e as Error).message)}finally{setPlaceBusy(false)}}
  function change(i: number, key: keyof EditableStop, value: string) {
    setStops(
      stops.map((s, index) => (index === i ? { ...s, [key]: value } : s)),
    );
  }
  function move(i: number, delta: number) {
    const copy = [...stops];
    [copy[i], copy[i + delta]] = [copy[i + delta], copy[i]];
    setStops(copy);
  }
  return (
    <fieldset disabled={disabled} className="ff-route-editor">
      <legend>Thứ tự điểm dừng và giờ dự kiến</legend>
      {stops.map((s, i) => (
        <div className="ff-route-edit-row" key={i}>
          <span>{i + 1}</span>
          <RemoteSelect resource="/locations" label={`Điểm dừng ${i+1}`} value={s.location_id} disabled={i<locked} onChange={value=>change(i,"location_id",value)} initialLabel={created[s.location_id]||locations.find(l=>l.id===s.location_id)?.name}/>
          <label>
            <span className="sr-only">Giờ qua điểm {i + 1}</span>
            <input
              type="datetime-local"
              value={s.arrival}
              disabled={i < locked}
              onChange={(e) => change(i, "arrival", e.target.value)}
              required
            />
          </label>
          <label>Giờ rời dự kiến<input type="datetime-local" value={s.departure||''} disabled={i<locked} min={s.arrival} onChange={e=>change(i,"departure",e.target.value)}/></label>
          <div>
            <button
              className="ff-icon"
              type="button"
              aria-label={`Đưa điểm ${i + 1} lên`}
              disabled={i <= locked}
              onClick={() => move(i, -1)}
            >
              <ArrowUp size={15} />
            </button>
            <button
              className="ff-icon"
              type="button"
              aria-label={`Đưa điểm ${i + 1} xuống`}
              disabled={i < locked || i === stops.length - 1}
              onClick={() => move(i, 1)}
            >
              <ArrowDown size={15} />
            </button>
            <button
              className="ff-icon"
              type="button"
              aria-label={`Bỏ điểm ${i + 1}`}
              disabled={i < locked || stops.length <= 2}
              onClick={() => setStops(stops.filter((_, index) => index !== i))}
            >
              <X size={15} />
            </button>
          </div>
        </div>
      ))}
      <button
        className="ff-button"
        type="button"
        disabled={stops.length >= 24}
        onClick={() =>
          setStops([
            ...stops,
            {
              location_id: "",
              arrival: stops.at(-1)?.arrival || `${tomorrow()}T16:00`,
            },
          ])
        }
      >
        <Plus size={16} />
        Thêm điểm dừng
      </button>
      <details className="ff-inline-place"><summary>Thêm điểm mới theo địa chỉ toàn quốc</summary><label>Tên bến / điểm dừng<input value={placeName} maxLength={80} onChange={e=>setPlaceName(e.target.value)}/></label><Suspense fallback={<AddressLoading/>}><AddressPicker label="Địa chỉ điểm dừng mới" value={place} onChange={setPlace}/></Suspense><button type="button" className="ff-button" disabled={placeBusy||stops.length>=24} onClick={()=>void addPlace()}>{placeBusy?'Đang thêm…':'Lưu điểm và thêm vào tuyến'}</button>{placeError&&<p role="status">{placeError}</p>}</details>
      {locked > 0 && (
        <p className="ff-footnote">
          Các điểm đã đi qua hoặc đóng nhận được giữ nguyên trong lịch sử.
        </p>
      )}
    </fieldset>
  );
}
function inputStops(stops: EditableStop[]) {
  return stops.map((s) => ({
    location_id: s.location_id,
    arrival: toIso(s.arrival),
      departure:s.departure?toIso(s.departure):null,
  }));
}
type SavedRoute={id:string;own:boolean;code:string;driver_id:string;driver:string;stops:(EditableStop&{name:string})[]};
function moveRoute(route:SavedRoute,start:string){
  const delta=Date.parse(toIso(start))-Date.parse(route.stops[0].arrival);
  const shift=(s:string)=>localDateTime(new Date(Date.parse(s)+delta).toISOString());
  return route.stops.map(s=>({location_id:s.location_id,arrival:shift(s.arrival),departure:s.departure?shift(s.departure):undefined}));
}
export function TripForm({
  data,
  run,
  busy,
  close,
  trip,
  profile,
}: {
  profile?:FleetVehicle;
  trip?: FleetTrip;
  data: Workspace;
  run: SubmitOperation;
  busy: boolean;
  close: () => void;
}) {
  const [vehicleId,setVehicleId]=useState(profile?.id||trip?.vehicle.id||""),[driverId,setDriverId]=useState(trip?.driver_id||"");
  const [autoCode]=useState(()=>profile?'FF-'+Date.now().toString(36).toUpperCase()+'-'+Math.floor(Math.random()*1000):undefined);
  const [routes,setRoutes]=useState<SavedRoute[]>([]);
  const [route,setRoute]=useState<SavedRoute>();
  const [loading,setLoading]=useState(!!profile);
  const [expanded,setExpanded]=useState(false);
  const [notice,setNotice]=useState('');
  const [start,setStart]=useState(tomorrow()+'T08:00');
  function choose(template?:SavedRoute){
    setRoute(template);setExpanded(false);
    if(!template){
      setStops([{location_id:'',arrival:tomorrow()+'T08:00'},{location_id:'',arrival:tomorrow()+'T14:30'}]);
      setDriverId('');return;
    }
    const time=tomorrow()+localDateTime(template.stops[0].arrival).slice(10);
    setStart(time);setStops(moveRoute(template,time));setDriverId(template.own?template.driver_id:'');
  }
  useEffect(()=>{
    if(!profile)return;
    const ctrl=new AbortController();
    api<SavedRoute[]>('/vehicles/'+profile.id+'/routes',{signal:ctrl.signal}).then(list=>{
      if(ctrl.signal.aborted)return;
      setRoutes(list);choose(list.find(r=>r.own));
    }).catch(()=>{if(!ctrl.signal.aborted)setNotice('Chưa tải được tuyến cũ. Bạn vẫn có thể nhập tuyến mới.')})
      .finally(()=>{if(!ctrl.signal.aborted)setLoading(false)});
    return ()=>ctrl.abort();
  },[profile?.id]);
  const initial = data.locations
    .filter((l) => ["HCM", "DNA", "BTH", "NTR"].includes(l.code))
    .sort(
      (a, b) =>
        ["HCM", "DNA", "BTH", "NTR"].indexOf(a.code) -
        ["HCM", "DNA", "BTH", "NTR"].indexOf(b.code),
    );
  const [stops, setStops] = useState<EditableStop[]>(
    trip ? trip.stops.map(s => ({location_id:s.location_id,arrival:localDateTime(s.arrival)})) : !profile && initial.length >= 2
      ? initial.map((l, i) => ({
          location_id: l.id,
          arrival: `${tomorrow()}T${["08:00", "10:15", "12:00", "14:30"][i]}`,
        }))
      : [
          { location_id: "", arrival: `${tomorrow()}T08:00` },
          { location_id: "", arrival: `${tomorrow()}T14:30` },
        ],
  );
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (
      await run(
        trip ? `/trips/${trip.id}` : "/trips",
        {
          ...(trip ? {trip_version:trip.version} : {}),
          code: f.get("code"),
          ...(profile?{ready_only:true}:{}),
          vehicle_id: profile?.id||f.get("vehicle_id"),
          driver_id: f.get("driver_id"),
          stops: inputStops(stops),
        },
        "Đã lưu lịch chuyến.",
        trip ? "PUT" : "POST",
      )
    )
      close();
  }
  return (
    <form className="ff-form" onSubmit={submit}>
      {profile&&<div className="yard-route">
        {loading?<span role="status">Đang lấy lộ trình…</span>:<>
          {notice&&<span role="alert">{notice}</span>}
          {routes.length>0?<label>Lộ trình
            <select value={route?.id||''} onChange={e=>choose(routes.find(r=>r.id===e.target.value))}>
              <option value="">Tạo tuyến mới</option>
              {routes.map(r=><option key={r.id} value={r.id}>{r.own?'Xe này · ':''}{r.stops[0].name} → {r.stops.at(-1)?.name} · {r.code}</option>)}
            </select>
          </label>:!notice&&<span>Nhập lộ trình lần đầu để dùng lại cho chuyến sau.</span>}
          {route&&!expanded&&<>
            <label>Giờ khởi hành<input type="datetime-local" required value={start} min={localDateTime(new Date().toISOString())}
              onChange={e=>{const value=e.target.value;setStart(value);if(value)setStops(moveRoute(route,value))}}/></label>
            <span>{route.stops.map((s,i)=>s.name+' ('+stops[i]?.arrival.slice(11)+')').join(' → ')}</span>
            <button type="button" className="ff-text-button" onClick={()=>setExpanded(true)}>Chỉnh điểm dừng và thời gian</button>
          </>}
        </>}
      </div>}
      <label>
        Mã chuyến
        <input
          name="code" defaultValue={trip?.code||autoCode}
          required
          pattern="[A-Za-z0-9_-]+"
          maxLength={30}
          placeholder="Ví dụ: FF-T05"
        />
      </label>
      <div className="ff-form-grid">
        {profile?<div><strong>{profile.plate}</strong><br/>{profile.name}</div>:<RemoteSelect resource="/vehicles" label="Phương tiện" name="vehicle_id" value={vehicleId} onChange={setVehicleId} initialLabel={trip?.vehicle.plate}/>}
        <RemoteSelect resource="/drivers" label="Tài xế" name="driver_id" value={driverId} onChange={setDriverId} disabled={loading} initialLabel={trip?.driver||route?.driver}/>
      </div>
      {!loading&&(!route||expanded)&&<RouteEditor
        stops={stops}
        setStops={setStops}
        locations={data.locations}
        disabled={busy}
      />}
      <p className="ff-footnote">
        Kiểm tra trùng lịch xe và tài xế trước khi lưu. Thời gian dùng múi giờ
        Việt Nam.
      </p>
      <button className="ff-button ff-primary" disabled={busy||loading}>
        {busy ? "Đang lưu…" : "Lưu chuyến"}
      </button>
    </form>
  );
}
export function DriverRouteForm({
  trip,
  locations,
  run,
  busy,
  blocked,
}: {
  trip: FleetTrip;
  locations: Location[];
  run: SubmitOperation;
  busy: boolean;
  blocked: boolean;
}) {
  const [stops, setStops] = useState<EditableStop[]>(() =>
    trip.stops.map((s) => ({
      location_id: s.location_id,
      arrival: localDateTime(s.arrival),
      departure:s.departure?localDateTime(s.departure):undefined,
    })),
  );
  const [reason, setReason] = useState("");
  const [baseVersion,setBaseVersion]=useState(trip.version),[incidentSegment,setIncidentSegment]=useState(trip.stops[Math.min(trip.current_seq,trip.stops.length-1)]?.name||''),[incidentAt,setIncidentAt]=useState(localDateTime(new Date().toISOString()));
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (
      await run(
        `/trips/${trip.id}/route-proposals`,
        { trip_version: baseVersion, reason, stops: inputStops(stops),incident_segment:incidentSegment,incident_observed_at:toIso(incidentAt) },
        "Đã gửi đề nghị đổi tuyến để xét duyệt.",
      )
    )
      setReason("");
  }
  if (blocked)
    return (
      <p className="ff-description">
        Chuyến đang có đề nghị chờ duyệt. Tuyến đang áp dụng được giữ nguyên đến
        khi điều phối hoặc giám đốc chấp thuận.
      </p>
    );
  if (!["planned", "in_progress"].includes(trip.status))
    return (
      <p className="ff-description">
        Chuyến đã đóng, không thể đề nghị đổi tuyến.
      </p>
    );
  return (
    <form className="ff-form ff-inline-form" onSubmit={submit}>
      {baseVersion!==trip.version&&<p role="alert">Lịch/tiến độ vừa đổi. <button type="button" className="ff-button" onClick={()=>{setStops(trip.stops.map(s=>({location_id:s.location_id,arrival:localDateTime(s.arrival),departure:s.departure?localDateTime(s.departure):undefined})));setBaseVersion(trip.version)}}>Tải tuyến mới trước khi gửi</button></p>}
      <label>Vị trí / đoạn đường xảy ra sự cố<input value={incidentSegment} minLength={3} maxLength={200} required onChange={e=>setIncidentSegment(e.target.value)}/></label>
      <label>Thời điểm ghi nhận<input type="datetime-local" value={incidentAt} required onChange={e=>setIncidentAt(e.target.value)}/></label>
      <label>
        Lý do đổi tuyến
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          minLength={10}
          maxLength={600}
          required
          placeholder="Đoạn ùn tắc, sự cố và tuyến thay thế muốn đi…"
        />
      </label>
      <RouteEditor
        stops={stops}
        setStops={setStops}
        locations={locations}
        locked={trip.current_seq}
        disabled={busy}
      />
      <p className="ff-footnote">
        Nhập thời gian dự kiến do bạn đánh giá. Bản đồ chưa tự tính đường hoặc
        thời gian đến.
      </p>
      <button className="ff-button ff-primary" disabled={busy}>
        {busy ? "Đang gửi…" : "Gửi đề nghị đổi tuyến"}
      </button>
    </form>
  );
}
export function RouteDecisionForm({
  proposal,
  run,
  busy,
}: {
  proposal: RouteProposal;
  run: SubmitOperation;
  busy: boolean;
}) {
  const [note, setNote] = useState(""),
    [changes, setChanges] = useState<Record<string, string>>({}),
    [error, setError] = useState("");
  const [analysisId,setAnalysisId]=useState(''),[spatialAck,setSpatialAck]=useState(false),[roadBlocked,setRoadBlocked]=useState(false);
  const [decisionVersions,setDecisionVersions]=useState({proposal_version:proposal.version,trip_version:proposal.trip_version});
  async function decide(approve: boolean) {
    if (!approve && note.trim().length < 2) {
      setError("Nhập lý do từ chối để tài xế biết kết quả.");
      return;
    }
    setError("");
    await run(
      `/route-proposals/${proposal.id}/decision`,
      {
        proposal_version: decisionVersions.proposal_version,
        trip_version: decisionVersions.trip_version,
        approve,
        note,
        pickup_changes: changes,
        spatial_acknowledged:spatialAck,ai_analysis_id:analysisId||undefined,
      },
      approve
        ? "Đã chấp thuận đổi tuyến. Khách bị ảnh hưởng sẽ xác nhận điểm đón mới."
        : "Đã từ chối đổi tuyến.",
    );
  }
  return (
    <div className="ff-route-decision">
      <RerouteAssistant proposal={proposal} onSelect={(id,point)=>setChanges(old=>({...old,[id]:point}))} onAnalysis={(id,blocked,versions)=>{setAnalysisId(id);setRoadBlocked(blocked);if(versions)setDecisionVersions(versions)}}/>
      {(decisionVersions.proposal_version!==proposal.version||decisionVersions.trip_version!==proposal.trip_version)&&<p role="alert">Dữ liệu vừa đổi; phân tích lại hoặc <button type="button" className="ff-button" onClick={()=>{setDecisionVersions({proposal_version:proposal.version,trip_version:proposal.trip_version});setChanges({});setSpatialAck(false)}}>Tải phiên bản mới để kiểm tra thủ công</button>.</p>}
      <label className="ff-spatial-ack"><input type="checkbox" checked={spatialAck} onChange={e=>setSpatialAck(e.target.checked)}/>Tôi đã kiểm tra đường thay thế và điều kiện dừng/tiếp cận các điểm chưa xác minh. Hệ thống vẫn chặn lỗi đã biết.</label>
      {proposal.affected_requests
        .filter((r) => r.future_pickup)
        .map((r) => (
          <label key={r.id} className="ff-replacement-row">
            {r.code} · {r.contact_name}
            <span>Điểm đã cam kết: {r.pickup}</span>
            <select
              aria-label={`Điểm đón thay thế ${r.code}`}
              value={changes[r.id] || (!r.pickup_removed ? r.pickup_id : "")}
              onChange={(e) =>
                setChanges({ ...changes, [r.id]: e.target.value })
              }
              disabled={busy || !r.owner_linked}
            >
              <option value="">Chọn điểm đón thay thế</option>
              {proposal.new_route.map((s) => (
                <option key={s.location_id} value={s.location_id}>
                  {s.name}
                </option>
              ))}
            </select>
            {!r.owner_linked && (
              <small>
                Đơn cũ chưa có tài khoản khách; cần giữ điểm và giờ đã cam kết.
              </small>
            )}
          </label>
        ))}
      <label>
        Ghi chú xét duyệt
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={600}
        />
      </label>
      {error && (
        <p className="ff-alert" role="alert">
          {error}
        </p>
      )}
      <div className="ff-actions">
        <button
          className="ff-button ff-primary"
          disabled={busy || roadBlocked}
          onClick={() => void decide(true)}
        >
          Chấp thuận đổi tuyến
        </button>
        <button
          className="ff-button"
          disabled={busy}
          onClick={() => void decide(false)}
        >
          Từ chối
        </button>
      </div>
      <p className="ff-footnote">
        Một người duyệt là đủ. Tuyến cũ được lưu; khách cần đồng ý trước khi
        thay điểm đón đã cam kết.
      </p>
    </div>
  );
}
export function ReasonForm({
  request,
  action,
  run,
  busy,
  close,
}: {
  request: FleetRequest;
  action: "reject" | "unassign";
  run: SubmitOperation;
  busy: boolean;
  close: () => void;
}) {
  return (
    <form
      className="ff-form"
      onSubmit={async (e) => {
        e.preventDefault();
        const note = new FormData(e.currentTarget).get("note");
        if (
          await run(
            `/requests/${request.id}/${action}`,
            { request_version: request.version, note },
            action === "reject"
              ? "Đã từ chối yêu cầu."
              : "Đã gỡ phân công, trả lại chỗ và đưa yêu cầu về hàng chờ.",
          )
        )
          close();
      }}
    >
      <p>
        {action === "reject"
          ? "Ghi lý do từ chối yêu cầu này."
          : "Phần chỗ đang giữ sẽ được trả lại. Yêu cầu về trạng thái chờ để điều phối xếp chuyến khác."}
      </p>
      <label>
        Lý do
        <textarea name="note" minLength={2} maxLength={500} required rows={3} />
      </label>
      <button className="ff-button ff-primary" disabled={busy}>
        {action === "reject" ? "Từ chối yêu cầu" : "Gỡ phân công để xếp lại"}
      </button>
    </form>
  );
}
export function CatalogForm({
  type,
  vehicle,
  run,
  busy,
  close,
}: {
  type: "vehicles" | "drivers" | "locations" | "capabilities";
  vehicle?: FleetVehicle;
  run: SubmitOperation;
  busy: boolean;
  close: () => void;
}) {
  const [kind, setKind] = useState("passenger");
  const [readingPhoto,setReadingPhoto]=useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    let data: unknown = Object.fromEntries(f);
    let path = `/${type}`,
      method = "POST";
    if (type === "vehicles")
      data = {
        photo: f.get("photo") || "",
        plate: f.get("plate"),
        name: f.get("name"),
        kind,
        seats: kind === "passenger" ? Number(f.get("seats")) : 0,
        kg: kind === "cargo" ? Number(f.get("kg")) : 0,
        m3: kind === "cargo" ? Number(f.get("m3")) : 0,
        ...(kind === "cargo"
          ? cargoPayload(f, true)
          : { features: [], min_temp: null, max_temp: null }),
      };
    if (type === "capabilities") {
      data = cargoPayload(f, true);
      path = `/vehicles/${vehicle!.id}/capabilities`;
      method = "PUT";
    }
    if (await run(path, data, "Đã lưu dữ liệu danh mục.", method)) close();
  }
  return (
    <form className="ff-form" onSubmit={submit}>
      {type === "vehicles" ? (
        <>
          <PhotoInput onReading={setReadingPhoto}/>
          <label>
            Loại xe
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="passenger">Xe khách</option>
              <option value="cargo">Xe tải</option>
            </select>
          </label>
          <div className="ff-form-grid">
            <label>
              Biển số
              <input
                name="plate"
                required
                minLength={5}
                maxLength={20}
                pattern="[A-Za-z0-9.\-]+"
              />
            </label>
            <label>
              Tên phương tiện
              <input name="name" required minLength={2} maxLength={80} />
            </label>
          </div>
          {kind === "passenger" ? (
            <label>
              Số ghế
              <input type="number" name="seats" min="1" max="100" required />
            </label>
          ) : (
            <>
              <div className="ff-form-grid">
                <label>
                  Tải trọng (kg)
                  <input
                    name="kg"
                    type="number"
                    min="1"
                    max="100000"
                    required
                  />
                </label>
                <label>
                  Thể tích (m³)
                  <input
                    name="m3"
                    type="number"
                    min="0.01"
                    step="0.01"
                    max="200"
                    required
                  />
                </label>
              </div>
              <CargoFields vehicle />
            </>
          )}
        </>
      ) : type === "capabilities" ? (
        <>
          <p>
            {vehicle?.plate} · {vehicle?.name}
          </p>
          <CargoFields vehicle initial={vehicle} />
        </>
      ) : type === "drivers" ? (
        <>
          <label>
            Họ tên tài xế
            <input name="name" minLength={2} maxLength={80} required />
          </label>
          <label>
            Số điện thoại
            <input
              name="phone"
              type="tel"
              minLength={8}
              maxLength={20}
              pattern="[0-9+ \-]+"
              required
            />
          </label>
        </>
      ) : (
        <>
          <label>
            Mã điểm dừng
            <input
              name="code"
              minLength={2}
              maxLength={12}
              pattern="[A-Z0-9_]+"
              placeholder="Ví dụ: DGI"
              required
            />
          </label>
          <label>
            Tên điểm dừng
            <input name="name" minLength={2} maxLength={80} required />
          </label>
        </>
      )}
      <button className="ff-button ff-primary" disabled={busy||readingPhoto}>
        {busy ? "Đang lưu…" : "Lưu thông tin"}
      </button>
    </form>
  );
}
