import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Bus, Truck, Search, Route, RefreshCw } from "lucide-react";
import { api } from "./api";
import type { FleetTrip } from "./operations-types";
import { clock, dateTime, statusNames } from "./operations-types";
import "./journey-map.css";
import "./live-maps.css";

type MapStop = {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  coordinate_source: string;
  arrival: string;
  seq: number;
  passed: boolean;
};
type GeoRoute = {
  trip_id: string;
  stops: MapStop[];
  geometry: { type: "LineString"; coordinates: number[][] } | null;
  distance_m: number | null;
  duration_s: number | null;
  routing_status: string;
  error: string | null;
  notice: string;
  revision: number;
};
type Position = {
  source?:string;simulated?:boolean;
  trip_id: string;
  vehicle_id: string;
  plate: string;
  trip_code: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  observed_at: string;
  age_seconds: number;
  fresh: boolean;
  sharing: boolean;
};
type Config = { tile_url: string; attribution: string };
type Share = {
  share_url: string;
  qr_svg: string;
  expires_at: string;
  public_ready: boolean;
};
export type JourneyMapRoute = {
  id: string;
  stops: { id: string; name: string; arrival: string; confirmed: boolean }[];
};
export function toMapRoute(trip: FleetTrip): JourneyMapRoute {
  return {
    id: trip.id,
    stops: trip.stops.map((s) => ({
      id: s.location_id,
      name: s.name,
      arrival: s.arrival,
      confirmed: s.seq <= trip.current_seq,
    })),
  };
}
const colors = [
  "#256147",
  "#365b93",
  "#946120",
  "#805075",
  "#256f79",
  "#804534",
];

