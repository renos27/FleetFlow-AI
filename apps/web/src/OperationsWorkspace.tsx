import {VehicleYard} from "./VehicleYard";
import {CustomerStart,DriverRoute,DispatchStart,ManagerStart,Comparison} from './RoleHome';
import {TripScore} from './TripScore';
import {DriverStart,SharingStatus,useDriverSharing} from './DriverSharing';
import { useCallback, useEffect, useRef, useState, lazy, Suspense } from "react";
import type { ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bus,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  CornerUpRight,
  Database,
  LayoutDashboard,
  Map,
  MapPin,
  Plus,
  RefreshCw,
  Route,
  Search,
  ShieldCheck,
  Thermometer,
  Truck,
  X,
} from "lucide-react";
import { api, ApiError } from "./api";
import {AiHistoryPanel,StopEvents,CustomerSuggestions} from './AiOperations';
import SimulationPanel from './SimulationPanel';
import WorkspaceFrame from "./WorkspaceFrame";
import JourneyJournal from "./JourneyJournal";
import {RequestPayment,PricingPanel,PaymentConfiguration,LocationCoordinates} from "./IntegrationsPanels";
import {WorkspacePagination} from './Pagination';
import {RemoteSelect} from './RemoteSelect';
import {RequestAddresses,RouteStop} from './RequestAddresses';
const JourneyMap=lazy(()=>import("./JourneyMap"));
import { RouteGraphic } from "./FleetVisuals";
import {
  CatalogForm,
  Dialog,
  DriverRouteForm,
  ReasonForm,
  RequestForm,
  RouteDecisionForm,
  TripForm,
} from "./OperationalForms";
import type { SubmitOperation } from "./OperationalForms";
import type { User } from "./types";
import type {
  FleetRequest,
  FleetTrip,
  FleetVehicle,
  MatchResult,
  RoutePoint,
  Workspace,
} from "./operations-types";
import {
  clock,
  dateTime,
  goodsNames,
  loadLabel,
  num,
  roleNames,
  statusNames,
} from "./operations-types";
import "./operations.css";
import {RequestActions, TripsPanel, RecordsPanel, LookupPanel, AccountsPanel, PasswordPanel, BackupsPanel, TripDeliveryPanel, CompartmentsPanel} from "./ManagementPanels";

