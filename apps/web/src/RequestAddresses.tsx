import type {PreciseAddress} from "./AddressPicker";
import "./live-maps.css";
export function RouteStop({point}:{point:{latitude:number;longitude:number;remaining_m:number}}){
  const {latitude,longitude,remaining_m}=point;
  return <p><strong>Điểm xuống trên tuyến</strong> · Còn {remaining_m.toLocaleString('vi-VN')} m đến đích theo đường thẳng.{' '}
    <a href={`https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=18/${latitude}/${longitude}`} target="_blank" rel="noreferrer">Xem điểm xuống</a>
  </p>;
}

export function RequestAddresses({
  request,
}: {
  request: {
    pickup_change?:{status:string;new_point?:import('./types').Location;new_time:string}|null;
    pickup_address?: PreciseAddress | null;
    dropoff_address?: PreciseAddress | null;
  };
}) {
  const changed=request.pickup_change,point=changed?.new_point;
  return (
    <div className="ff-request-addresses">
      {request.dropoff_address?.route_stop&&<RouteStop point={request.dropoff_address.route_stop}/>}
      {(["pickup_address", "dropoff_address"] as const).map((key) => {
        const confirmed=key==='pickup_address'&&changed?.status==='accepted'&&point?.latitude!=null&&point?.longitude!=null;
        const a = confirmed ? {street:point!.name,display:point!.address||point!.name,latitude:point!.latitude!,longitude:point!.longitude!} : request[key];
        return a ? (
          <p key={key}>
            <strong>
              {confirmed?'Điểm đón mới đã xác nhận':key === "pickup_address" ? "Đón / nhận" : request.dropoff_address?.route_dropoff ? "Đích khách tự đi tiếp" : "Trả / giao"}:
            </strong>{" "}
            {a.display || a.street}
            <span>
              Ghim {a.latitude.toFixed(6)}, {a.longitude.toFixed(6)}
            </span>
            <a
              href={`https://www.openstreetmap.org/?mlat=${a.latitude}&mlon=${a.longitude}#map=18/${a.latitude}/${a.longitude}`}
              target="_blank"
              rel="noreferrer"
            >
              Mở điểm trên bản đồ
            </a>
          </p>
        ) : null;
      })}
      {changed?.status==='pending'&&point&&<p><strong>Điểm hẹn mới chờ xác nhận:</strong> {point.name} · {point.address}{point.latitude!=null&&point.longitude!=null&&<a target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${point.latitude}&mlon=${point.longitude}#map=18/${point.latitude}/${point.longitude}`}>Xem vị trí điểm mới</a>}</p>}
    </div>
  );
}