function GeographicCanvas({
  routes,
  positions,
  config,
  selected,
  all,
  focusKey,
  onSelect,
}: {
  routes: GeoRoute[];
  positions: Position[];
  config: Config | null;
  selected: string;
  all: boolean;
  focusKey: string;
  onSelect: (id: string) => void;
}) {
  const element = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    routeLayer = useRef<L.LayerGroup | null>(null),
    gpsLayer = useRef<L.LayerGroup | null>(null),
    fit = useRef(""),
    [tileError, setTileError] = useState(false);
  useEffect(() => {
    if (!element.current || !config) return;
    const m = L.map(element.current, {
      center: [16, 107],
      zoom: 5,
      scrollWheelZoom: false,
    });
    map.current = m;
    const tiles = L.tileLayer(config.tile_url, {
      attribution: config.attribution,
      maxZoom: 19,
    });
    tiles.on("tileerror", () => setTileError(true));
    tiles.on("load", () => setTileError(false));
    tiles.addTo(m);
    routeLayer.current = L.layerGroup().addTo(m);
    gpsLayer.current = L.layerGroup().addTo(m);
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(element.current);
    return () => {
      resize.disconnect();
      m.remove();
      map.current = null;
      routeLayer.current = null;
      gpsLayer.current = null;
      fit.current = "";
    };
  }, [config]);
  useEffect(() => {
    const m = map.current,
      group = routeLayer.current;
    if (!m || !group) return;
    group.clearLayers();
    const bounds = L.latLngBounds([]);
    const ordered = [
      ...routes.filter((r) => r.trip_id !== selected),
      ...routes.filter((r) => r.trip_id === selected),
    ];
    ordered.forEach((route, index) => {
      if (!all && route.trip_id !== selected) return;
      const active = route.trip_id === selected,
        color = active ? "#256147" : colors[index % colors.length];
      if (route.geometry) {
        const line = L.geoJSON(route.geometry as GeoJSON.GeoJsonObject, {
          style: { color, weight: active ? 6 : 3, opacity: active ? 1 : 0.55 },
        })
          .on("click", () => onSelect(route.trip_id))
          .addTo(group);
        bounds.extend(line.getBounds());
      }
      if (active || !all)
        route.stops
          .filter((s) => s.latitude !== null && s.longitude !== null)
          .forEach((s) => {
            const p: L.LatLngTuple = [s.latitude!, s.longitude!];
            bounds.extend(p);
            const label = document.createElement("span");
            label.textContent = `${s.seq}. ${s.name} · ${clock(s.arrival)}`;
            L.circleMarker(p, {
              radius: 7,
              color: "#ffffff",
              weight: 2,
              fillColor: s.passed ? "#627167" : color,
              fillOpacity: 1,
            })
              .bindPopup(label)
              .addTo(group);
          });
    });
    positions.filter(p=>all||p.trip_id===selected).forEach(p=>bounds.extend([p.latitude,p.longitude]));
    if (bounds.isValid() && fit.current !== focusKey) {
      m.fitBounds(bounds, { padding: [25, 25], maxZoom: 14, animate: false });
      fit.current = focusKey;
    }
  }, [routes, config, selected, all, focusKey]);
  useEffect(() => {
    const group = gpsLayer.current;
    if (!group) return;
    group.clearLayers();
    positions
      .filter((p) => all || p.trip_id === selected)
      .forEach((p) => {
        const label = document.createElement("div");
    label.textContent = `${p.plate} · ${p.trip_code} · ${p.simulated?'VỊ TRÍ MÔ PHỎNG':p.fresh ? "GPS mới" : "Vị trí cũ"} · ${dateTime(p.observed_at)} · Sai số ±${Math.round(p.accuracy)} m`;
        const icon = L.divIcon({
          html: `<span class="ff-live-vehicle${p.fresh ? "" : " is-stale"}${p.simulated?' is-simulation':''}">${p.simulated?'SIM':p.fresh ? "●" : "!"}</span>`,
          className: "",
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        L.marker([p.latitude, p.longitude], { icon })
          .bindPopup(label)
          .on("click", () => onSelect(p.trip_id))
          .addTo(group);
        L.circle([p.latitude, p.longitude], {
          radius: Math.min(p.accuracy, 10000),
          color: p.fresh ? "#256147" : "#805419",
          weight: 1,
          fillOpacity: 0.08,
        }).addTo(group);
      });
  }, [positions, selected, all, config]);
  return (
    <div className="ff-geographic-wrap">
      <div
        className="ff-geographic-map"
        ref={element}
        role="region"
        aria-label="Bản đồ tổng tuyến và vị trí GPS xe"
      />
      {tileError && (
        <p className="ff-map-alert" role="status">
          Nền bản đồ chưa tải được. Kiểm tra Internet; danh sách tuyến và vị trí
          vẫn giữ nguyên.
        </p>
      )}
    </div>
  );
}

export default function JourneyMap({
  trips,
  openTrip,
  role = "customer",
  single = false,
}: {
  trips: FleetTrip[];
  openTrip: (trip: FleetTrip) => void;
  role?: string;
  single?: boolean;
}) {
  const [fleet, setFleet] = useState<FleetTrip[]>(trips),
    [selected, setSelected] = useState(trips[0]?.id || ""),
    [query, setQuery] = useState(""),
    [status, setStatus] = useState("all"),
    [all, setAll] = useState(!single),
    [config, setConfig] = useState<Config | null>(null),
    [routes, setRoutes] = useState<Record<string, GeoRoute>>({}),
    [storedPositions, setPositions] = useState<Position[]>([]),
    [checkedAt,setCheckedAt]=useState(Date.now()),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [loaded, setLoaded] = useState(0),
    [retry, setRetry] = useState(0),
    [focus, setFocus] = useState(0),
    [share, setShare] = useState<Share | null>(null),
    [shareBusy, setShareBusy] = useState(false),
    [shareError, setShareError] = useState("");
  useEffect(() => {
    let alive = true;
    api<Config>("/maps/config")
      .then((c) => {
        if (alive) setConfig(c);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    if (single) {
      setFleet(trips);
      return () => {
        alive = false;
      };
    }
    api<FleetTrip[]>("/maps/fleet")
      .then((v) => {
        if (alive) setFleet(v);
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    return () => {
      alive = false;
    };
  }, [
    retry,
    single,
    trips.map((t) => `${t.id}:${t.route_revision}:${t.status}`).join("|"),
  ]);
  useEffect(() => {
    let alive = true;
    let polling=false;
    async function poll() {
      if(polling||document.hidden)return;
      polling=true;
      setCheckedAt(Date.now());
      try {
        const p = await api<Position[]>("/maps/positions");
        if (alive) setPositions(p);
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {polling=false}
    }
    void poll();
    const timer = setInterval(poll, 2000);
    document.addEventListener('visibilitychange',poll);
    return () => {
      document.removeEventListener('visibilitychange',poll);
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const positions=storedPositions.map(p=>({...p,fresh:p.fresh&&checkedAt-new Date(p.observed_at).getTime()<=120000}));
  const rows = useMemo(
    () =>
      fleet.filter(
        (t) =>
          (status === "all" || t.status === status) &&
          `${t.code} ${t.vehicle.plate} ${t.driver} ${t.stops.map((s) => s.name).join(" ")}`
            .toLocaleLowerCase("vi")
            .includes(query.toLocaleLowerCase("vi")),
      ),
    [fleet, status, query],
  );
  const trip = rows.find((t) => t.id === selected) || rows[0];
  const manifestKey = fleet
    .map((t) => `${t.id}:${t.route_revision}:${t.current_seq}`)
    .join("|");
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setLoaded(0);
    setRoutes({});
    setError("");
    let next = 0;
    async function worker() {
      while (alive && next < fleet.length) {
        const t = fleet[next++];
        try {
          const r = await api<GeoRoute>(`/trips/${t.id}/map`);
          if (alive) setRoutes((old) => ({ ...old, [t.id]: r }));
        } catch (e) {
          if (alive) setError((e as Error).message);
        } finally {
          if (alive) setLoaded((v) => v + 1);
        }
      }
    }
    Promise.all(
      Array.from({ length: Math.min(3, fleet.length) }, () => worker()),
    ).finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [manifestKey, retry]);
  useEffect(() => {
    setShare(null);
    setShareError("");
  }, [trip?.id]);
  const visibleRoutes = rows.flatMap((t) =>
      routes[t.id] ? [routes[t.id]] : [],
    ),
    visiblePositions = positions.filter((p) =>
      rows.some((t) => t.id === p.trip_id),
    ),
    geo = trip ? routes[trip.id] : null,
    pos = positions.find((p) => p.trip_id === trip?.id);
  const missing = rows.filter(
    (t) => routes[t.id] && routes[t.id].routing_status !== "ok",
  );
  async function createLink() {
    if (!trip) return;
    setShareBusy(true);
    setShareError("");
    try {
      setShare(
        await api<Share>(`/trips/${trip.id}/tracking-session`, {
          method: "POST",
          body: "{}",
        }),
      );
    } catch (e) {
      setShareError((e as Error).message);
    } finally {
      setShareBusy(false);
    }
  }
  async function revoke() {
    if (!trip) return;
    try {
      await api(`/trips/${trip.id}/tracking-session`, { method: "DELETE" });
      setShare(null);
      setShareError("Đã thu hồi các liên kết GPS của chuyến.");
      setPositions((v) =>
        v.map((p) =>
          p.trip_id === trip.id ? { ...p, fresh: false, sharing: false } : p,
        ),
      );
    } catch (e) {
      setShareError((e as Error).message);
    }
  }
  return (
    <section className="journey-map" aria-label="Bản đồ hành trình">
      <aside className="journey-map-list">
        <div className="journey-map-search">
          <Search size={18} />
          <input
            aria-label="Tìm chuyến trên bản đồ"
            placeholder="Tất cả chuyến: xe, tài xế, điểm…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="journey-map-list-heading">
          <h2>Hành trình toàn đội xe</h2>
          <span>
            {rows.length} / {fleet.length} chuyến theo quyền
          </span>
        </div>
        <div className="journey-map-results">
          {rows.map((t) => (
            <button
              key={t.id}
              className={t.id === trip?.id ? "is-selected" : ""}
              aria-pressed={t.id === trip?.id}
              onClick={() => {
                setSelected(t.id);
                if (!all) setFocus((v) => v + 1);
              }}
            >
              <span className="journey-map-vehicle">
                {t.vehicle.kind === "cargo" ? (
                  <Truck size={18} />
                ) : (
                  <Bus size={18} />
                )}
                <strong>{t.vehicle.plate}</strong>
                <span>{t.code}</span>
              </span>
              <b>
                {t.stops[0]?.name} → {t.stops.at(-1)?.name}
              </b>
              <span className="journey-map-row-meta">
                {statusNames[t.status] || t.status} ·{" "}
                {positions.find((p)=>p.trip_id===t.id)?.simulated?'Vị trí mô phỏng':positions.find((p) => p.trip_id === t.id)?.fresh
                  ? "GPS mới"
                  : positions.some((p) => p.trip_id === t.id)
                    ? "GPS cũ / đã dừng"
                    : "Chưa có GPS"}
              </span>
            </button>
          ))}
          {!rows.length && (
            <div className="ff-empty">
              <Route size={25} />
              <h3>Không có chuyến phù hợp</h3>
              <p>Đổi bộ lọc hoặc tạo chuyến mới.</p>
            </div>
          )}
        </div>
      </aside>
      <div className="journey-map-stage ff-real-map-stage">
        <div className="ff-map-heading">
          <div>
            <strong>OpenStreetMap · Tuyến OSRM · GPS điện thoại / mô phỏng có nhãn</strong>
            <p>
              Tất cả các trang dữ liệu theo quyền · Kiểm tra vị trí mỗi 2 giây
            </p>
          </div>
          <button
            className="ff-button"
            disabled={loading}
            onClick={() => {
              setRetry((v) => v + 1);
              setFocus((v) => v + 1);
            }}
          >
            <RefreshCw size={15} /> Tải lại tuyến
          </button>
        </div>
        <div className="ff-map-toolbar">
          <label>
            Hiển thị
            <select
              aria-label="Chế độ bản đồ"
              value={all ? "all" : "selected"}
              onChange={(e) => {
                setAll(e.target.value === "all");
                setFocus((v) => v + 1);
              }}
            >
              <option value="all">Tất cả tuyến phù hợp</option>
              <option value="selected">Chỉ chuyến đang chọn</option>
            </select>
          </label>
          <label>
            Trạng thái
            <select
              aria-label="Lọc trạng thái chuyến bản đồ"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setFocus((v) => v + 1);
              }}
            >
              <option value="all">Tất cả</option>
              <option value="in_progress">Đang vận chuyển</option>
              <option value="planned">Sắp khởi hành</option>
              <option value="completed">Đã hoàn thành</option>
            </select>
          </label>
          <button className="ff-button" onClick={() => setFocus((v) => v + 1)}>
            Vừa khung tuyến
          </button>
        </div>
        <GeographicCanvas
          routes={visibleRoutes}
          positions={visiblePositions}
          config={config}
          selected={trip?.id || ""}
          all={all}
          focusKey={`${all}:${status}:${query}:${focus}:${loading ? "loading" : "ready"}:${!all ? trip?.id : ""}`}
          onSelect={setSelected}
        />
        <div className="ff-map-legend">
          <span>
            <i /> GPS mới ≤ 2 phút
          </span>
          <span>
            <i className="is-stale" /> GPS cũ / dừng chia sẻ
          </span>
          <span>Các tuyến trùng đường có thể nằm chồng nhau</span>
        </div>
        {loading && (
          <p role="status">
            Đang lấy tuyến {loaded}/{fleet.length}…
          </p>
        )}
        {error && (
          <p role="alert" className="ff-alert">
            {error}
          </p>
        )}
        {missing.length > 0 && (
          <p role="status" className="ff-alert">
            {missing.length} chuyến chưa có đường đi:{" "}
            {missing.map((t) => t.code).join(", ")}. Kiểm tra tọa độ điểm hoặc
            tải lại.
          </p>
        )}
        <p className="ff-footnote">
          Không suy đoán vị trí xe từ giờ chạy. Xe không có GPS sẽ không có biểu
          tượng vị trí. Tuyến OSRM dành cho ô tô tham khảo, chưa kiểm tra cấm
          tải hoặc giao thông trực tiếp.
        </p>
        {trip && (
          <>
            <strong>
              {trip.code} · {trip.vehicle.plate}
            </strong>
            <p className="ff-gps-state">
              {pos
                ? `${pos.simulated?'VỊ TRÍ MÔ PHỎNG — không phải GPS xe thật':pos.fresh ? "GPS đang cập nhật" : "Vị trí cuối, không phải vị trí hiện tại"} · ${dateTime(pos.observed_at)} · Sai số ±${Math.round(pos.accuracy)} m`
                : role==="dispatcher"&&trip.status==="in_progress" ? "Chưa nhận GPS. Tài xế có thể bật trực tiếp hoặc dùng liên kết bên dưới." : "Chưa nhận vị trí GPS từ xe."}
            </p>
            {geo?.routing_status === "ok" && (
              <p className="ff-map-metrics">
                {((geo.distance_m || 0) / 1000).toLocaleString("vi-VN", {
                  maximumFractionDigits: 1,
                })}{" "}
                km · khoảng {Math.round((geo.duration_s || 0) / 60)} phút lái
                xe, chưa gồm dừng đón/trả.
              </p>
            )}
            {geo?.stops.some(
              (s) => s.coordinate_source === "city_center_demo",
            ) && (
              <p className="ff-footnote">
                Điểm dừng mẫu đặt tại trung tâm địa danh. Thêm điểm có địa
                chỉ/ghim chính xác khi lập hoặc đổi tuyến.
              </p>
            )}
            <button className="ff-button" onClick={() => openTrip(trip)}>
              Chi tiết hành trình
            </button>
            <ol className="ff-geographic-stops">
              {trip.stops.map((s) => (
                <li key={s.location_id}>
                  <strong>{s.name}</strong>
                  <span>Theo lịch {clock(s.arrival)}</span>
                </li>
              ))}
            </ol>
            {role === "dispatcher" &&
              trip.status === "in_progress" && (
                <div className="ff-gps-panel">
                  <strong>Kết nối điện thoại tài xế</strong>
                  <p>
                    Chỉ gửi liên kết riêng cho tài xế chuyến này. Tài xế phải
                    chủ động bật chia sẻ và cho phép GPS.
                  </p>
                  <div className="ff-map-toolbar">
                    <button
                      className="ff-button ff-primary"
                      disabled={shareBusy}
                      onClick={() => void createLink()}
                    >
                      {shareBusy ? "Đang cấp…" : "Cấp liên kết GPS 8 giờ"}
                    </button>
                    <button className="ff-button" onClick={() => void revoke()}>
                      Thu hồi liên kết GPS
                    </button>
                  </div>
                  {share && (
                    <>
                      {!share.public_ready && (
                        <p role="alert">Chưa cấu hình HTTPS cho điện thoại.</p>
                      )}
                      <img
                        alt="QR mở trang chia sẻ GPS cho tài xế"
                        src={"data:image/svg+xml;base64," + btoa(share.qr_svg)}
                      />
                      <label>
                        Liên kết riêng cho tài xế
                        <input
                          readOnly
                          value={share.share_url}
                          onFocus={(e) => e.target.select()}
                        />
                      </label>
                      <small>
                        Hết hạn {dateTime(share.expires_at)}. Cấp lại sẽ thu hồi
                        liên kết trước. Giữ trang trên điện thoại mở; khóa màn
                        hình có thể ngừng GPS.
                      </small>
                    </>
                  )}
                  {shareError && <p role="status">{shareError}</p>}
                </div>
              )}
          </>
        )}
      </div>
    </section>
  );
}
