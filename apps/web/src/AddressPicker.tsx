import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "./api";
import "./live-maps.css";

export type PreciseAddress = {
  route_dropoff?:boolean;
  route_stop?:{latitude:number;longitude:number;remaining_m:number};
  province_code: number;
  ward_code: number;
  street: string;
  latitude: number;
  longitude: number;
  source: "pin" | "search";
  display?: string;
};
type Division = { code: number; name: string };
type SearchResult = { label: string; latitude: number; longitude: number };

export default function AddressPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: PreciseAddress | null;
  onChange: (v: PreciseAddress | null) => void;
}) {
  const [provinces, setProvinces] = useState<Division[]>([]),
    [wards, setWards] = useState<Division[]>([]),
    [province, setProvince] = useState(value?.province_code || 0),
    [ward, setWard] = useState(value?.ward_code || 0),
    [street, setStreet] = useState(value?.street || ""),
    [point, setPoint] = useState<{
      latitude: number;
      longitude: number;
      source: "pin" | "search";
    } | null>(value ? {latitude:value.latitude,longitude:value.longitude,source:value.source} : null),
    [coordinateText,setCoordinateText]=useState({latitude:value?String(value.latitude):'',longitude:value?String(value.longitude):''}),
    [results, setResults] = useState<SearchResult[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const element = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    marker = useRef<L.CircleMarker | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ items: Division[] }>("/maps/provinces")
      .then((r) => {
        if (alive) setProvinces(r.items);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    let alive = true;
    setWards([]);
    if (province)
      api<Division[]>(`/maps/provinces/${province}/wards`)
        .then((r) => {
          if (alive) setWards(r);
        })
        .catch((e) => {
          if (alive) setError(e.message);
        });
    return () => {
      alive = false;
    };
  }, [province]);
  useEffect(() => {
    if (province && ward && street.trim().length >= 3 && point)
      onChange({
        province_code: province,
        ward_code: ward,
        street: street.trim(),
        ...point,
        display:[street.trim(),wards.find(w=>w.code===ward)?.name,provinces.find(p=>p.code===province)?.name].filter(Boolean).join(', '),
      });
    else onChange(null);
  }, [province, ward, street, point,provinces,wards]);
  useEffect(()=>{if(point)setCoordinateText({latitude:String(point.latitude),longitude:String(point.longitude)})},[point]);
  function editCoordinate(key:'latitude'|'longitude',text:string){
    const next={...coordinateText,[key]:text};setCoordinateText(next);
    const lat=Number(next.latitude),lng=Number(next.longitude);
    if(next.latitude&&next.longitude&&Number.isFinite(lat)&&Number.isFinite(lng)&&lat>=6&&lat<=24&&lng>=101&&lng<=118)setPoint({latitude:lat,longitude:lng,source:'pin'});
    else setPoint(null);
  }
  useEffect(() => {
    if (!element.current) return;
    const m = L.map(element.current, {
      center: point ? [point.latitude, point.longitude] : [16, 107],
      zoom: point ? 15 : 5,
      scrollWheelZoom: false,
    });
    map.current = m;
    let alive = true;
    api<{ tile_url: string; attribution: string }>("/maps/config")
      .then((c) => {
        if (alive)
          L.tileLayer(c.tile_url, {
            attribution: c.attribution,
            maxZoom: 19,
          }).addTo(m);
      })
      .catch(() =>
        setError("Nền bản đồ chưa tải được. Kiểm tra mạng rồi mở lại điểm."),
      );
    m.on("click", (e: L.LeafletMouseEvent) => {
      if (
        e.latlng.lat < 6 ||
        e.latlng.lat > 24 ||
        e.latlng.lng < 101 ||
        e.latlng.lng > 118
      ) {
        setError("Hãy đặt ghim trong khu vực Việt Nam.");
        return;
      }
      setPoint({
        latitude: e.latlng.lat,
        longitude: e.latlng.lng,
        source: "pin",
      });
      setError("");
    });
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(element.current);
    return () => {
      alive = false;
      resize.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (marker.current) {
      marker.current.remove();
      marker.current = null;
    }
    if (point) {
      marker.current = L.circleMarker([point.latitude, point.longitude], {
        radius: 9,
        color: "#ffffff",
        weight: 3,
        fillColor: "#256147",
        fillOpacity: 1,
      }).addTo(m);
      m.setView([point.latitude, point.longitude], Math.max(m.getZoom(), 14), {
        animate: false,
      });
    }
  }, [point]);
  async function search() {
    setError("");
    setResults([]);
    if (!province || !ward || street.trim().length < 3) {
      setError("Chọn tỉnh/thành, phường/xã và nhập số nhà/đường trước.");
      return;
    }
    setBusy(true);
    try {
      const r = await api<{ items: SearchResult[] }>("/maps/geocode", {
        method: "POST",
        body: JSON.stringify({
          province_code: province,
          ward_code: ward,
          street,
        }),
      });
      setResults(r.items);
      if (!r.items.length)
        setError(
          "Chưa tìm thấy địa chỉ này. Giữ nguyên địa chỉ và đặt ghim thủ công trên bản đồ.",
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function changeText(text: string) {
    setStreet(text);
    setPoint(null);
    setResults([]);
  }
  return (
    <fieldset className="ff-address-picker" disabled={busy}>
      <legend>{label}</legend>
      <div className="ff-form-grid">
        <label>
          Tỉnh / thành phố
          <select
            aria-label={`${label} tỉnh thành`}
            value={province}
            onChange={(e) => {
              setProvince(Number(e.target.value));
              setWard(0);
              setPoint(null);
              setResults([]);
            }}
          >
            <option value="0">Chọn trong 34 tỉnh/thành</option>
            {provinces.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Phường / xã / đặc khu
          <select
            aria-label={`${label} phường xã`}
            value={ward}
            disabled={!province}
            onChange={(e) => {
              setWard(Number(e.target.value));
              setPoint(null);
              setResults([]);
            }}
          >
            <option value="0">Chọn phường/xã</option>
            {wards.map((w) => (
              <option key={w.code} value={w.code}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        Số nhà, tên đường, tòa nhà / điểm hẹn
        <input
          aria-label={`${label} số nhà đường`}
          value={street}
          maxLength={200}
          onChange={(e) => changeText(e.target.value)}
          placeholder="Ví dụ: 59C Nguyễn Đình Chiểu, cổng chính"
        />
      </label>
      <button
        type="button"
        className="ff-button"
        disabled={busy}
        onClick={() => void search()}
      >
        {busy ? "Đang tìm địa chỉ…" : "Tìm địa chỉ trên bản đồ"}
      </button>
      <p className="ff-footnote">
        Khi bấm tìm, địa chỉ được gửi tới OpenStreetMap/Nominatim. Chọn kết quả
        hoặc bấm bản đồ để đặt ghim; kiểm tra lại cổng đón và số nhà.
      </p>
      {results.length > 0 && (
        <ul className="ff-address-results">
          {results.map((r, i) => (
            <li key={i}>
              <button
                type="button"
                className="ff-button"
                onClick={() => {
                  setPoint({
                    latitude: r.latitude,
                    longitude: r.longitude,
                    source: "search",
                  });
                  setResults([]);
                }}
              >
                {r.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="ff-alert" role="alert">
          {error}
        </p>
      )}
      <div
        ref={element}
        className="ff-address-map"
        role="region"
        aria-label={`Bản đồ ghim ${label}`}
      />
      <div className="ff-form-grid">
        <label>
          Vĩ độ
          <input
            aria-label={`${label} vĩ độ`}
            type="number"
            step="any"
            min={6}
            max={24}
            value={coordinateText.latitude}
            onChange={e=>editCoordinate('latitude',e.target.value)}
          />
        </label>
        <label>
          Kinh độ
          <input
            aria-label={`${label} kinh độ`}
            type="number"
            step="any"
            min={101}
            max={118}
            value={coordinateText.longitude}
            onChange={e=>editCoordinate('longitude',e.target.value)}
          />
        </label>
      </div>
      <p role="status" className="ff-footnote">
        {value
          ? "Đã có địa chỉ và ghim. Bạn có thể điều chỉnh trên bản đồ."
          : "Chưa đủ địa chỉ và ghim để lưu điểm chính xác."}
      </p>
      <small>
        Danh mục hành chính: provinces.open-api.vn, cập nhật 03/12/2026.
      </small>
    </fieldset>
  );
}