function Tag({
  children,
  status = "",
}: {
  children: ReactNode;
  status?: string;
}) {
  return (
    <span
      className={`ff-tag ${["assigned", "approved", "completed"].includes(status) ? "positive" : ["pickup_pending", "needs_contact", "pending"].includes(status) ? "attention" : ""}`}
    >
      {children}
    </span>
  );
}
function Status({ value }: { value: string }) {
  return <Tag status={value}>{statusNames[value] || value}</Tag>;
}
function SectionHead({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="ff-section-head">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}
function ErrorMessage({ message }: { message: string }) {
  return (
    <div className="ff-alert" role="alert" tabIndex={-1}>
      {message}
    </div>
  );
}
export default function OperationsWorkspace({
  user,
  logout,
}: {
  user: User;
  logout: () => Promise<void>;
}) {
  const [data, setData] = useState<Workspace | null>(null),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [toast, setToast] = useState("");
  const [page, setPage] = useState("overview"),
    [selected, setSelected] = useState(""),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [manual, setManual] = useState(""), [manualReason,setManualReason]=useState("");
  const [paging,setPaging]=useState<Record<string,string>>({});
  const [expandedCustomer,setExpandedCustomer]=useState<Record<string,boolean>>({});
  const [match, setMatch] = useState<MatchResult | null>(null),
    [matching, setMatching] = useState(false),
    [matchError, setMatchError] = useState("");
  const [spatialAcks,setSpatialAcks]=useState<string[]>([]);
  const ackKey=(requestId:string,tripId:string)=>`${requestId}:${match?.snapshot_id ?? 'manual'}:${tripId}`;
  const [startKind,setStartKind]=useState<"passenger"|"cargo">("passenger");
  const [modal, setModal] = useState<
      | "request"
      | "trip"
      | "vehicles"
      | "drivers"
      | "locations"
      | "capabilities"
      | null
    >(null),
    [editVehicle, setEditVehicle] = useState<FleetVehicle | null>(null),
    [reason, setReason] = useState<{
      request: FleetRequest;
      action: "reject" | "unassign";
    } | null>(null),
    [detail, setDetail] = useState<string | null>(null);
  const [detailData,setDetailData] = useState<FleetTrip|null>(null);
  const [detailError,setDetailError] = useState("");
  useEffect(()=>{
    setDetailData(null);setDetailError("");
    if(!detail)return;
    let alive=true,inFlight=false;
    const abort=new AbortController();
    const refresh=async()=>{
      if(inFlight)return;
      inFlight=true;
      try{
        const trip=await api<FleetTrip>(`/trips/${encodeURIComponent(detail)}`,{signal:abort.signal});
        if(alive){setDetailData(trip);setDetailError("")}
      }catch(e){if(alive)setDetailError((e as Error).message)}
      finally{inFlight=false}
    };
    void refresh();
    const timer=setInterval(()=>{void refresh()},3000);
    return()=>{alive=false;abort.abort();clearInterval(timer)};
  },[detail]);
  const [journeyView, setJourneyView] = useState<"map" | "calendar" | "schedule">("map"),
    [catalogTab, setCatalogTab] = useState<
      "vehicles" | "drivers" | "locations"
    >("vehicles"),
    [driverTripId, setDriverTripId] = useState("");
  const detailRef = useRef<HTMLDivElement>(null),
    queueRef = useRef<HTMLElement>(null),
    mounted = useRef(true);
  const loadSeq=useRef(0);
  const operationInFlight=useRef(false);
  const hasLoaded=useRef(false);
  const loadInFlight=useRef(0);
  const [yardVehicle,setYardVehicle]=useState<FleetVehicle>();
  const [archive,setArchive]=useState(false);
  const yardMode=user.role==='dispatcher'&&page==='catalog'&&catalogTab==='vehicles'?(archive?'archive':'fleet'):'';
  const [cargoProfile,setCargoProfile]=useState<FleetVehicle>();
  const [yardFilter,setYardFilter]=useState('');
  const fleetPage=page==='catalog'&&catalogTab==='vehicles';
  const capacity=fleetPage&&yardFilter==='capacity'&&!archive;
  const journalOnly=page==='journal'&&journeyView!=='schedule'&&!modal;
  function filterYard(value:string){
    setYardFilter(value);
    setPaging(prev=>({...prev,vehicles_page:'1'}));
  }
  const load = useCallback(async (silent = false) => {
    const sequence=++loadSeq.current;
    loadInFlight.current++;
    if (!silent&&!hasLoaded.current) setLoading(true);
    try {
      const params=new URLSearchParams(paging);
      if(yardMode){params.set('yard',yardMode);params.set('yard_filter',yardFilter)}
      if(journalOnly)params.set('view','journal');
      const latest = await api<Workspace>("/workspace?"+params);
      if (mounted.current && sequence===loadSeq.current) {
        hasLoaded.current=true;
        setData(previous=>journalOnly&&previous?{...previous,...latest,requests:previous.requests,route_proposals:previous.route_proposals,drivers:previous.drivers,locations:previous.locations}:latest);
        if(!journalOnly)
        setSelected((current) =>
          latest.requests.some((r) => r.id === current)
            ? current
            : (
                latest.requests.find((r) => r.status === "pending") ||
                latest.requests[0]
              )?.id || "",
        );
      }
      return latest;
    } finally {
      loadInFlight.current--;
      if (mounted.current && sequence===loadSeq.current) setLoading(false);
    }
  }, [paging,journalOnly,yardMode,yardFilter]);
  useEffect(() => {
    mounted.current = true;
    load().catch((e) => setError((e as Error).message));
    return () => {
      mounted.current = false;
    };
  }, [load]);
  useEffect(() => {
    const sync = () => {
      if (
        !busy&&!modal&&!document.hidden&&loadInFlight.current===0
      )
        void load(true).catch(() => {});
    };
    const timer = setInterval(sync, 2000);
    document.addEventListener('visibilitychange',sync);
    window.addEventListener('online',sync);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange',sync);
      window.removeEventListener('online',sync);
    };
  }, [load, busy, modal, reason, detail]);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(""), 6500);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useEffect(() => {
    setQuery("");
    setFilter("all");
    setError("");
    setManual("");
  }, [page]);
  const current = data?.requests.find((r) => r.id === selected);
  const [aiRetry,setAiRetry]=useState(0);
  const lastAiRetry=useRef(0);
  useEffect(() => {
    let alive = true;
    setMatch(null);
    setMatchError("");
    if (
      page !== "requests" ||
      !current ||
      current.status !== "pending" ||
      !["dispatcher", "manager"].includes(user.role)
    ) {
      setMatching(false);
      return;
    }
    const requestId = current.id;
    const kind = current.kind;
    const forceAi = aiRetry !== lastAiRetry.current;
    lastAiRetry.current = aiRetry;
    const abort = new AbortController();
    let previous: string | undefined;
    let inFlight = false;
    let retry = false;
    let unrelated = new Set<string>();
    type Position = {
      trip_id: string; latitude: number; longitude: number; accuracy: number;
      fresh: boolean; sharing: boolean; source: string;
    };
    // Include vehicles outside the displayed top groups: they can move into first place.
    // Ignore packet timestamps and age ticks, but detect expiry, loss and resumption.
    const signature = (rows: Position[]) => JSON.stringify(rows
      .filter(p => !unrelated.has(p.trip_id))
      .map(p => [p.trip_id, p.latitude, p.longitude, p.accuracy, p.fresh, p.sharing, p.source])
      .sort(([a], [b]) => String(a).localeCompare(String(b))));

    // Read all pages independently of the workspace filters and visible page.
    // Older servers return ordinary trip rows until their next restart.
    const simulated = current.code.startsWith("SIM-");
    async function readVersions(signal: AbortSignal) {
      type Revision = Pick<FleetTrip, "id" | "code" | "status" | "version"> & {
        kind?: FleetTrip["vehicle"]["kind"];
        vehicle?: FleetTrip["vehicle"];
      };
      const versions = new globalThis.Map<string, number>();
      let pages = 1;
      for (let n = 1; n <= pages; n++) {
        const url = `/trips?view=ranking_versions&page_size=100&page=${n}&kind=${kind}${simulated ? "&q=SIM-" : ""}`;
        const rows = await api<Revision[]>(url, {signal}, headers => {
          pages = Number(headers.get("X-Pagination-pages") || 1);
        });
        for (const row of rows) {
          if ((row.kind ?? row.vehicle?.kind) === kind &&
              row.code.startsWith("SIM-") === simulated &&
              (row.status === "planned" || row.status === "in_progress")) {
            versions.set(row.id, row.version);
          }
        }
      }
      return JSON.stringify([...versions].sort(([a], [b]) => a.localeCompare(b)));
    }

    let lastVersions: string | undefined;
    let latestPositions: Position[] | undefined;
    let latestVersions: string | undefined;
    let pollingGps = false;
    let pollingVersions = false;
    let initialized = false;
    const paused = () => !alive || document.hidden || operationInFlight.current;

    // Keep polling while routing runs. Coalesce any newer samples into one follow-up.
    async function refreshRanking(initial = false) {
      if (!alive || inFlight || (!initial && (!initialized || paused()))) return;
      const positions = latestPositions;
      const versions = latestVersions;
      const moved = positions && signature(positions) !== previous;
      const changed = versions !== undefined && versions !== lastVersions;
      if (!initial && !retry && !moved && !changed) return;
      inFlight = true;
      try {
        setMatching(true);
        setMatchError("");
        const result = await api<MatchResult>(
          `/requests/${requestId}/recommendations${initial && forceAi ? '?refresh=true' : ''}`,
          {method: 'POST', body: '{}', signal: abort.signal},
        );
        if (!alive) return;
        unrelated = new Set(result.rejected.filter(c => c.kind !== kind).map(c => c.trip_id));
        if (positions) previous = signature(positions);
        if (versions !== undefined) lastVersions = versions;
        retry = false;
        setMatch(result);
      } catch (e) {
        if (!alive) return;
        retry = e instanceof ApiError && e.status === 409;
        setMatch(null);
        setMatchError((e as Error).message);
      } finally {
        inFlight = false;
        if (alive) setMatching(false);
      }
    }

    async function pollGps(initial = false) {
      if (pollingGps || (!initial && paused())) return;
      pollingGps = true;
      try {
        const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(3000)]);
        latestPositions = await api<Position[]>("/maps/positions", {signal});
        if (!initial && !retry) void refreshRanking();
      } catch { /* Keep the last successful sample until the next poll. */ }
      finally { pollingGps = false; }
    }
    async function pollVersions(initial = false) {
      if (pollingVersions || (!initial && paused())) return;
      pollingVersions = true;
      try {
        latestVersions = await readVersions(AbortSignal.any([abort.signal, AbortSignal.timeout(4000)]));
        if (!initial) void refreshRanking();
      } catch { /* A failed page must never replace the complete version set. */ }
      finally { pollingVersions = false; }
    }
    setMatching(true);
    void Promise.all([pollGps(true), pollVersions(true)]).then(() => {
      initialized = true;
      void refreshRanking(true);
    });
    const sync = () => { void pollGps(); void pollVersions(); };
    const gpsTimer = window.setInterval(() => { void pollGps(); }, 450);
    const versionsTimer = window.setInterval(() => { void pollVersions(); }, 1500);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("online", sync);
    return () => {
      alive = false;
      abort.abort();
      window.clearInterval(gpsTimer);
      window.clearInterval(versionsTimer);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("online", sync);
    };
  }, [page, current?.id, current?.version, current?.status, current?.kind, current?.code, user.role,aiRetry]);
  const run: SubmitOperation = async (
    path,
    payload,
    message,
    method = "POST",
  ) => {
    if (operationInFlight.current) return false;
    operationInFlight.current=true;
    setBusy(true);
    setError("");
    let saved = false;
    try {
      await api(path, { method, body: JSON.stringify(payload) });
      saved = true;
      setModal(null);
      setToast(message);
      await load(true);
      return true;
    } catch (e) {
      if (saved) {
        setToast(
          "Đã lưu thay đổi. Chưa tải lại được dữ liệu, hãy bấm Tải lại.",
        );
        return true;
      }
      setError((e as Error).message);
      requestAnimationFrame(() => {
        const alert =
          document.querySelector<HTMLElement>('dialog[open] [role="alert"]') ||
          document.querySelector<HTMLElement>('main [role="alert"]');
        alert?.scrollIntoView({ block: "nearest" });
        alert?.focus({ preventScroll: true });
      });
      if ((e as { status?: number }).status === 409)
        void load(true).catch(() => {});
      return false;
    } finally {
      operationInFlight.current=false;
      setBusy(false);
    }
  };
  function navigate(next: string) {
    if(next==='catalog'){setCargoProfile(undefined);setYardFilter('');setArchive(false);setCatalogTab('vehicles')}
    if(next==='trips'){setJourneyView('schedule');next='journal'}
    else if(next==='journal')setJourneyView('map');
    setPage(next);
    setError("");
  }
  function pickRequest(r: FleetRequest) {
    setSelected(r.id);
    setPage("requests");
    setManual("");
    if (window.matchMedia("(max-width:699px)").matches)
      requestAnimationFrame(() => {
        detailRef.current?.scrollIntoView({ block: "start" });
        detailRef.current?.focus({ preventScroll: true });
      });
  }
  const staff = user.role === "dispatcher" || user.role === "manager";
  const dispatcher = user.role === "dispatcher";
  const baseNav =
    user.role === "customer"
      ? [
          {
            id: "overview",
            label: "Yêu cầu của tôi",
            icon: <ClipboardList size={19} />,
            count: data?.requests.filter((r) => r.status === "pickup_pending")
              .length,
          },
          {
            id: "journal",
            label: "Hành trình của tôi",
            icon: <Map size={19} />,
          },
        ]
      : user.role === "driver"
        ? [
            {
              id: "overview",
              label: "Hành trình của tôi",
              icon: <Route size={19} />,
            },
            {
              id: "routes",
              label: "Đề nghị đổi tuyến",
              icon: <CornerUpRight size={19} />,
              count: data?.dashboard.pending_routes,
            },
            {
              id: "journal",
              label: "Sổ hành trình",
              icon: <CalendarDays size={19} />,
            },
          ]
        : [
            {
              id: "overview",
              label:
                user.role === "manager" ? "Kết quả & hiệu suất" : "Tổng quan",
              icon: <LayoutDashboard size={19} />,
            },
            {
              id: "requests",
              label: dispatcher ? "Bàn điều phối" : "Kết quả ghép chuyến",
              icon: <ClipboardList size={19} />,
              count: dispatcher ? data?.dashboard.pending_requests : undefined,
            },
            {
              id: "journal",
              label: "Sổ hành trình",
              icon: <CalendarDays size={19} />,
            },
            {
              id: "routes",
              label: "Duyệt đổi tuyến",
              icon: <CornerUpRight size={19} />,
              count: data?.dashboard.pending_routes,
            },
            { id: "catalog", label: dispatcher?"Đội xe & danh mục":"Danh mục", icon: <Database size={19} /> },
          ];
  const roleNav = user.role === "admin" ? [{id:"accounts",label:"Quản trị tài khoản",icon:<Database size={19}/>} , {id:"backup",label:"Sao lưu & phục hồi",icon:<ShieldCheck size={19}/>} , {id:"payment-config",label:"Cấu hình VietQR",icon:<Database size={19}/>} ] : [...baseNav,
    ...(staff ? [{id:"pricing",label:"Bảng giá & thu tiền",icon:<Database size={19}/>},{id:"reports",label:"Báo cáo hiệu suất",icon:<LayoutDashboard size={19}/>},{id:"history",label:"Nhật ký quyết định",icon:<ClipboardList size={19}/>}]:[]),
    {id:"notifications",label:"Thông báo",icon:<ClipboardList size={19}/>}];
  useEffect(()=>{if(user.role==="admin")setPage("accounts")},[user.role]);
  const nav = [...roleNav, ...(user.role==="manager"?[{id:"accounts",label:"Quản lý tài khoản",icon:<Database size={19}/>}]:[]), {id:"password",label:"Đổi mật khẩu",icon:<ShieldCheck size={19}/>}];
  const title = nav.find((n) => n.id === page)?.label || "Tổng quan";
  const shownRequests = (data?.requests || []).filter(
    (r) =>
      (filter === "all" || r.status === filter) &&
      `${r.code} ${r.contact_name} ${r.pickup} ${r.dropoff}`
        .toLocaleLowerCase("vi")
        .includes(query.toLocaleLowerCase("vi")),
  );
  const gps=useDriverSharing(data?.trips);
  const selectedTrip =
    data?.trips.find((t) => t.id === driverTripId) ||
    data?.trips.find((t) => t.status === "in_progress") ||
    data?.trips.find(
      (t) => new Date(t.stops.at(-1)?.arrival || 0) >= new Date(),
    ) ||
    data?.trips.at(-1);
  const detailedTrip = detailData?.id===detail ? detailData : data?.trips.find((t) => t.id === detail);
  function showModal(which: typeof modal) {
    setError("");
    setModal(which);
  }
  function assignment(r: FleetRequest, tripId: string, version: number, note = "", isManual = false) {
    void run(
      `/requests/${r.id}/assign`,
      {
        request_version:
          match?.request_id === r.id ? match.request_version : r.version,
        trip_id: tripId,
        trip_version: version,
        note, manual:isManual,spatial_acknowledged:spatialAcks.includes(ackKey(r.id,tripId)),ai_analysis_id:match?.request_id===r.id?match.analysis_id:undefined,
      },
      `Đã phân công ${r.code}. Sức chứa đã được cập nhật.`,
    );
  }
  const requestList = (rows: FleetRequest[], selectable = false) => (
    <div className="ff-request-table">
      <div className="ff-table-scroll">
        <table className="ff-table">
          <thead>
            <tr>
              <th>Yêu cầu / người gửi</th>
              <th>Hành trình / giờ đón</th>
              <th className="ff-number">Nhu cầu</th>
              <th>Trạng thái</th>
              <th>
                <span className="sr-only">Chi tiết</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.code}</strong>
                  <span className="ff-cell-note">{r.contact_name}</span>
                </td>
                <td>
                  {r.pickup} → {r.dropoff}
                  <RequestAddresses request={r}/>
                  <span className="ff-cell-note">
                    {dateTime(r.pickup_earliest)}–{clock(r.pickup_latest)}
                  </span>
                </td>
                <td className="ff-number">
                  {loadLabel(r)}
                  <span className="ff-cell-note">
                    {r.goods.map((g) => goodsNames[g]).join(" · ")}
                  </span>
                </td>
                <td>
                  <Status value={r.status} />
                  {r.allocation && (
                    <span className="ff-cell-note">
                      {r.allocation.trip_code}
                    </span>
                  )}
                </td>
                <td>
                  {selectable && (
                    <button
                      className="ff-icon"
                      aria-label={`Xem yêu cầu ${r.code}`}
                      onClick={() => pickRequest(r)}
                    >
                      <ChevronRight size={18} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ff-mobile-requests">
        {rows.map((r) => (
          <article key={r.id}>
            <div>
              <strong>{r.code}</strong>
              <Status value={r.status} />
            </div>
            <h3>
              {r.pickup} → {r.dropoff}
            </h3>
            <RequestAddresses request={r}/>
            <p>
              {r.contact_name} · {loadLabel(r)}
            </p>
            <p>
              {dateTime(r.pickup_earliest)}–{clock(r.pickup_latest)}
            </p>
            {r.allocation && <p>Chuyến {r.allocation.trip_code}</p>}
            {selectable && (
              <button className="ff-text-button" onClick={() => pickRequest(r)}>
                Xem yêu cầu
                <ChevronRight size={15} />
              </button>
            )}
          </article>
        ))}
      </div>
      {!rows.length && (
        <div className="ff-empty">
          <ClipboardList size={25} />
          <h3>Chưa có yêu cầu</h3>
          <p>
            {user.role === "customer"
              ? "Tạo yêu cầu vận chuyển để điều phối tìm chuyến phù hợp."
              : "Các yêu cầu phù hợp với bộ lọc sẽ hiển thị tại đây."}
          </p>
        </div>
      )}
    </div>
  );

  return (
    <WorkspaceFrame profile={user.role}
      items={nav}
      active={page}
      navigate={navigate}
      name={user.name}
      role={roleNames[user.role]}
      accountAction={() => {
        if(gps.active)gps.stop('Đã dừng GPS.');
        void logout().catch((e) => setError((e as Error).message));
      }}
      header={
        <>
          <span className="ff-session-role">{roleNames[user.role]}</span>
          <button
            className="ff-icon"
            aria-label="Tải lại dữ liệu"
            disabled={loading || busy}
            onClick={() => {
              setError("");
              void load().catch((e) => setError((e as Error).message));
            }}
          >
            <RefreshCw size={17} className={loading ? "spin" : ""} />
          </button>
        </>
      }
    >
      <main className="ff-main" data-page={page}>
        {user.role==="driver"&&(page!=="overview"||!selectedTrip)&&<SharingStatus gps={gps}/>}
        {user.role!=='customer' && user.role!=='driver' && <div className="ff-preview-notice">
          <span>
            <span className="ff-status-dot" />
            {data?.ai_enabled?'Dữ liệu đã lưu · Điều phối viên quyết định ghép chuyến':'Dữ liệu đã lưu · Ghép chuyến bằng quy tắc'}
          </span>
          <span>
            {data
              ? `Cập nhật ${clock(data.dashboard.updated_at)}`
              : "Đang kết nối…"}
          </span>
        </div>}
        <div className="ff-page-head">
          <div>
            <h1>{title}</h1>
            <p>
              {page === "requests"
                ? "Đối chiếu điều kiện, xem căn cứ và xác nhận phân công."
                : page === "routes"
                  ? "Điều phối hoặc giám đốc xét duyệt một lần. Tuyến và cam kết cũ được giữ trong lịch sử."
                  : page === "journal"
                    ? "Xem tuyến di chuyển, lịch xe và các điểm đón/trả."
                    : page === "catalog"
                      ? "Phương tiện, điều kiện chuyên chở, tài xế và điểm dừng."
                      : user.role === "customer"
                        ? "Đặt xe, gửi hàng và theo dõi chuyến của bạn."
                        : user.role==='driver'?'Chọn chuyến để xem lộ trình và các điểm đón trả.'
                        : user.role==='manager'?'Theo dõi đội xe và kết quả điều phối.'
                        : "Theo dõi chuyến xe và yêu cầu cần xử lý."}
            </p>
          </div>
          <div className="ff-actions">
            {dispatcher &&
              (page === "overview" || page === "requests") && (
                <button
                  className="ff-button ff-primary"
                  onClick={() => showModal("request")}
                  disabled={!data || busy}
                >
                  <Plus size={17} />
                  Tạo yêu cầu
                </button>
              )}
            {dispatcher && (page === "journal" || page === "trips") && (
              <button
                className="ff-button ff-primary"
                onClick={() => {setArchive(false);setCatalogTab("vehicles");navigate("catalog")}}
                disabled={!data || busy}
              >
                <Plus size={17} />
                Lập chuyến
              </button>
            )}
            {dispatcher && page === "catalog" && !cargoProfile && !capacity && (
              <button
                className="ff-button ff-primary"
                onClick={() => {if(catalogTab==="vehicles")setArchive(false);showModal(catalogTab)}}
              >
                <Plus size={17} />
                {catalogTab === "vehicles"
                  ? "Thêm xe"
                  : catalogTab === "drivers"
                    ? "Thêm tài xế"
                    : "Thêm điểm dừng"}
              </button>
            )}
          </div>
        </div>
        {error && !modal && !reason && <ErrorMessage message={error} />}
        {!data && loading && (
          <div className="loading-panel" role="status">
            Đang tải dữ liệu vận hành…
          </div>
        )}
        {!data && !loading && (
          <button
            className="ff-button"
            onClick={() =>
              void load().catch((e) => setError((e as Error).message))
            }
          >
            Kết nối lại
          </button>
        )}
        {data && (
          <>
            {page==="overview"&&user.role==="customer"&&<CustomerStart book={kind=>{setStartKind(kind);showModal("request")}}/>}
            {page==="overview"&&dispatcher&&<DispatchStart data={data} go={navigate}/>}
            {page==="overview"&&user.role==="manager"&&<ManagerStart data={data} go={navigate}/>}
            {data.pagination && !capacity && !(fleetPage&&cargoProfile) && !['password','accounts'].includes(page) && user.role!=='admin' && <WorkspacePagination key={page+catalogTab+journeyView} resources={page==='catalog'?[catalogTab]:page==='routes'?(user.role==='driver'?['trips','route_proposals']:['route_proposals']):page==='requests'?['requests','trips']:page==='journal'?(journeyView==='schedule'?['trips']:['trips','vehicles']):user.role==='driver'&&page==='overview'?['trips']:['reports','history','notifications','compartments','lookup','pricing'].includes(page)?[]:user.role==='customer'?['requests']:['trips','requests']} meta={data.pagination} params={paging} setParams={setPaging} busy={loading||busy}/>}

            {["reports","history","notifications"].includes(page) && <RecordsPanel key={page} page={page} data={data}/>}
            {page === "pricing" && staff && <PricingPanel data={data}/>}
            {page === "payment-config" && user.role === "admin" && <PaymentConfiguration/>}
            {page === "password" && <PasswordPanel run={run} busy={busy}/>}
            {page === "accounts" && ["manager","admin"].includes(user.role) && <AccountsPanel data={data} run={run} busy={busy}/>}
            {page === "backup" && user.role === "admin" && <BackupsPanel data={data} run={run} busy={busy}/>}
            {staff && page === "overview" && (
              <>
                {dispatcher&&<section className="ff-section">
                  <SectionHead
                    title={
                      "Yêu cầu cần điều phối"
                    }
                    action={
                      <button
                        className="ff-text-button"
                        onClick={() => navigate("requests")}
                      >
                        Xem tất cả
                        <ArrowRight size={15} />
                      </button>
                    }
                  />
                  {requestList(
                    data.requests
                      .filter((r) =>
                        r.status === "pending",
                      )
                      .slice(0, 5),
                    true,
                  )}
                </section>}
                <div className="ff-overview-grid">
                  <section className="ff-section">
                    <SectionHead
                      title="Hành trình trên lịch"
                      description="Xem tuyến và các điểm dừng của từng xe."
                      action={
                        <button
                          className="ff-text-button"
                          onClick={() => navigate("journal")}
                        >
                          Mở bản đồ
                          <ArrowUpRight size={15} />
                        </button>
                      }
                    />
                    {data.trips[0] ? (
                      <>
                        <RouteGraphic
                          stops={data.trips[0].stops.map((s) => s.name)}
                          current={data.trips[0].current_seq - 1}
                        />
                        <div className="ff-route-legend">
                          <span>
                            {data.trips[0].code} ·{" "}
                            {dateTime(data.trips[0].stops[0].arrival)}
                          </span>
                          <button
                            className="ff-text-button"
                            onClick={() => setDetail(data.trips[0].id)}
                          >
                            Xem chuyến
                            <ChevronRight size={15} />
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="ff-empty">
                        Chưa có chuyến. Mở sổ hành trình để lập lịch.
                      </div>
                    )}
                  </section>
                  <section className="ff-next-action">
                    <p className="ff-kicker">Cần xử lý</p>
                    <strong>
                      {dispatcher
                        ? data.dashboard.pending_requests
                        : data.dashboard.pending_routes}
                    </strong>
                    <h2>
                      {dispatcher
                        ? "Yêu cầu đang chờ chuyến"
                        : "Đề nghị đổi tuyến chờ duyệt"}
                    </h2>
                    <p>Kiểm tra dữ liệu hiện hành trước khi quyết định.</p>
                    <button
                      className="ff-button"
                      onClick={() =>
                        navigate(dispatcher ? "requests" : "routes")
                      }
                    >
                      Xem danh sách
                      <ArrowRight size={16} />
                    </button>
                  </section>
                </div>
                {user.role === "manager" && (
                  <section className="ff-section">
                    <SectionHead
                      title="Mức sử dụng theo chặng"
                      description="Giá trị cao nhất trên mỗi chuyến; theo dõi riêng ghế, kg và m³."
                    />
                    <div className="ff-utilization">
                      {data.trips.map((t) => (
                        <div key={t.id}>
                          <strong>
                            {t.code}
                            <small>{t.vehicle.plate}</small>
                          </strong>
                          <div className="ff-meter-group">
                            {(t.vehicle.kind === "passenger"
                              ? [
                                  {
                                    label: "Ghế",
                                    unit: "seats" as const,
                                    total: t.vehicle.seats,
                                  },
                                ]
                              : [
                                  {
                                    label: "Khối lượng",
                                    unit: "kg" as const,
                                    total: t.vehicle.kg,
                                  },
                                  {
                                    label: "Thể tích",
                                    unit: "m3" as const,
                                    total: t.vehicle.m3,
                                  },
                                ]
                            ).map((m) => {
                              const value = t.segments.length
                                ? Math.max(
                                    0,
                                    Math.min(
                                      100,
                                      100 -
                                        (Math.min(
                                          ...t.segments.map((s) => s[m.unit]),
                                        ) /
                                          m.total) *
                                          100,
                                    ),
                                  )
                                : 0;
                              return (
                                <div className="ff-meter" key={m.unit}>
                                  <span>{m.label}</span>
                                  <meter
                                    min={0}
                                    max={100}
                                    value={value}
                                    aria-label={`${t.code} ${m.label}`}
                                  />
                                  <b>{Math.round(value)}%</b>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                    <p className="ff-footnote">
                      Tính từ sức chứa còn lại trên chặng tải cao nhất. Các phân
                      công cũ được giữ trong phép tính.
                    </p>
                  </section>
                )}
                {!dispatcher&&<>                <section className="ff-section">
                  <SectionHead
                    title={
                      "Kết quả phân công"
                    }
                    action={
                      <button
                        className="ff-text-button"
                        onClick={() => navigate("requests")}
                      >
                        Xem tất cả
                        <ArrowRight size={15} />
                      </button>
                    }
                  />
                  {requestList(
                    data.requests
                      .filter((r) =>
                        r.allocation,
                      )
                      .slice(0, 5),
                    true,
                  )}
                </section></>}
              </>
            )}

            {staff && page === "requests" && current && <><RequestActions request={current} data={data} run={run} busy={busy}/><RequestPayment key={current.id} request={current} user={user}/></>}
            {staff && page === "requests" && (
              <div className="ff-workbench">
                <section className="ff-request-queue" ref={queueRef}>
                  <div className="ff-queue-head">
                    <h2>
                      Danh sách yêu cầu<Tag>{data.pagination?.requests.total??shownRequests.length}</Tag>
                    </h2>
                    <label className="ff-search">
                      <Search size={17} />
                      <input
                        aria-label="Lọc yêu cầu trong trang"
                        placeholder="Mã, người gửi, tuyến…"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                      />
                    </label>
                    <select
                      value={filter}
                      onChange={(e) => {setFilter(e.target.value);setPaging({...paging,requests_status:e.target.value === "all" ? "" : e.target.value,requests_page:"1"})}}
                      aria-label="Lọc trạng thái yêu cầu"
                    >
                      <option value="all">Tất cả trạng thái</option>
                      {[
                        "pending",
                        "assigned",
                        "in_transit",
                        "pickup_pending",
                        "needs_contact",
                        "completed",
                        "expired",
                        "rejected",
                        "cancelled",
                      ].map((s) => (
                        <option key={s} value={s}>
                          {statusNames[s]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="ff-queue-items">
                    {shownRequests.map((r) => (
                      <button
                        key={r.id}
                        className={`ff-queue-item${r.id === selected ? " is-selected" : ""}`}
                        aria-pressed={r.id === selected}
                        onClick={() => pickRequest(r)}
                      >
                        <span>
                          <strong>{r.code}</strong>
                          {r.kind === "cargo" ? (
                            <Truck size={17} />
                          ) : (
                            <Bus size={17} />
                          )}
                        </span>
                        <b>
                          {r.pickup} → {r.dropoff}
                        </b>
                        <span>
                          {r.contact_name} · {loadLabel(r)}
                        </span>
                        <Status value={r.status} />
                      </button>
                    ))}
                    {!shownRequests.length && (
                      <div className="ff-empty">Không có yêu cầu phù hợp.</div>
                    )}
                  </div>
                </section>
                <div
                  className="ff-workbench-detail"
                  ref={detailRef}
                  tabIndex={-1}
                >
                  <button
                    className="ff-text-button ff-back-to-queue"
                    onClick={() =>
                      queueRef.current?.scrollIntoView({ block: "start" })
                    }
                  >
                    Về danh sách yêu cầu
                  </button>
                  {current ? (
                    <>
                      <section className="ff-section">
                        <SectionHead
                          title={`${current.code} · ${current.contact_name}`}
                          action={<Status value={current.status} />}
                        />
                        <div className="ff-request-route">
                          <MapPin size={20} />
                          <div>
                            <strong>
                              {current.pickup} → {current.dropoff}
                            </strong>
                            <span>
                              {dateTime(current.pickup_earliest)}–
                              {clock(current.pickup_latest)} · Hạn trả{" "}
                              {dateTime(current.delivery_latest)}
                            </span>
                          </div>
                          <b>{loadLabel(current)}</b>
                        </div>
                        <div className="ff-goods-list">
                          <RequestAddresses request={current}/>
                          {current.goods.map((g) => (
                            <Tag key={g}>{goodsNames[g]}</Tag>
                          ))}
                          {current.min_temp !== null && (
                            <Tag>
                              <Thermometer size={13} />
                              {current.min_temp} đến {current.max_temp}°C
                            </Tag>
                          )}
                        </div>
                        <p className="ff-description">
                          {current.note || "Không có ghi chú thêm."}
                        </p>
                        {current.allocation && (
                          <div className="ff-decision">
                            <CheckCircle2 size={18} />
                            <p>
                              Đã phân công{" "}
                              <strong>{current.allocation.trip_code}</strong>
                              <span>
                                {current.allocation.approved_by} ·{" "}
                                {dateTime(current.allocation.created_at)}
                              </span>
                            </p>
                            <button
                              className="ff-text-button"
                              onClick={() =>
                                setDetail(current.allocation!.trip_id)
                              }
                            >
                              Xem chuyến
                              <ChevronRight size={15} />
                            </button>
                          </div>
                        )}
                        {["pickup_pending", "needs_contact"].includes(
                          current.status,
                        ) && (
                          <p className="ff-warning">
                            {current.status === "pickup_pending"
                              ? "Khách đang xem xét điểm đón mới; thông tin cam kết cũ được giữ đến khi khách đồng ý."
                              : "Khách cần điều phối liên hệ lại. Chưa cập nhật điểm đón theo phương án mới."}
                          </p>
                        )}
                        {current.decision_note && (
                          <p className="ff-description">
                            Ghi chú xử lý: {current.decision_note}
                          </p>
                        )}
                        {dispatcher &&
                          current.allocation &&
                          current.status !== "completed" && (
                            <div className="ff-manual">
                              <button
                                className="ff-button"
                                disabled={busy}
                                onClick={() => {
                                  setError("");
                                  setReason({
                                    request: current,
                                    action: "unassign",
                                  });
                                }}
                              >
                                Gỡ phân công để xếp lại
                              </button>
                            </div>
                          )}
                      </section>
                      {current.status === "pending" && (
                        <section className="ff-section">
                          <SectionHead
                            title="Chuyến phù hợp"
                            description="Chỉ xe đáp ứng lịch, tuyến, sức chứa từng chặng và điều kiện vận chuyển mới được xếp hạng."
                            action={
                              <Tag>
                                {matching
                                  ? "Đang kiểm tra…"
                                  : `${match?.candidates.length || 0} phương án`}
                              </Tag>
                            }
                          />
                          {matching && !match && (
                            <div className="loading-panel" role="status">
                              Đang đối chiếu lịch và tính điểm. Chưa giữ chỗ.
                            </div>
                          )}
                          {matchError && <ErrorMessage message={matchError} />}
                          <button className="ff-button" disabled={matching||busy} onClick={()=>setAiRetry(v=>v+1)}><RefreshCw size={15}/>{matching?'Đang phân tích…':'Xếp hạng lại'}</button>
                          {match && (
                            <>
                              <div className="ff-ai-result" role="status"><strong>{match.policy==='fleetflow-weighted-v1'?'Xếp hạng theo 5 tiêu chí':match.ai_used?'Đề xuất AI · '+match.ai_model:'Kết quả kiểm tra nghiệp vụ'}</strong><p>{match.ai_message}</p>{match.policy==='fleetflow-weighted-v1'&&match.candidates.length>3&&<p>Đang hiện đủ {match.candidates.length} xe, gồm các xe cùng nhóm ưu tiên với xe thứ ba.</p>}<small>{match.eligible_count} xe đủ điều kiện · {match.analysed_count} xe trong danh sách phân tích{match.ai_used?` · ${(match.ai_duration_ms/1000).toFixed(1)} giây${match.ai_cached?' · Dùng lại cùng dữ liệu đã kiểm tra':''}`:''}</small><p>{match.ranking}</p></div>
                              <Comparison match={match}/>
                              <div className="ff-candidates">
                                {match.candidates.map((c) => (
                                  <article
                                    className="ff-candidate" id={"choice-"+c.trip_id} tabIndex={-1}
                                    key={c.trip_id}
                                  >
                                    <div className="ff-candidate-head">
                                      <div>
                                        <h3>
                                          {c.trip_code}
                                          <span>{c.plate}</span>
                                        </h3>
                                        <p>
                                          {c.driver} · Đón{" "}
                                          {c.pickup_at
                                            ? dateTime(c.pickup_at)
                                            : "—"}
                                        </p>
                                      </div>
                                      <Tag status="assigned">
                                        <Check size={13} />
                                        {c.spatial?.status==='review'?'Cần kiểm tra thực địa':'Đủ điều kiện'}
                                      </Tag>
                                    </div>
                                    <TripScore key={c.trip_id} row={c} analysis={c.score!=null&&match.ai_model&&c===match.candidates[0]?match.analysis_id:undefined}/>
                                    {c.ai_explanation&&<p className="ff-ai-explanation"><strong>Lý do phương án:</strong> {c.ai_explanation}</p>}
                                    {c.spatial && c.spatial.status!=='not_requested' && <section className="ff-spatial-evidence" aria-label="Căn cứ địa chỉ và GPS">
                                      <h4>Đường đi & vị trí xe</h4>
                                      <dl>
                                        {c.spatial.vehicle_to_pickup_m!==undefined&&<div><dt>Xe → điểm đón (ước lượng từ GPS)</dt><dd>{num(c.spatial.vehicle_to_pickup_m/1000)} km đường chim bay</dd></div>}
                                        <div><dt>Tiếp cận điểm đón</dt><dd>{c.spatial.pickup_offset_m===null?'Chưa xác định':`${num(c.spatial.pickup_offset_m/1000)} km`}</dd></div>
                                        <div><dt>Tiếp cận điểm trả</dt><dd>{c.spatial.dropoff_offset_m===null?'Chưa xác định':`${num(c.spatial.dropoff_offset_m/1000)} km`}</dd></div>
                                        <div><dt>Thời gian tăng thêm</dt><dd>{c.spatial.added_duration_s===null?'Chưa xác định':`${num(c.spatial.added_duration_s/60)} phút`}</dd></div>
                                      </dl>
                                      <p>Giới hạn: {num(c.spatial.policy.max_point_m/1000)} km mỗi điểm · tăng tối đa {num(c.spatial.policy.max_added_s/60)} phút cả yêu cầu.</p>
                                      <p>{c.spatial.gps.simulated?'Đang dùng VỊ TRÍ MÔ PHỎNG, không phải GPS xe thật':c.spatial.gps.used?'Đã dùng GPS điện thoại':'Chưa dùng GPS để xác nhận vị trí hiện tại'}{c.spatial.gps.observed_at?` · Ghi nhận ${dateTime(c.spatial.gps.observed_at)} · ${c.spatial.gps.simulated?'sai số giả lập':'sai số'} ${num(c.spatial.gps.accuracy_m ?? 0)} m`:''}.</p>
                                      {c.spatial.route_stop && <RouteStop point={c.spatial.route_stop}/>}
                                      {c.spatial.pickup_eta && <p>Đón ước tính: {dateTime(c.spatial.pickup_eta)} · Trả: {dateTime(c.spatial.dropoff_eta!)}.</p>}
                                      {c.spatial.warnings.length>0 && <ul>{c.spatial.warnings.map(w=><li key={w}>{w}</li>)}</ul>}
                                      <p>OSRM / OpenStreetMap · đường ô tô tham khảo, chưa xét giao thông trực tiếp và hạn chế xe tải.</p>
                                      {dispatcher && c.spatial.status==='review' && <label className="ff-spatial-ack"><input type="checkbox" checked={spatialAcks.includes(ackKey(current.id,c.trip_id))} onChange={e=>setSpatialAcks(old=>e.target.checked?[...old,ackKey(current.id,c.trip_id)]:old.filter(k=>k!==ackKey(current.id,c.trip_id)))}/>{c.spatial.gps.simulated?'Tôi xác nhận đây là dữ liệu mô phỏng và chỉ duyệt để thử phần mềm.':'Tôi đã kiểm tra ghim, vị trí xe và xác nhận có thể đón/trả trước khi duyệt.'}</label>}
                                    </section>}
                                    <div className="ff-capacity-proof">
                                      <div>
                                        <span>Ít nhất trên các chặng</span>
                                        <strong>
                                          {c.kind === "passenger"
                                            ? `${c.min_seats} ghế`
                                            : `${num(c.min_kg)} kg · ${num(c.min_m3)} m³`}
                                        </strong>
                                      </div>
                                      <ArrowRight size={18} />
                                      <div>
                                        <span>Còn lại sau khi nhận</span>
                                        <strong>
                                          {c.kind === "passenger"
                                            ? `${c.min_seats - current.seats} ghế`
                                            : `${num(c.min_kg - current.kg)} kg · ${num(c.min_m3 - current.m3)} m³`}
                                        </strong>
                                      </div>
                                    </div>
                                    <div className="ff-candidate-actions">
                                      <button
                                        className="ff-text-button"
                                        onClick={() => setDetail(c.trip_id)}
                                      >
                                        Xem từng chặng
                                        <ArrowUpRight size={14} />
                                      </button>
                                      {c.compartment && <span>Khoang phù hợp: <strong>{c.compartment.name}</strong></span>}
                                      {dispatcher && (
                                        <button
                                          className="ff-button ff-primary"
                                          disabled={busy || matching || (c.spatial?.status==='review' && !spatialAcks.includes(ackKey(current.id,c.trip_id)))}
                                          onClick={() =>
                                            assignment(
                                              current,
                                              c.trip_id,
                                              c.trip_version,
                                            )
                                          }
                                        >
                                          <Check size={16} />
                                          {busy
                                            ? "Đang lưu…"
                                            : "Chấp thuận ghép"}
                                        </button>
                                      )}
                                    </div>
                                  </article>
                                ))}
                              </div>
                              {!match.candidates.length && (
                                <div className="ff-empty">
                                  <Route size={25} />
                                  <h3>Chưa có chuyến đủ điều kiện</h3>
                                  <p>
                                    Kiểm tra ngày vận chuyển, lịch xe và lý do
                                    bị loại.
                                  </p>
                                </div>
                              )}
                              <details className="ff-reasons">
                                <summary>
                                  Vì sao các chuyến khác chưa phù hợp?
                                </summary>
                                {match.rejected.map((c) => (
                                  <div key={c.trip_id}>
                                    <strong>{c.trip_code}</strong>
                                    <ul>
                                      {c.reasons.map((reason) => (
                                        <li key={reason}>{reason}</li>
                                      ))}
                                    </ul>
                                  </div>
                                ))}
                              </details>
                            </>
                          )}
                          {dispatcher ? (
                            <div className="ff-manual">
                              <h3>Điều chỉnh thủ công</h3>
                              <AiHistoryPanel requestId={current.id} reloadKey={match?.analysis_id}/>
                              <p>
                                Chọn chuyến khác và ghi lý do; server kiểm tra lại đầy đủ
                                trước khi lưu phân công.
                              </p>
                              <label>Lý do chỉnh thủ công<input value={manualReason} maxLength={500} onChange={e=>setManualReason(e.target.value)}/></label>
                              {manual && <label className="ff-spatial-ack"><input type="checkbox" checked={spatialAcks.includes(ackKey(current.id,manual))} onChange={e=>setSpatialAcks(old=>e.target.checked?[...old,ackKey(current.id,manual)]:old.filter(k=>k!==ackKey(current.id,manual)))}/>Tôi đã kiểm tra địa chỉ, GPS và khả năng đón/trả của chuyến chọn thủ công. Hệ thống vẫn chặn phương án vượt giới hạn.</label>}
                              <div>
                                <RemoteSelect resource="/trips" label="Chuyến ghép thủ công" value={manual} onChange={setManual}/>
                                <button
                                  className="ff-button"
                                  disabled={busy || !manual || matching || manualReason.trim().length < 2}
                                  onClick={async () => {
                                    try {const t=await api<FleetTrip>(`/trips/${manual}`);assignment(current,t.id,t.version,manualReason,true)}catch(e){setError((e as Error).message)}
                                  }}
                                >
                                  Kiểm tra & chấp thuận
                                </button>
                              </div>
                              <button
                                className="ff-text-button ff-danger"
                                disabled={busy}
                                onClick={() => {
                                  setError("");
                                  setReason({
                                    request: current,
                                    action: "reject",
                                  });
                                }}
                              >
                                Từ chối yêu cầu
                              </button>
                            </div>
                          ) : (
                            <p className="ff-permission-note">
                              <ShieldCheck size={16} />
                              Điều phối viên chấp thuận ghép chuyến. Giám đốc
                              xem kết quả và hiệu suất.
                            </p>
                          )}
                        </section>
                      )}
                    </>
                  ) : (
                    <div className="ff-empty">
                      Chọn yêu cầu để xem chi tiết.
                    </div>
                  )}
                </div>
              </div>
            )}

            {user.role === "customer" && page === "overview" && (
              <>
                {data.requests
                  .filter(
                    (r) =>
                      r.status === "pickup_pending" &&
                      r.pickup_change?.status === "pending",
                  )
                  .map((r) => {
                    const c = r.pickup_change!;
                    return (
                      <section className="ff-consent" key={c.id}>
                        <Tag status="pickup_pending">Cần bạn xác nhận</Tag>
                        <h2>Điểm đón mới cho {r.code}</h2>
                        <p>
                          Chuyến {r.allocation?.trip_code} đã được duyệt thay
                          đổi tuyến. Xem phương án mới trước khi xác nhận.
                        </p>
                        <div className="ff-change-comparison">
                          <div>
                            <span>Đã cam kết</span>
                            <strong>{c.old_pickup}</strong>
                            <small>
                              {dateTime(c.old_earliest)}–{clock(c.old_latest)}
                            </small>
                          </div>
                          <ArrowRight size={20} />
                          <div>
                            <span>Đề nghị mới</span>
                            <strong>{c.new_pickup}</strong>
                            <small>{dateTime(c.new_time)}</small>
                          </div>
                        </div>
                        <div className="ff-actions">
                          <button
                            className="ff-button ff-primary"
                            disabled={busy}
                            onClick={() =>
                              void run(
                                `/pickup-changes/${c.id}/decision`,
                                {
                                  request_version: r.version,
                                  change_version: c.version,
                                  accept: true,
                                },
                                "Đã xác nhận điểm đón mới.",
                              )
                            }
                          >
                            Đồng ý điểm mới
                          </button>
                          <button
                            className="ff-button"
                            disabled={busy}
                            onClick={() =>
                              void run(
                                `/pickup-changes/${c.id}/decision`,
                                {
                                  request_version: r.version,
                                  change_version: c.version,
                                  accept: false,
                                },
                                "Đã gửi phản hồi để điều phối liên hệ lại.",
                              )
                            }
                          >
                            Cần điều phối liên hệ lại
                          </button>
                        </div>
                        <p className="ff-footnote">
                          Điểm đón cũ được giữ đến khi bạn đồng ý.
                        </p>
                      </section>
                    );
                  })}
                <section className="ff-section">
                  {!data.requests.length&&requestList([])}
                  <div className="ff-customer-details">
                    {data.requests.map((r) => (
                      <details key={r.id} onToggle={e=>{const open=e.currentTarget.open;setExpandedCustomer(previous=>previous[r.id]===open?previous:{...previous,[r.id]:open})}}>
                        <summary className="rh-order">
                          <span><b>{r.code}</b><Status value={r.status}/></span>
                          <strong>{r.pickup} → {r.dropoff}</strong>
                          <span>{loadLabel(r)} · {dateTime(r.pickup_earliest)} – {clock(r.pickup_latest)}</span>
                          <span className="rh-open">{r.allocation?r.allocation.trip_code+' · ':''}Xem chi tiết <ChevronRight size={16}/></span>
                        </summary>
                        {expandedCustomer[r.id]&&<><p>{[r.note,...r.goods.map(g=>goodsNames[g])].filter(Boolean).join(" · ")}</p><RequestAddresses request={r}/>{r.status==="pending"&&<CustomerSuggestions request={r}/>}{r.status!=="expired"&&<><RequestActions request={r} data={data} run={run} busy={busy}/><RequestPayment request={r} user={user}/></>}
                        {r.min_temp !== null && (
                          <p>
                            Nhiệt độ bảo quản: {r.min_temp} đến {r.max_temp}°C
                          </p>
                        )}
                        {r.allocation && (
                          <p>
                            Đã được {r.allocation.approved_by} phân công ·{" "}
                            {dateTime(r.allocation.created_at)}
                          </p>
                        )}
                        {r.decision_note && <p>{r.decision_note}</p>}
                        {r.status==="expired" && <button type="button" className="ff-button primary" onClick={()=>{setStartKind(r.kind);showModal("request")}}>Đặt lại</button>}
                        {r.status === "needs_contact" && (
                          <p className="ff-warning">
                            Đang chờ điều phối liên hệ để xếp lại điểm đón.
                          </p>
                        )}
                        </>}
                      </details>
                    ))}
                  </div>
                </section>
              </>
            )}

            {user.role === "driver" &&
              (page === "overview" || page === "routes") && (
                <>
                  <label className="ff-trip-selector">
                    Chuyến được giao
                    <select
                      value={selectedTrip?.id || ""}
                      onChange={(e) => setDriverTripId(e.target.value)}
                    >
                      {data.trips.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.code} · {t.vehicle.plate} ·{" "}
                          {t.stops[0] ? dateTime(t.stops[0].arrival) : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  {data.user.driver_profile&&<details className="rh-profile"><summary>Hồ sơ tài xế</summary><section className="ff-record"><div><strong>Hồ sơ tài xế của bạn</strong><p>{data.user.driver_profile.name} · {data.user.driver_profile.phone} · {data.user.driver_profile.active?'Đang hoạt động':'Tạm ngừng'}</p></div></section></details>}
                  {selectedTrip && page === "overview" ? (
                    <>
                      <SharingStatus gps={gps}/>
                      <DriverStart key={selectedTrip.id} trip={selectedTrip} gps={gps} busy={busy} run={run}/>
                      <DriverRoute trip={selectedTrip} go={navigate}/>
                      <Suspense fallback={<p role="status">Đang mở bản đồ…</p>}><JourneyMap
                        trips={[selectedTrip]}
                        role={user.role}
                        single
                        openTrip={(t) => setDetail(t.id)}
                      /></Suspense>
                      <section className="ff-section">
                        <SectionHead
                          title="Tiến độ chuyến"
                          description="Xác nhận điểm đã đi qua/đóng nhận. GPS không tự xác nhận đón hoặc trả khách."
                          action={<Status value={selectedTrip.status} />}
                        />
                        <ol className="ff-stop-list">
                          {selectedTrip.stops.map((s) => (
                            <li
                              key={s.id}
                              className={
                                s.seq <= selectedTrip.current_seq
                                  ? "is-passed"
                                  : ""
                              }
                            >
                              <span>{s.seq}</span>
                              <div>
                                <strong>{s.name}</strong>
                                <small>
                                  {s.seq <= selectedTrip.current_seq
                                    ? "Đã đóng nhận theo cập nhật chuyến"
                                    : "Theo lịch dự kiến"}
                                </small>
                              </div>
                              <time>{clock(s.arrival)}</time>
                            </li>
                          ))}
                        </ol>
                        {selectedTrip.status==="in_progress" && (
                          <div className="ff-progress-actions"><StopEvents key={selectedTrip.id+":"+selectedTrip.current_seq} trip={selectedTrip} run={run} busy={busy}/></div>
                        )}
                      </section>
                      <section className="ff-section">
                        <SectionHead title="Yêu cầu trên chuyến" /><TripDeliveryPanel key={selectedTrip.id} trip={selectedTrip} run={run} busy={busy} alwaysOpen/>
                      </section>
                    </>
                  ) : !selectedTrip ? (
                    <div className="ff-empty">
                      <Route size={25} />
                      <h3>Bạn chưa có chuyến được giao</h3>
                      <p>
                        Điều phối cần lập chuyến và gán hồ sơ tài xế của bạn.
                      </p>
                    </div>
                  ) : (
                    page === "routes" && (
                      <section className="ff-section">
                        <SectionHead
                          title={`Đề xuất tuyến thay thế · ${selectedTrip.code}`}
                          description="Giữ tuyến hiện tại đến khi được duyệt."
                        />
                        <DriverRouteForm
                          key={`${selectedTrip.id}:${selectedTrip.route_revision}`}
                          trip={selectedTrip}
                          locations={data.locations}
                          run={run}
                          busy={busy}
                          blocked={data.route_proposals.some(
                            (p) =>
                              p.trip_id === selectedTrip.id &&
                              p.status === "pending",
                          )}
                        />
                      </section>
                    )
                  )}
                </>
              )}

            {page === "journal" && (
              <>
                <div className="ff-journey-tabs journal-switch">
                  <button
                    aria-pressed={journeyView === "map"}
                    className={journeyView === "map" ? "is-active" : ""}
                    onClick={() => setJourneyView("map")}
                  >
                    <Map size={17} />
                    Bản đồ hành trình
                  </button>
                  <button
                    aria-pressed={journeyView === "calendar"}
                    className={journeyView === "calendar" ? "is-active" : ""}
                    onClick={() => setJourneyView("calendar")}
                  >
                    <CalendarDays size={17} />
                    Lịch & danh sách
                  </button>
                  {staff&&<button aria-pressed={journeyView==='schedule'} className={journeyView==='schedule'?'is-active':''} onClick={()=>setJourneyView('schedule')}>Quản lý chuyến</button>}
                </div>
                {staff&&journeyView!=='schedule'&&<SimulationPanel writable={dispatcher} refresh={()=>void load(true)} onOpenRequest={id=>{setSelected(id);setPage('requests')}}/>}
                {staff&&journeyView==='schedule'? <div className="merged-schedule"><TripsPanel data={data} run={run} busy={busy} open={setDetail}/></div> : journeyView === "map" ? (
                  <Suspense fallback={<p role="status">Đang mở bản đồ…</p>}><JourneyMap
                    trips={data.trips}
                    role={user.role}
                    openTrip={(t) => setDetail(t.id)}
                  /></Suspense>
                ) : (
                  <JourneyJournal
                    trips={data.trips}
                    vehicles={data.vehicles}
                    onOpenTrip={(t) => setDetail(t.id)}
                  />
                )}
              </>
            )}

            {page === "routes" && (
              <section className="ff-section">
                <SectionHead
                  title={
                    user.role === "driver"
                      ? "Đề nghị của tôi"
                      : "Đề nghị đổi tuyến"
                  }
                  description="Mỗi đề nghị chỉ được xử lý một lần."
                  action={<Tag>{data.route_proposals.length} đề nghị</Tag>}
                />
                {!data.route_proposals.length && (
                  <div className="ff-empty">
                    <CornerUpRight size={25} />
                    <h3>Chưa có đề nghị đổi tuyến</h3>
                    <p>
                      {user.role === "driver"
                        ? "Gửi đề nghị qua biểu mẫu phía trên."
                        : "Các đề nghị của tài xế sẽ xuất hiện tại đây."}
                    </p>
                  </div>
                )}
                {data.route_proposals.map((p) => (
                  <article className="ff-route-proposal" key={p.id}>
                    <div className="ff-proposal-title">
                      <div>
                        <h3>
                          {p.trip_code} · {p.driver}
                        </h3>
                        <p>Gửi {dateTime(p.created_at)}</p>
                      </div>
                      <Status value={p.status} />
                    </div>
                    <blockquote>{p.reason}</blockquote>
                    <div className="ff-route-comparison">
                      <div>
                        <span>Tuyến trước thay đổi</span>
                        <RouteGraphic
                          stops={p.old_route.map((s) => s.name)}
                          current={-1}
                        />
                        <p>
                          {dateTime(p.old_route[0].arrival)} →{" "}
                          {dateTime(p.old_route.at(-1)!.arrival)}
                        </p>
                      </div>
                      <div>
                        <span>Tuyến được đề nghị</span>
                        <RouteGraphic
                          revised
                          stops={p.new_route.map((s) => s.name)}
                          current={-1}
                        />
                        <p>
                          {dateTime(p.new_route[0].arrival)} →{" "}
                          {dateTime(p.new_route.at(-1)!.arrival)}
                        </p>
                      </div>
                    </div>
                    <div className="ff-impact">
                      <ShieldCheck size={18} />
                      <p>
                        <strong>Ảnh hưởng đến đơn đã phân công</strong>
                        <span>
                          {p.affected_requests.length} yêu cầu liên quan; khách
                          xác nhận khi thay điểm hoặc giờ đón. Ghép mới dùng
                          tuyến đã được duyệt.
                        </span>
                      </p>
                    </div>
                    {p.schedule_minutes && <p>Tổng thời gian theo lịch: {p.schedule_minutes.old} → {p.schedule_minutes.new} phút. <span className="ff-footnote">{p.schedule_minutes.basis}</span></p>}
                    {p.affected_requests.length > 0 && <div className="ff-table-scroll"><table className="ff-table"><thead><tr><th>Yêu cầu</th><th>Điểm đón</th><th>Giờ trả theo tuyến đề nghị</th><th>Hạn cam kết</th><th>Đánh giá</th></tr></thead><tbody>{p.affected_requests.map(r=><tr key={r.id}><td>{r.code}</td><td>{r.pickup_changed ? "Cần khách xác nhận thay đổi" : "Giữ nguyên"}</td><td>{r.new_dropoff_time ? dateTime(r.new_dropoff_time) : "Điểm trả bị bỏ"}</td><td>{dateTime(r.deadline)}</td><td>{r.within_deadline ? "Trong hạn" : "Không đáp ứng cam kết"}</td></tr>)}</tbody></table></div>}
                    {p.status === "pending" && staff && (
                      <RouteDecisionForm proposal={p} run={run} busy={busy} />
                    )}
                    {staff && ["awaiting_customer","needs_contact"].includes(p.status) && <button className="ff-button" disabled={busy} onClick={()=>void run(`/route-proposals/${p.id}/withdraw`,{proposal_version:p.version,note:"Rút phương án để xử lý lại ảnh hưởng; giữ tuyến hiện hành."},"Đã rút phương án, giữ tuyến hiện hành.")}>Rút phương án và xử lý lại</button>}
                    {p.status !== "pending" && (
                      <div className="ff-decision">
                        <CheckCircle2 size={18} />
                        <p>
                          {statusNames[p.status]} bởi{" "}
                          <strong>{p.decided_by}</strong>
                          <span>
                            {p.decided_at ? dateTime(p.decided_at) : ""} ·{" "}
                            {p.decision_note || "Không có ghi chú thêm."}
                          </span>
                        </p>
                      </div>
                    )}
                  </article>
                ))}
              </section>
            )}

            {staff && page === "catalog" && (
              <section className="ff-section">
                <div className="ff-journey-tabs ff-catalog-tabs">
                  {(["vehicles", "drivers", "locations"] as const).map((t) => (
                    <button
                      key={t}
                      aria-pressed={catalogTab === t}
                      className={catalogTab === t ? "is-active" : ""}
                      onClick={() => {setCargoProfile(undefined);setCatalogTab(t)}}
                    >
                      {t === "vehicles"
                        ? (dispatcher?"Đội xe":"Phương tiện")
                        : t === "drivers"
                          ? "Tài xế"
                          : "Điểm dừng"}
                    </button>
                  ))}
                </div>
                {fleetPage&&!cargoProfile&&!archive&&<div className="fleet-filter">
                  {dispatcher&&<label>Trạng thái xe<select value={capacity?'':yardFilter} disabled={capacity} onChange={e=>filterYard(e.target.value)}>
                    <option value="">Tất cả xe</option><option value="ready">Sẵn sàng</option><option value="running">Đang chạy</option>
                    <option value="planned">Đã có lịch</option><option value="maintenance">Bảo trì</option>
                  </select></label>}
                  <button className="ff-button" aria-pressed={capacity} onClick={()=>filterYard(capacity?'':'capacity')}><Search size={16}/>{capacity?'Về danh sách xe':'Tìm xe còn sức chứa'}</button>
                </div>}
                {fleetPage&&cargoProfile?<div className="fleet-nested">
                  <button className="ff-button" onClick={()=>setCargoProfile(undefined)}>← Về đội xe</button>
                  <CompartmentsPanel key={cargoProfile.id} profile={cargoProfile} data={data} run={run} busy={busy}/>
                </div>:capacity?<div className="fleet-nested"><LookupPanel data={data} open={setDetail}/></div>:yardMode ? <VehicleYard cargo={setCargoProfile} rows={data.vehicles} busy={busy} run={run} archive={archive}
                  toggle={()=>{setYardFilter("");setArchive(!archive);setPaging({...paging,vehicles_page:"1",vehicles_q:""})}}
                  book={v=>{setYardVehicle(v);showModal("trip")}}
                  edit={v=>{setEditVehicle(v);showModal("capabilities")}}
                  manual={()=>{setYardVehicle(undefined);showModal("trip")}}/>
                : catalogTab === "locations" ? <LocationCoordinates data={data} refresh={()=>void load(true)}/> : <div className="ff-table-scroll">
                  <table className="ff-table">
                    <thead>
                      <tr>
                        {(catalogTab === "vehicles"
                          ? [
                              "Phương tiện",
                              "Loại / sức chứa",
                              "Điều kiện chuyên chở",
                              "Thao tác",
                            ]
                          : catalogTab === "drivers"
                            ? ["Tài xế", "Liên hệ", "Trạng thái"]
                            : ["Mã điểm", "Tên điểm dừng"]
                        ).map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {catalogTab === "vehicles"
                        ? data.vehicles.map((v) => (
                            <tr key={v.id}>
                              <td>
                                <strong>{v.plate}</strong>
                                <span className="ff-cell-note">{v.name}</span>
                              </td>
                              <td>
                                {v.kind === "passenger" ? "Xe khách" : "Xe tải"}
                                <span className="ff-cell-note">
                                  {loadLabel(v)}
                                </span>
                              </td>
                              <td>
                                {v.features
                                  .map((f) =>
                                    f === "frozen"
                                      ? "Khoang lạnh / đông lạnh"
                                      : "Bảo vệ hàng dễ vỡ",
                                  )
                                  .join(" · ") || "Thông thường"}
                                {v.min_temp !== null && (
                                  <span className="ff-cell-note">
                                    {v.min_temp} đến {v.max_temp}°C
                                  </span>
                                )}
                              </td>
                              <td>
                                {dispatcher && <button className="ff-button" disabled={busy} onClick={()=>void run(`/vehicles/${v.id}/state`,{status:v.status === "active" ? "maintenance" : "active"},"Đã cập nhật trạng thái xe.","PUT")}>{v.status === "active" ? "Chuyển bảo trì" : "Đưa vào hoạt động"}</button>}
                                {!dispatcher&&v.kind==="cargo"&&<button className="ff-button" onClick={()=>setCargoProfile(v)}>Xem khoang hàng</button>}
                                {dispatcher && v.kind === "cargo" && (
                                  <button
                                    className="ff-text-button"
                                    onClick={() => {
                                      setEditVehicle(v);
                                      showModal("capabilities");
                                    }}
                                  >
                                    Cập nhật điều kiện
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))
                        : catalogTab === "drivers"
                          ? data.drivers.map((d) => (
                              <tr key={d.id}>
                                <td>{d.name}</td>
                                <td>{d.phone}</td>
                                <td>
                                  {d.active ? "Hoạt động" : "Ngưng hoạt động"}
                                  {dispatcher && <button className="ff-button" disabled={busy} onClick={()=>void run(`/drivers/${d.id}/state`,{active:!d.active},"Đã cập nhật tài xế.","PUT")}>{d.active ? "Ngưng nhận chuyến" : "Cho nhận chuyến"}</button>}
                                </td>
                              </tr>
                            ))
                          : data.locations.map((l) => (
                              <tr key={l.id}>
                                <td>{l.code}</td>
                                <td>{l.name}</td>
                              </tr>
                            ))}
                    </tbody>
                  </table>
                </div>}
              </section>
            )}
          </>
        )}
        <footer className="ff-footer">
          <span>FleetFlow · Điều phối trên từng chặng</span>
          <span>Bản đồ OpenStreetMap</span>
        </footer>
      </main>
      {data && modal && (
        <Dialog
          title={
            modal === "request"
              ? "Tạo yêu cầu vận chuyển"
              : modal === "trip"
                ? (yardVehicle?"Lập chuyến · "+yardVehicle.plate:"Lập chuyến vận chuyển")
                : modal === "vehicles"
                  ? "Thêm phương tiện"
                  : modal === "drivers"
                    ? "Thêm tài xế"
                    : modal === "locations"
                      ? "Thêm điểm dừng"
                      : "Cập nhật điều kiện chuyên chở"
          }
          close={() => {
            if (!busy) {
              setModal(null);
              setError("");
            }
          }}
        >
          {error && (
            <div className="ff-dialog-error">
              <ErrorMessage message={error} />
            </div>
          )}
          {modal === "request" ? (
            <RequestForm startKind={startKind}
              locations={data.locations}
              user={user}
              run={run}
              busy={busy}
              close={() => setModal(null)}
            />
          ) : modal === "trip" ? (
            <TripForm
              profile={yardVehicle}
              data={data}
              run={run}
              busy={busy}
              close={() => setModal(null)}
            />
          ) : (
            <CatalogForm
              type={modal}
              vehicle={editVehicle || undefined}
              run={run}
              busy={busy}
              close={() => setModal(null)}
            />
          )}
        </Dialog>
      )}
      {reason && (
        <Dialog
          title={
            reason.action === "reject"
              ? "Từ chối yêu cầu"
              : "Gỡ phân công để xếp lại"
          }
          close={() => {
            if (!busy) {
              setReason(null);
              setError("");
            }
          }}
        >
          {error && (
            <div className="ff-dialog-error">
              <ErrorMessage message={error} />
            </div>
          )}
          <ReasonForm
            request={reason.request}
            action={reason.action}
            run={run}
            busy={busy}
            close={() => setReason(null)}
          />
        </Dialog>
      )}
      {detail && (
        <Dialog
          title={detailedTrip ? `${detailedTrip.code} · ${detailedTrip.vehicle.plate}` : 'Chi tiết chuyến xe'}
          close={() => setDetail(null)}
        >
          {detailError && <ErrorMessage message={detailError}/>}
          {detailedTrip ? <TripDetail trip={detailedTrip} /> : !detailError && <p role="status">Đang tải lịch và sức chứa chuyến…</p>}
        </Dialog>
      )}
      {toast && (
        <div className="ff-toast" role="status">
          <CheckCircle2 size={19} />
          <span>{toast}</span>
          <button
            className="ff-icon"
            aria-label="Đóng thông báo"
            onClick={() => setToast("")}
          >
            <X size={16} />
          </button>
        </div>
      )}
    </WorkspaceFrame>
  );
}

function TripDetail({ trip }: { trip: FleetTrip }) {
  const [history, setHistory] = useState<{
      routes: { revision: number; route: RoutePoint[]; created_at: string }[];
      progress: {
        seq: number;
        status: string;
        observed_at?:string|null;
        note: string;
        created_at: string;
      }[];
    } | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    api<NonNullable<typeof history>>(`/trips/${trip.id}/history`)
      .then((r) => {
        if (alive) setHistory(r);
      })
      .catch((e) => {
        if (alive) setError((e as Error).message);
      });
    return () => {
      alive = false;
    };
  }, [trip.id]);
  return (
    <div className="ff-dialog-content">
      <p>
        {trip.driver} · Tuyến v{trip.route_revision} ·{" "}
        {statusNames[trip.status]}
      </p>
      <RouteGraphic
        stops={trip.stops.map((s) => s.name)}
        current={trip.current_seq - 1}
      />
      <h3>Lịch qua điểm dừng</h3>
      <div className="ff-segment-list">
        {trip.stops.map((s) => (
          <div key={s.id}>
            <span>
              {s.name}
              <small>
                {s.seq <= trip.current_seq
                  ? "Đã đóng nhận theo cập nhật"
                  : "Theo lịch dự kiến"}
              </small>
            </span>
            <strong>{dateTime(s.arrival)}</strong>
          </div>
        ))}
      </div>
      <h3>Sức chứa còn lại từng chặng</h3>
      <div className="ff-segment-list">
        {trip.segments.map((s) => (
          <div key={s.seq}>
            <span>
              {s.from} → {s.to}
            </span>
            <strong>{loadLabel({ ...s, kind: trip.vehicle.kind })}</strong>
          </div>
        ))}
      </div>
      {error && <ErrorMessage message={error} />}
      <details className="ff-history">
        <summary>Lịch sử tuyến & cập nhật tiến độ</summary>
        {history?.routes.map((r) => (
          <div key={r.revision}>
            <strong>Tuyến v{r.revision}</strong>
            <p>{r.route.map((s) => s.name).join(" → ")}</p>
            <small>{dateTime(r.created_at)}</small>
          </div>
        ))}
        {history?.progress.map((p, i) => (
          <div key={i}>
            <strong>
              {statusNames[p.status]} · Điểm {p.seq}
            </strong>
            <p>{p.note || "Cập nhật tiến độ chuyến"}</p>
            <small>Thực tế: {dateTime(p.observed_at||p.created_at)} · ghi nhận {dateTime(p.created_at)}</small>
          </div>
        ))}
        {history && !history.routes.length && !history.progress.length && (
          <p>
            Chuyến có trước nâng cấp. Thay đổi mới sẽ được lưu lịch sử từ lần
            cập nhật tiếp theo.
          </p>
        )}
      </details>
      <p className="ff-footnote">
        Giờ Việt Nam. Tiến độ do tài xế/điều phối nhập, chưa phải dữ liệu GPS.
      </p>
    </div>
  );
}
