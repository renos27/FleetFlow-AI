import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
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
  LayoutDashboard,
  MapPin,
  Plus,
  Route,
  Search,
  ShieldCheck,
  Thermometer,
  Truck,
  X,
} from "lucide-react";
import WorkspaceFrame from "./WorkspaceFrame";
import { RouteGraphic } from "./FleetVisuals";
import JourneyJournal from "./JourneyJournal";
import {
  assignDemo,
  available,
  decideRoute,
  evaluateMatch,
  format,
  goodsNames,
  initialDesignState,
  people,
  requestLoad,
  roleNames,
  statusNames,
} from "./design-data";
import type {
  DemoKind,
  DemoRequest,
  DemoRole,
  DemoState,
  DemoTrip,
} from "./design-data";
import type { Trip, Vehicle } from "./types";

const STORAGE = "fleetflow_design_v2";
function readState(): DemoState {
  try {
    const saved = localStorage.getItem(STORAGE);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (
        parsed.schema === 2 &&
        Array.isArray(parsed.state?.trips) &&
        Array.isArray(parsed.state?.requests) &&
        Array.isArray(parsed.state?.routes)
      )
        return parsed.state;
    }
  } catch {
    /* Storage is optional for the prototype. */
  }
  return initialDesignState();
}
const roleFromUrl = (): DemoRole => {
  const value = new URLSearchParams(location.search).get("design");
  return value && Object.hasOwn(roleNames, value)
    ? (value as DemoRole)
    : "dispatcher";
};
function Tag({ children, tone = "" }: { children: ReactNode; tone?: string }) {
  return <span className={`ff-tag ${tone}`}>{children}</span>;
}
function RequestStatus({ request }: { request: DemoRequest }) {
  return (
    <Tag
      tone={
        request.status === "assigned"
          ? "positive"
          : request.status === "pending"
            ? "neutral"
            : "attention"
      }
    >
      {statusNames[request.status]}
    </Tag>
  );
}
function Dialog({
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
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.showModal();
    return () => {
      ref.current?.close();
      document.body.style.overflow = previous;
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
function Subhead({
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
function DemoJournal({
  state,
  onOpen,
}: {
  state: DemoState;
  onOpen: (trip: DemoTrip) => void;
}) {
  const vehicles: Vehicle[] = state.trips.map((t) => ({
    id: t.id,
    plate: t.plate,
    name: t.kind === "cargo" ? "Xe tải" : "Xe khách",
    kind: t.kind,
    seats: t.seats,
    kg: t.kg,
    m3: t.m3,
    status: "active",
  }));
  const trips: Trip[] = state.trips.map((t, i) => ({
    id: t.id,
    code: t.id,
    status: t.current ? "in_progress" : "planned",
    version: t.version,
    current_seq: t.current,
    vehicle: vehicles[i],
    driver: t.driver,
    updated_at: "2026-10-20T10:00:00+07:00",
    stops: t.stops.map((name, index) => ({
      id: `${t.id}-${index}`,
      location_id: name,
      name,
      seq: index,
      arrival: `2026-10-20T${t.times[index]}:00+07:00`,
    })),
    segments: available(t, state.requests).map((s, i) => ({
      ...s,
      from: t.stops[i],
      to: t.stops[i + 1],
      seq: i,
    })),
  }));
  return (
    <JourneyJournal
      trips={trips}
      vehicles={vehicles}
      onOpenTrip={(trip) => onOpen(state.trips.find((t) => t.id === trip.id)!)}
    />
  );
}

export default function DesignStudio() {
  const [role, setRole] = useState<DemoRole>(roleFromUrl);
  const [page, setPage] = useState("overview");
  const [state, setState] = useState<DemoState>(readState);
  const [selected, setSelected] = useState("YC-001");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [newRequest, setNewRequest] = useState(false);
  const [detail, setDetail] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [manual, setManual] = useState("");
  const detailPanel = useRef<HTMLDivElement>(null);
  const queuePanel = useRef<HTMLElement>(null);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE, JSON.stringify({ schema: 2, state }));
    } catch {
      /* An in-memory preview still works. */
    }
  }, [state]);
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(""), 6000);
      return () => clearTimeout(timer);
    }
  }, [toast]);
  useEffect(() => {
    setQuery("");
    setFilter("all");
    setError("");
    setManual("");
  }, [page, role, selected]);
  function changeRole(next: DemoRole) {
    setRole(next);
    setPage("overview");
    const url = new URL(location.href);
    url.searchParams.set("design", next);
    history.replaceState(null, "", url);
  }
  function selectRequest(id: string) {
    setSelected(id);
    if (window.matchMedia("(max-width: 699px)").matches)
      requestAnimationFrame(() => {
        detailPanel.current?.scrollIntoView({
          block: "start",
          behavior: "auto",
        });
        detailPanel.current?.focus({ preventScroll: true });
      });
  }
  function mutate(next: () => DemoState, message: string) {
    try {
      setState(next());
      setToast(message);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  const pending = state.requests.filter((r) => r.status === "pending");
  const assigned = state.requests.filter(
    (r) => r.tripId && r.status !== "rejected",
  );
  const pendingRoutes = state.routes.filter((r) => r.status === "pending");
  const ownRequests = state.requests.filter(
    (r) => r.customer === people.customer,
  );
  const current = state.requests.find((r) => r.id === selected);
  const myTrip = state.trips.find((t) => t.driver === people.driver)!;
  const openTrip = state.trips.find((t) => t.id === detail);
  const privileged = role === "dispatcher" || role === "manager";
  const nav =
    role === "customer"
      ? [
          {
            id: "overview",
            label: "Yêu cầu của tôi",
            icon: <ClipboardList size={19} />,
            count: ownRequests.filter((r) => r.status === "pickup_pending")
              .length,
          },
        ]
      : role === "driver"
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
              count: pendingRoutes.length,
            },
          ]
        : [
            {
              id: "overview",
              label: role === "manager" ? "Kết quả & hiệu suất" : "Tổng quan",
              icon: <LayoutDashboard size={19} />,
            },
            {
              id: "requests",
              label:
                role === "manager" ? "Kết quả ghép chuyến" : "Bàn điều phối",
              icon: <ClipboardList size={19} />,
              count: role === "dispatcher" ? pending.length : undefined,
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
              count: pendingRoutes.length,
            },
            { id: "vehicles", label: "Phương tiện", icon: <Truck size={19} /> },
          ];
  const heading =
    role === "customer"
      ? "Yêu cầu vận chuyển của tôi"
      : role === "driver" && page === "overview"
        ? "Hành trình của tôi"
        : page === "overview"
          ? role === "manager"
            ? "Kết quả & hiệu suất"
            : "Tổng quan vận hành"
          : nav.find((n) => n.id === page)?.label || "Tổng quan";
  const captions: Record<string, string> = {
    overview:
      role === "manager"
        ? "Theo dõi kết quả phân công và mức sử dụng trên từng chặng."
        : "Lịch xe, chỗ trống và những yêu cầu cần bạn xử lý.",
    requests:
      role === "manager"
        ? "Xem kết quả và căn cứ ghép. Điều phối viên thực hiện chấp thuận."
        : "Kiểm tra điều kiện, xem đề xuất và chấp thuận phương án phù hợp.",
    journal: "Xe nào đi lúc nào, qua đâu — xem theo lịch và từng hành trình.",
    routes:
      role === "driver"
        ? "Báo lý do, đề xuất đường đi mới và theo dõi phản hồi."
        : "Điều phối hoặc giám đốc duyệt. Một người chấp thuận là đủ.",
    vehicles: "Sức chứa và điều kiện chuyên chở để đối chiếu với yêu cầu.",
  };
  const requestRows = (
    role === "customer" ? ownRequests : state.requests
  ).filter(
    (r) =>
      (filter === "all" || r.status === filter) &&
      `${r.id} ${r.customer} ${r.pickup} ${r.dropoff}`
        .toLocaleLowerCase("vi")
        .includes(query.toLocaleLowerCase("vi")),
  );
  function openRequest(r: DemoRequest) {
    setSelected(r.id);
    setPage("requests");
  }
  const requestTable = (
    rows: DemoRequest[],
    onSelect?: (r: DemoRequest) => void,
  ) => (
    <div className="ff-request-table">
      <div className="ff-table-scroll">
        <table className="ff-table">
          <thead>
            <tr>
              <th>Yêu cầu / khách hàng</th>
              <th>Hành trình</th>
              <th className="ff-number">Nhu cầu</th>
              <th>Trạng thái</th>
              <th>
                <span className="sr-only">Thao tác</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>{r.id}</strong>
                  <span className="ff-cell-note">{r.customer}</span>
                </td>
                <td>
                  {r.pickup} <ArrowRight size={13} /> {r.dropoff}
                  <span className="ff-cell-note">
                    20/10 · Đón {r.earliest}–{r.latest}
                  </span>
                </td>
                <td className="ff-number">
                  {requestLoad(r)}
                  <span className="ff-cell-note">
                    {r.kind === "cargo"
                      ? r.goods.map((g) => goodsNames[g]).join(" · ") ||
                        "Hàng thông thường"
                      : "Xe khách"}
                  </span>
                </td>
                <td>
                  <RequestStatus request={r} />
                </td>
                <td>
                  {onSelect && (
                    <button
                      className="ff-icon"
                      aria-label={`Xem yêu cầu ${r.id}`}
                      onClick={() => onSelect(r)}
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
              <strong>{r.id}</strong>
              <RequestStatus request={r} />
            </div>
            <h3>
              {r.pickup} → {r.dropoff}
            </h3>
            <p>
              {r.customer} · {requestLoad(r)}
            </p>
            <p>
              20/10 · Đón {r.earliest}–{r.latest}
            </p>
            {r.tripId && <p>Chuyến {r.tripId}</p>}
            {onSelect && (
              <button className="ff-text-button" onClick={() => onSelect(r)}>
                Xem yêu cầu
                <ChevronRight size={15} />
              </button>
            )}
          </article>
        ))}
      </div>
      {!rows.length && (
        <div className="ff-empty">
          <Search size={24} />
          <h3>Không có yêu cầu phù hợp</h3>
          <p>Thử đổi từ khóa hoặc trạng thái.</p>
          <button
            className="ff-button"
            onClick={() => {
              setQuery("");
              setFilter("all");
            }}
          >
            Xóa bộ lọc
          </button>
        </div>
      )}
    </div>
  );

  return (
    <WorkspaceFrame
      preview
      items={nav}
      active={page}
      navigate={setPage}
      name={people[role]}
      role={roleNames[role]}
      header={
        <label className="ff-role-picker">
          <span>Xem giao diện</span>
          <select
            aria-label="Xem giao diện theo vai trò"
            value={role}
            onChange={(e) => changeRole(e.target.value as DemoRole)}
          >
            {(Object.keys(roleNames) as DemoRole[]).map((r) => (
              <option value={r} key={r}>
                {roleNames[r]}
              </option>
            ))}
          </select>
        </label>
      }
    >
      <main className="ff-main">
        <div className="ff-preview-notice">
          <span>
            <span className="ff-status-dot" />
            Thiết kế tương tác · Dữ liệu mẫu ngày 20/10/2026
          </span>
          <details>
            <summary>Về bản thiết kế</summary>
            <p>
              Thao tác lưu trong trình duyệt này, không ghi vào hệ thống. Đề
              xuất minh họa bằng quy tắc, chưa kết nối Ollama. Sơ đồ tuyến không
              phải GPS.
            </p>
            <button
              className="ff-text-button"
              onClick={() => {
                setState(initialDesignState());
                setSelected("YC-001");
                setToast("Đã đặt lại dữ liệu thiết kế.");
              }}
            >
              Đặt lại dữ liệu mẫu
            </button>
          </details>
        </div>
        <div className="ff-page-head">
          <div>
            <h1>{heading}</h1>
            <p>
              {role === "customer"
                ? "Gửi nhu cầu chở người hoặc hàng. Theo dõi phương án và xác nhận điểm đón tại đây."
                : captions[page]}
            </p>
          </div>
          {role === "customer" && (
            <button
              className="ff-button ff-primary"
              onClick={() => setNewRequest(true)}
            >
              <Plus size={17} />
              Tạo yêu cầu
            </button>
          )}
          {role === "dispatcher" && page === "overview" && (
            <button
              className="ff-button ff-primary"
              onClick={() => setPage("requests")}
            >
              Mở bàn điều phối
              <ArrowRight size={16} />
            </button>
          )}
        </div>
        {error && (
          <div className="ff-alert" role="alert">
            {error}
            <button
              className="ff-icon"
              aria-label="Đóng thông báo lỗi"
              onClick={() => setError("")}
            >
              <X size={16} />
            </button>
          </div>
        )}

        {privileged && page === "overview" && (
          <>
            <div className="ff-metrics">
              {[
                {
                  label: "Phương tiện trên lịch",
                  value: state.trips.length,
                  note: `${state.trips.filter((t) => t.kind === "passenger").length} xe khách · ${state.trips.filter((t) => t.kind === "cargo").length} xe tải`,
                },
                {
                  label: "Yêu cầu chờ điều phối",
                  value: pending.length,
                  note: "Chưa giữ chỗ trên chuyến",
                },
                {
                  label: "Đã phân công",
                  value: assigned.length,
                  note: `Trên ${state.requests.length} yêu cầu mẫu`,
                },
                {
                  label: "Đề nghị đổi tuyến",
                  value: pendingRoutes.length,
                  note: "Đang chờ một người duyệt",
                },
              ].map((m) => (
                <div key={m.label}>
                  <span>{m.label}</span>
                  <strong>{m.value}</strong>
                  <small>{m.note}</small>
                </div>
              ))}
            </div>
            <div className="ff-overview-grid">
              <section className="ff-section ff-route-summary">
                <Subhead
                  title="Hành lang vận chuyển"
                  description="TP. Hồ Chí Minh → Nha Trang"
                  action={<Tag>{state.trips.length} chuyến mẫu</Tag>}
                />
                <RouteGraphic stops={state.trips[0].stops} />
                <div className="ff-route-legend">
                  <span>
                    <i />
                    Các điểm theo thứ tự di chuyển
                  </span>
                  <button
                    className="ff-text-button"
                    onClick={() => setPage("journal")}
                  >
                    Mở sổ hành trình
                    <ArrowUpRight size={15} />
                  </button>
                </div>
              </section>
              <section className="ff-next-action">
                <p className="ff-kicker">Cần xem xét</p>
                <strong>
                  {role === "manager" ? pendingRoutes.length : pending.length}
                </strong>
                <h2>
                  {role === "manager"
                    ? "Đề nghị đổi tuyến chờ duyệt"
                    : "Yêu cầu đang chờ chuyến"}
                </h2>
                <p>
                  {role === "manager"
                    ? "Đọc lý do và ảnh hưởng đến các đơn đang trên xe trước khi quyết định."
                    : "Mỗi phương án cần đủ sức chứa trên toàn bộ các chặng đón → trả."}
                </p>
                <button
                  className="ff-button"
                  onClick={() =>
                    setPage(role === "manager" ? "routes" : "requests")
                  }
                >
                  {role === "manager" ? "Xem đề nghị" : "Xem hàng chờ"}
                  <ArrowRight size={16} />
                </button>
              </section>
            </div>
            {role === "manager" && (
              <section className="ff-section">
                <Subhead
                  title="Mức sử dụng theo chặng"
                  description="Giá trị lớn nhất trên tuyến. Xe tải theo dõi khối lượng và thể tích riêng."
                />
                <div className="ff-utilization">
                  {state.trips.map((t) => {
                    const free = available(t, state.requests);
                    const seat =
                      100 -
                      (Math.min(...free.map((s) => s.seats)) / t.seats) * 100;
                    const kg =
                      100 - (Math.min(...free.map((s) => s.kg)) / t.kg) * 100;
                    const m3 =
                      100 - (Math.min(...free.map((s) => s.m3)) / t.m3) * 100;
                    return (
                      <div key={t.id}>
                        <strong>
                          {t.id}
                          <small>{t.plate}</small>
                        </strong>
                        <div className="ff-meter-group">
                          {(t.kind === "passenger"
                            ? [["Ghế", seat]]
                            : [
                                ["Khối lượng", kg],
                                ["Thể tích", m3],
                              ]
                          ).map(([label, v]) => (
                            <div className="ff-meter" key={label}>
                              <span>{label}</span>
                              <meter
                                min={0}
                                max={100}
                                value={Number(v)}
                                aria-label={`${t.id} ${label}`}
                              />
                              <b>{Math.round(Number(v))}%</b>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="ff-footnote">
                  Tính từ sức chứa tổng trừ phần còn lại trên chặng tải cao
                  nhất; có cả phần tải mẫu đã đặt trước khi mở bản thiết kế.
                </p>
              </section>
            )}
            <section className="ff-section">
              <Subhead
                title={
                  role === "manager"
                    ? "Kết quả ghép gần nhất"
                    : "Yêu cầu cần điều phối"
                }
                description="Chở người xét ghế; chở hàng xét kg, m³ và điều kiện chuyên chở."
                action={
                  <button
                    className="ff-text-button"
                    onClick={() => setPage("requests")}
                  >
                    Xem tất cả
                    <ArrowRight size={15} />
                  </button>
                }
              />
              {requestTable(
                role === "manager"
                  ? state.requests.filter((r) => r.tripId)
                  : pending.slice(0, 4),
                openRequest,
              )}
            </section>
          </>
        )}

        {privileged && page === "requests" && (
          <>
            <div className="ff-workbench">
              <section ref={queuePanel} className="ff-request-queue">
                <div className="ff-queue-head">
                  <h2>
                    {role === "manager"
                      ? "Tất cả yêu cầu"
                      : "Danh sách yêu cầu"}
                    <Tag>{requestRows.length}</Tag>
                  </h2>
                  <label className="ff-search">
                    <Search size={17} />
                    <input
                      aria-label="Tìm yêu cầu"
                      placeholder="Mã yêu cầu, tên khách…"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </label>
                  <select
                    aria-label="Lọc trạng thái yêu cầu"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="all">Tất cả trạng thái</option>
                    {Object.entries(statusNames).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="ff-queue-items">
                  {requestRows.map((r) => (
                    <button
                      className={`ff-queue-item${r.id === selected ? " is-selected" : ""}`}
                      key={r.id}
                      onClick={() => selectRequest(r.id)}
                      aria-pressed={r.id === selected}
                    >
                      <span>
                        <strong>{r.id}</strong>
                        {r.kind === "passenger" ? (
                          <Bus size={17} />
                        ) : (
                          <Truck size={17} />
                        )}
                      </span>
                      <b>
                        {r.pickup} → {r.dropoff}
                      </b>
                      <span>
                        {r.customer} · {requestLoad(r)}
                      </span>
                      <RequestStatus request={r} />
                    </button>
                  ))}
                  {!requestRows.length && (
                    <p className="ff-empty">Không có yêu cầu phù hợp.</p>
                  )}
                </div>
              </section>
              <div
                className="ff-workbench-detail"
                ref={detailPanel}
                tabIndex={-1}
              >
                <button
                  className="ff-text-button ff-back-to-queue"
                  onClick={() =>
                    queuePanel.current?.scrollIntoView({
                      block: "start",
                      behavior: "auto",
                    })
                  }
                >
                  ← Về danh sách yêu cầu
                </button>
                {current && (
                  <>
                    <section className="ff-section">
                      <Subhead
                        title={`${current.id} · ${current.customer}`}
                        action={<RequestStatus request={current} />}
                      />
                      <div className="ff-request-route">
                        <MapPin size={20} />
                        <div>
                          <strong>
                            {current.pickup} → {current.dropoff}
                          </strong>
                          <span>
                            20/10/2026 · Đón {current.earliest}–{current.latest}
                          </span>
                        </div>
                        <b>{requestLoad(current)}</b>
                      </div>
                      {current.kind === "cargo" && (
                        <div className="ff-goods-list">
                          {current.goods.map((g) => (
                            <Tag key={g}>{goodsNames[g]}</Tag>
                          ))}
                          {current.minTemp !== undefined && (
                            <Tag>
                              <Thermometer size={13} />
                              {current.minTemp} đến {current.maxTemp}°C
                            </Tag>
                          )}
                        </div>
                      )}
                      <p className="ff-description">{current.note}</p>
                      {current.tripId && (
                        <div className="ff-decision">
                          <CheckCircle2 size={18} />
                          <p>
                            Đã phân công cho <strong>{current.tripId}</strong>
                            <span>{current.approvedBy} · Điều phối viên</span>
                          </p>
                          <button
                            className="ff-text-button"
                            onClick={() => setDetail(current.tripId!)}
                          >
                            Xem chuyến
                            <ChevronRight size={15} />
                          </button>
                        </div>
                      )}
                      {(current.status === "pickup_pending" ||
                        current.status === "needs_contact") && (
                        <p className="ff-warning">
                          {current.status === "pickup_pending"
                            ? "Khách hàng đang xem xét điểm đón mới. Chưa thay đổi điểm đã cam kết."
                            : "Khách chưa đồng ý điểm mới. Điều phối cần liên hệ lại; giữ nguyên thông tin đã cam kết."}
                        </p>
                      )}
                    </section>
                    {current.status === "pending" && (
                      <section className="ff-section">
                        <Subhead
                          title="Đề xuất ghép chuyến"
                          description="Minh họa AI · Kiểm tra bằng quy tắc trên dữ liệu mẫu"
                          action={<Tag>Chưa phân công</Tag>}
                        />
                        <p className="ff-footnote">
                          Đối chiếu loại xe, thứ tự điểm dừng, giờ đón, sức chứa
                          từng chặng và điều kiện hàng. Không tự chấp thuận.
                        </p>
                        <div className="ff-candidates">
                          {state.trips
                            .map((t) =>
                              evaluateMatch(t, current, state.requests),
                            )
                            .filter((e) => e.feasible)
                            .sort((a, b) =>
                              a.pickupAt.localeCompare(b.pickupAt),
                            )
                            .map((e) => (
                              <article className="ff-candidate" key={e.trip.id}>
                                <div className="ff-candidate-head">
                                  <div>
                                    <h3>
                                      {e.trip.id}
                                      <span>{e.trip.plate}</span>
                                    </h3>
                                    <p>
                                      {e.trip.driver} · Đón {e.pickupAt}
                                    </p>
                                  </div>
                                  <Tag tone="positive">
                                    <Check size={13} />
                                    Đủ điều kiện
                                  </Tag>
                                </div>
                                <div className="ff-capacity-proof">
                                  <div>
                                    <span>Ít nhất trên chặng</span>
                                    <strong>
                                      {e.trip.kind === "passenger"
                                        ? `${e.min.seats} ghế`
                                        : `${format(e.min.kg)} kg · ${format(e.min.m3)} m³`}
                                    </strong>
                                  </div>
                                  <ArrowRight size={18} />
                                  <div>
                                    <span>Còn lại sau khi nhận</span>
                                    <strong>
                                      {e.trip.kind === "passenger"
                                        ? `${e.min.seats - current.seats} ghế`
                                        : `${format(e.min.kg - current.kg)} kg · ${format(e.min.m3 - current.m3)} m³`}
                                    </strong>
                                  </div>
                                </div>
                                <div className="ff-candidate-actions">
                                  <button
                                    className="ff-text-button"
                                    onClick={() => setDetail(e.trip.id)}
                                  >
                                    Xem từng chặng
                                    <ArrowUpRight size={14} />
                                  </button>
                                  {role === "dispatcher" && (
                                    <button
                                      className="ff-button ff-primary"
                                      onClick={() =>
                                        mutate(
                                          () =>
                                            assignDemo(
                                              state,
                                              current.id,
                                              e.trip.id,
                                              role,
                                            ),
                                          `Đã chấp thuận ${current.id} vào ${e.trip.id} trong bản thiết kế.`,
                                        )
                                      }
                                    >
                                      <Check size={16} />
                                      Chấp thuận ghép
                                    </button>
                                  )}
                                </div>
                              </article>
                            ))}
                        </div>
                        {!state.trips.some(
                          (t) =>
                            evaluateMatch(t, current, state.requests).feasible,
                        ) && (
                          <div className="ff-empty">
                            <Route size={24} />
                            <h3>Chưa có xe đủ điều kiện</h3>
                            <p>
                              Xem lý do bên dưới hoặc điều chỉnh yêu cầu sau khi
                              trao đổi với khách.
                            </p>
                          </div>
                        )}
                        <details className="ff-reasons">
                          <summary>
                            Vì sao các chuyến khác chưa phù hợp?
                          </summary>
                          {state.trips
                            .map((t) =>
                              evaluateMatch(t, current, state.requests),
                            )
                            .filter((e) => !e.feasible)
                            .map((e) => (
                              <div key={e.trip.id}>
                                <strong>{e.trip.id}</strong>
                                <ul>
                                  {e.reasons.map((reason) => (
                                    <li key={reason}>{reason}</li>
                                  ))}
                                </ul>
                              </div>
                            ))}
                        </details>
                        {role === "dispatcher" && (
                          <div className="ff-manual">
                            <h3>Điều chỉnh thủ công</h3>
                            <p>
                              Chọn chuyến khác; hệ thống vẫn kiểm tra đầy đủ
                              điều kiện trước khi chấp thuận.
                            </p>
                            <div>
                              <select
                                aria-label="Chọn chuyến thủ công"
                                value={manual}
                                onChange={(e) => setManual(e.target.value)}
                              >
                                <option value="">Chọn chuyến</option>
                                {state.trips.map((t) => (
                                  <option value={t.id} key={t.id}>
                                    {t.id} · {t.plate}
                                  </option>
                                ))}
                              </select>
                              <button
                                className="ff-button"
                                disabled={!manual}
                                onClick={() =>
                                  mutate(
                                    () =>
                                      assignDemo(
                                        state,
                                        current.id,
                                        manual,
                                        role,
                                      ),
                                    "Đã xác nhận phương án thủ công trong bản thiết kế.",
                                  )
                                }
                              >
                                Kiểm tra & chấp thuận
                              </button>
                            </div>
                            <button
                              className="ff-text-button ff-danger"
                              onClick={() => {
                                setState({
                                  ...state,
                                  requests: state.requests.map((r) =>
                                    r.id === current.id
                                      ? { ...r, status: "rejected" }
                                      : r,
                                  ),
                                });
                                setToast(
                                  "Đã từ chối yêu cầu trong bản thiết kế.",
                                );
                              }}
                            >
                              Từ chối yêu cầu
                            </button>
                          </div>
                        )}
                        {role === "manager" && (
                          <p className="ff-permission-note">
                            <ShieldCheck size={16} />
                            Giám đốc xem xét kết quả và hiệu suất. Điều phối
                            viên chấp thuận ghép chuyến.
                          </p>
                        )}
                      </section>
                    )}
                  </>
                )}
              </div>
            </div>
          </>
        )}

        {privileged && page === "journal" && (
          <DemoJournal state={state} onOpen={(trip) => setDetail(trip.id)} />
        )}
        {privileged && page === "vehicles" && (
          <section className="ff-section">
            <Subhead
              title="Sức chứa & điều kiện chuyên chở"
              description="Thông số minh họa dùng khi đối chiếu nhu cầu hàng và hành khách."
            />
            <div className="ff-table-scroll">
              <table className="ff-table">
                <thead>
                  <tr>
                    <th>Phương tiện</th>
                    <th>Tài xế</th>
                    <th>Sức chứa tổng</th>
                    <th>Điều kiện chuyên chở</th>
                    <th>
                      <span className="sr-only">Chi tiết</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {state.trips.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <strong>{t.plate}</strong>
                        <span className="ff-cell-note">
                          {t.kind === "cargo" ? "Xe tải" : "Xe khách"} · {t.id}
                        </span>
                      </td>
                      <td>{t.driver}</td>
                      <td>
                        {t.kind === "passenger"
                          ? `${t.seats} ghế`
                          : `${format(t.kg)} kg · ${t.m3} m³`}
                      </td>
                      <td>
                        {t.features.length
                          ? t.features.map((f) => goodsNames[f]).join(" · ")
                          : "Thông thường"}
                        {t.minTemp !== undefined && (
                          <span className="ff-cell-note">
                            Khoang lạnh: {t.minTemp} đến {t.maxTemp}°C
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          className="ff-icon"
                          aria-label={`Xem xe ${t.plate}`}
                          onClick={() => setDetail(t.id)}
                        >
                          <ChevronRight size={18} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {role === "customer" && (
          <>
            {ownRequests
              .filter((r) => r.status === "pickup_pending")
              .map((r) => (
                <section className="ff-consent" key={r.id}>
                  <div>
                    <Tag tone="attention">Cần bạn xác nhận</Tag>
                    <h2>Điểm đón mới cho {r.id}</h2>
                    <p>
                      Tuyến của {r.tripId} đã được duyệt thay đổi. Vui lòng xem
                      điểm đón mới trước khi xác nhận.
                    </p>
                  </div>
                  <div className="ff-change-comparison">
                    <div>
                      <span>Đã cam kết</span>
                      <strong>{r.pickup}</strong>
                      <small>
                        20/10 · {r.earliest}–{r.latest}
                      </small>
                    </div>
                    <ArrowRight size={20} />
                    <div>
                      <span>Phương án mới</span>
                      <strong>{r.newPickup}</strong>
                      <small>20/10 · {r.newTime}</small>
                    </div>
                  </div>
                  <div className="ff-actions">
                    <button
                      className="ff-button ff-primary"
                      onClick={() => {
                        setState({
                          ...state,
                          requests: state.requests.map((item) =>
                            item.id === r.id
                              ? {
                                  ...item,
                                  pickup: item.newPickup!,
                                  earliest: item.newTime!,
                                  latest: item.newTime!,
                                  newPickup: undefined,
                                  newTime: undefined,
                                  status: "assigned",
                                }
                              : item,
                          ),
                        });
                        setToast(
                          "Đã xác nhận điểm đón mới trong bản thiết kế.",
                        );
                      }}
                    >
                      <Check size={16} />
                      Đồng ý điểm mới
                    </button>
                    <button
                      className="ff-button"
                      onClick={() => {
                        setState({
                          ...state,
                          requests: state.requests.map((item) =>
                            item.id === r.id
                              ? { ...item, status: "needs_contact" }
                              : item,
                          ),
                        });
                        setToast("Đã gửi phản hồi để điều phối liên hệ lại.");
                      }}
                    >
                      Cần điều phối liên hệ lại
                    </button>
                  </div>
                  <p className="ff-footnote">
                    Điểm đón cũ được giữ trong thông tin yêu cầu đến khi bạn
                    đồng ý.
                  </p>
                </section>
              ))}
            <section className="ff-section">
              <Subhead
                title="Yêu cầu của tôi"
                description={`${ownRequests.length} yêu cầu · Chỉ hiển thị nhu cầu của Minh Anh`}
              />
              {requestTable(ownRequests)}
              <div className="ff-customer-details">
                {ownRequests.map((r) => (
                  <details key={r.id}>
                    <summary>
                      {r.id} ·{" "}
                      {r.tripId ? `Chuyến ${r.tripId}` : "Đang chờ điều phối"}
                      <ChevronRight size={16} />
                    </summary>
                    <p>{r.note}</p>
                    <p>
                      {r.tripId
                        ? `Phương án đã được điều phối ${r.approvedBy} chấp thuận.`
                        : "Đề xuất sẽ được điều phối kiểm tra và chấp thuận trước khi phân công."}
                    </p>
                    {r.status === "needs_contact" && (
                      <p className="ff-warning">
                        Đang chờ điều phối liên hệ về điểm đón thay thế.
                      </p>
                    )}
                  </details>
                ))}
              </div>
            </section>
            <div className="ff-process-strip">
              <span>
                <b>01</b>Gửi nhu cầu
              </span>
              <ArrowRight size={15} />
              <span>
                <b>02</b>Đề xuất chuyến phù hợp
              </span>
              <ArrowRight size={15} />
              <span>
                <b>03</b>Điều phối xác nhận
              </span>
            </div>
          </>
        )}

        {role === "driver" && page === "overview" && (
          <>
            <section className="ff-section">
              <Subhead
                title={`${myTrip.id} · ${myTrip.plate}`}
                description="20/10/2026 · 08:00–14:30 · Lịch mẫu"
                action={<Tag tone="positive">Đang vận chuyển</Tag>}
              />
              <RouteGraphic stops={myTrip.stops} current={myTrip.current} />
              <div className="ff-driver-summary">
                <div>
                  <span>Điểm đang đến / tại</span>
                  <strong>{myTrip.stops[myTrip.current]}</strong>
                </div>
                <div>
                  <span>Phiên bản tuyến</span>
                  <strong>v{myTrip.version}</strong>
                </div>
                <button className="ff-button" onClick={() => setPage("routes")}>
                  <CornerUpRight size={16} />
                  Đề nghị đổi tuyến
                </button>
              </div>
              <ol className="ff-stop-list">
                {myTrip.stops.map((stop, i) => (
                  <li
                    key={stop}
                    className={i <= myTrip.current ? "is-passed" : ""}
                  >
                    <span>{String(i + 1).padStart(2, "0")}</span>
                    <div>
                      <strong>{stop}</strong>
                      <small>
                        {i < myTrip.current
                          ? "Đã qua"
                          : i === myTrip.current
                            ? "Điểm hiện tại"
                            : "Theo lịch dự kiến"}
                      </small>
                    </div>
                    <time>{myTrip.times[i]}</time>
                  </li>
                ))}
              </ol>
              <p className="ff-footnote">
                Vị trí và thời gian đang dùng dữ liệu minh họa, không phải tín
                hiệu GPS trực tiếp.
              </p>
            </section>
            <section className="ff-section">
              <Subhead
                title="Yêu cầu trên chuyến"
                description="Các đơn đã được điều phối phân công cho bạn."
              />
              {requestTable(
                state.requests.filter((r) => r.tripId === myTrip.id),
              )}
            </section>
          </>
        )}

        {page === "routes" && (
          <>
            {role === "driver" && (
              <RouteRequestForm
                trip={myTrip}
                blocked={state.routes.some(
                  (r) => r.tripId === myTrip.id && r.status === "pending",
                )}
                onSubmit={(reason) => {
                  const id = `DT-${String(state.routes.length + 1).padStart(3, "0")}`;
                  const newStops = myTrip.stops.map((s) =>
                    s === "Đồng Nai" ? "Dầu Giây" : s,
                  );
                  setState({
                    ...state,
                    routes: [
                      ...state.routes,
                      {
                        id,
                        tripId: myTrip.id,
                        reason,
                        oldStops: [...myTrip.stops],
                        oldTimes: [...myTrip.times],
                        newStops,
                        newTimes: myTrip.times.map((t, i) =>
                          i === 1
                            ? "10:30"
                            : i === 2
                              ? "12:15"
                              : i === 3
                                ? "14:45"
                                : t,
                        ),
                        status: "pending",
                      },
                    ],
                  });
                  setToast("Đã gửi đề nghị đổi tuyến trong bản thiết kế.");
                }}
              />
            )}
            <section className="ff-section">
              <Subhead
                title={
                  role === "driver" ? "Đề nghị của tôi" : "Đề nghị đổi tuyến"
                }
                description="Một lần duyệt bởi điều phối hoặc giám đốc. Giữ lại tuyến gốc để đối chiếu."
                action={<Tag>{state.routes.length} đề nghị</Tag>}
              />
              {!state.routes.length && (
                <div className="ff-empty">
                  <CornerUpRight size={28} />
                  <h3>Chưa có đề nghị đổi tuyến</h3>
                  <p>
                    {role === "driver"
                      ? "Dùng biểu mẫu phía trên khi cần đi tuyến khác."
                      : "Đề nghị của tài xế sẽ xuất hiện tại đây để xem xét."}
                  </p>
                </div>
              )}
              {state.routes.map((proposal) => (
                <article className="ff-route-proposal" key={proposal.id}>
                  <div className="ff-proposal-title">
                    <div>
                      <h3>
                        {proposal.id} · {proposal.tripId}
                      </h3>
                      <p>
                        {
                          state.trips.find((t) => t.id === proposal.tripId)
                            ?.driver
                        }
                      </p>
                    </div>
                    <Tag
                      tone={
                        proposal.status === "approved"
                          ? "positive"
                          : proposal.status === "pending"
                            ? "attention"
                            : ""
                      }
                    >
                      {proposal.status === "pending"
                        ? "Chờ xét duyệt"
                        : proposal.status === "approved"
                          ? "Đã chấp thuận"
                          : "Đã từ chối"}
                    </Tag>
                  </div>
                  <blockquote>{proposal.reason}</blockquote>
                  <div className="ff-route-comparison">
                    <div>
                      <span className="ff-kicker">Tuyến trước thay đổi</span>
                      <RouteGraphic stops={proposal.oldStops} />
                      <p>Đồng Nai · {proposal.oldTimes[1]}</p>
                    </div>
                    <div>
                      <span className="ff-kicker">Tuyến được đề nghị</span>
                      <RouteGraphic revised stops={proposal.newStops} />
                      <p>
                        Dầu Giây · {proposal.newTimes[1]} · Dự kiến đến{" "}
                        {proposal.newTimes[3]}
                      </p>
                    </div>
                  </div>
                  <div className="ff-impact">
                    <ShieldCheck size={18} />
                    <p>
                      <strong>Ảnh hưởng cần kiểm tra</strong>
                      <span>
                        {
                          state.requests.filter(
                            (r) => r.tripId === proposal.tripId,
                          ).length
                        }{" "}
                        yêu cầu đã phân công trên xe. Khách có điểm đón thay đổi
                        cần xác nhận trước khi cập nhật cam kết. Ghép mới xét
                        trên tuyến đã được duyệt.
                      </span>
                    </p>
                  </div>
                  {proposal.status === "pending" && privileged && (
                    <RouteDecision
                      onDecision={(approve, note) =>
                        mutate(
                          () =>
                            decideRoute(
                              state,
                              proposal.id,
                              role,
                              approve,
                              note,
                            ),
                          approve
                            ? "Đã duyệt tuyến. Khách bị ảnh hưởng đang chờ xác nhận điểm đón mới."
                            : "Đã từ chối đề nghị đổi tuyến.",
                        )
                      }
                    />
                  )}
                  {proposal.status !== "pending" && (
                    <div className="ff-decision">
                      <CheckCircle2 size={18} />
                      <p>
                        {proposal.status === "approved"
                          ? "Đã chấp thuận"
                          : "Đã từ chối"}{" "}
                        bởi <strong>{proposal.decidedBy}</strong>
                        <span>
                          {proposal.decisionNote || "Không có ghi chú thêm."}
                        </span>
                      </p>
                    </div>
                  )}
                </article>
              ))}
            </section>
          </>
        )}
        <footer className="ff-footer">
          <span>FleetFlow · Điều phối trên từng chặng</span>
          <span>Bản thiết kế / 4 vai trò</span>
        </footer>
      </main>
      {newRequest && (
        <Dialog
          title="Tạo yêu cầu vận chuyển"
          close={() => setNewRequest(false)}
        >
          <RequestForm
            onSubmit={(data) => {
              const id = `YC-${String(Math.max(...state.requests.map((r) => Number(r.id.split("-")[1]) || 0)) + 1).padStart(3, "0")}`;
              setState({
                ...state,
                requests: [
                  ...state.requests,
                  { ...data, id, customer: people.customer, status: "pending" },
                ],
              });
              setNewRequest(false);
              setToast(
                `Đã gửi ${id} trong bản thiết kế. Điều phối sẽ xem đề xuất và xác nhận.`,
              );
            }}
          />
        </Dialog>
      )}
      {openTrip && (
        <Dialog
          title={`${openTrip.id} · ${openTrip.plate}`}
          close={() => setDetail(null)}
        >
          <div className="ff-dialog-content">
            <p>
              {openTrip.driver} · Tuyến v{openTrip.version} · 20/10/2026
            </p>
            <RouteGraphic stops={openTrip.stops} current={openTrip.current} />
            <h3>Sức chứa còn lại từng chặng</h3>
            <div className="ff-segment-list">
              {available(openTrip, state.requests).map((s, i) => (
                <div key={i}>
                  <span>
                    {openTrip.stops[i]} → {openTrip.stops[i + 1]}
                    <small>
                      {openTrip.times[i]}–{openTrip.times[i + 1]}
                    </small>
                  </span>
                  <strong>
                    {openTrip.kind === "passenger"
                      ? `${s.seats} ghế`
                      : `${format(s.kg)} kg · ${format(s.m3)} m³`}
                  </strong>
                </div>
              ))}
            </div>
            {openTrip.kind === "cargo" && (
              <p className="ff-footnote">
                {openTrip.features.map((g) => goodsNames[g]).join(" · ") ||
                  "Xe thường"}
                {openTrip.minTemp !== undefined
                  ? ` · ${openTrip.minTemp} đến ${openTrip.maxTemp}°C`
                  : ""}
              </p>
            )}
            <p className="ff-footnote">
              Sức chứa còn lại đã trừ các yêu cầu được chấp thuận trong bản
              thiết kế.
            </p>
          </div>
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

type NewRequest = Omit<DemoRequest, "id" | "customer" | "status">;
function RequestForm({
  onSubmit,
}: {
  onSubmit: (request: NewRequest) => void;
}) {
  const [kind, setKind] = useState<DemoKind>("passenger");
  const [goods, setGoods] = useState<string[]>([]);
  const [temperature, setTemperature] = useState(false);
  const [error, setError] = useState("");
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const pickup = String(f.get("pickup")),
      dropoff = String(f.get("dropoff"));
    const route = [
      "TP. Hồ Chí Minh",
      "Đồng Nai",
      "Dầu Giây",
      "Bình Thuận",
      "Nha Trang",
    ];
    if (route.indexOf(pickup) >= route.indexOf(dropoff)) {
      setError("Điểm trả cần nằm sau điểm đón trên hành trình.");
      return;
    }
    if (String(f.get("earliest")) > String(f.get("latest"))) {
      setError("Giờ kết thúc đón cần sau hoặc bằng giờ bắt đầu.");
      return;
    }
    const minTemp = temperature ? Number(f.get("minTemp")) : undefined,
      maxTemp = temperature ? Number(f.get("maxTemp")) : undefined;
    if (minTemp !== undefined && maxTemp !== undefined && minTemp > maxTemp) {
      setError("Nhiệt độ thấp nhất cần nhỏ hơn hoặc bằng cao nhất.");
      return;
    }
    onSubmit({
      kind,
      pickup,
      dropoff,
      earliest: String(f.get("earliest")),
      latest: String(f.get("latest")),
      seats: kind === "passenger" ? Number(f.get("seats")) : 0,
      kg: kind === "cargo" ? Number(f.get("kg")) : 0,
      m3: kind === "cargo" ? Number(f.get("m3")) : 0,
      goods: kind === "cargo" ? goods : [],
      minTemp: kind === "cargo" ? minTemp : undefined,
      maxTemp: kind === "cargo" ? maxTemp : undefined,
      note: String(f.get("note")),
    });
  }
  return (
    <form className="ff-form" onSubmit={submit}>
      <fieldset>
        <legend>Loại vận chuyển</legend>
        <div className="ff-kind-choice">
          {(["passenger", "cargo"] as DemoKind[]).map((k) => (
            <button
              type="button"
              key={k}
              aria-pressed={kind === k}
              className={kind === k ? "is-selected" : ""}
              onClick={() => {
                setKind(k);
                setError("");
              }}
            >
              {k === "passenger" ? <Bus size={20} /> : <Truck size={20} />}
              <span>
                {k === "passenger" ? "Chở người" : "Chở hàng"}
                <small>
                  {k === "passenger"
                    ? "Số ghế & giờ đón"
                    : "Tải trọng & điều kiện hàng"}
                </small>
              </span>
              <span className="ff-radio-dot" />
            </button>
          ))}
        </div>
      </fieldset>
      <div className="ff-form-grid">
        <label>
          Điểm đón
          <select name="pickup" defaultValue="Đồng Nai">
            {["TP. Hồ Chí Minh", "Đồng Nai", "Dầu Giây", "Bình Thuận"].map(
              (p) => (
                <option key={p}>{p}</option>
              ),
            )}
          </select>
        </label>
        <label>
          Điểm trả
          <select name="dropoff" defaultValue="Nha Trang">
            {["Đồng Nai", "Bình Thuận", "Nha Trang"].map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
        <label>
          Đón từ
          <input type="time" name="earliest" defaultValue="10:00" required />
        </label>
        <label>
          Đón trước
          <input type="time" name="latest" defaultValue="10:45" required />
        </label>
      </div>
      <p className="ff-footnote">
        Ngày vận chuyển mẫu: 20/10/2026. Khung giờ sẽ được đối chiếu với giờ xe
        qua điểm đón.
      </p>
      {kind === "passenger" ? (
        <label>
          Số hành khách
          <input
            name="seats"
            type="number"
            min="1"
            max="60"
            defaultValue="2"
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
                step="0.1"
                defaultValue="100"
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
                defaultValue="1"
                required
              />
            </label>
          </div>
          <fieldset>
            <legend>Thuộc tính hàng</legend>
            <div className="ff-checkboxes">
              {Object.entries(goodsNames).map(([key, label]) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={goods.includes(key)}
                    onChange={(e) => {
                      setGoods(
                        e.target.checked
                          ? [...goods, key]
                          : goods.filter((g) => g !== key),
                      );
                      if (key === "frozen" && e.target.checked)
                        setTemperature(true);
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="ff-check-label">
            <input
              type="checkbox"
              checked={temperature}
              disabled={goods.includes("frozen")}
              onChange={(e) => setTemperature(e.target.checked)}
            />
            Có yêu cầu nhiệt độ bảo quản
          </label>
          {temperature && (
            <div className="ff-form-grid">
              <label>
                Thấp nhất (°C)
                <input
                  type="number"
                  name="minTemp"
                  min="-40"
                  max="40"
                  defaultValue="-22"
                  required
                />
              </label>
              <label>
                Cao nhất (°C)
                <input
                  type="number"
                  name="maxTemp"
                  min="-40"
                  max="40"
                  defaultValue="-18"
                  required
                />
              </label>
            </div>
          )}
          <p className="ff-footnote">
            Chỉ yêu cầu xe lạnh khi hàng thực sự cần; không mặc định mọi trái
            cây phải chở lạnh.
          </p>
        </>
      )}
      <label>
        Ghi chú vận chuyển
        <textarea
          name="note"
          rows={3}
          maxLength={600}
          placeholder="Ví dụ: hàng đóng thùng, cần chằng buộc riêng…"
        />
      </label>
      {error && (
        <p className="ff-alert" role="alert">
          {error}
        </p>
      )}
      <div className="ff-form-end">
        <span>Điều phối sẽ kiểm tra trước khi phân công.</span>
        <button className="ff-button ff-primary" type="submit">
          Gửi yêu cầu
          <ArrowRight size={16} />
        </button>
      </div>
    </form>
  );
}
function RouteRequestForm({
  trip,
  blocked,
  onSubmit,
}: {
  trip: DemoTrip;
  blocked: boolean;
  onSubmit: (reason: string) => void;
}) {
  const [submitted, setSubmitted] = useState(false);
  const canPropose = trip.stops.includes("Đồng Nai");
  return (
    <section className="ff-section">
      <Subhead
        title="Đề xuất tuyến thay thế"
        description={`${trip.id} · ${trip.plate} · Giữ tuyến hiện tại đến khi được duyệt.`}
      />
      {blocked ? (
        <div className="ff-inline-empty">
          <ClockIcon />
          <p>Đề nghị của bạn đang chờ điều phối hoặc giám đốc xét duyệt.</p>
        </div>
      ) : !canPropose ? (
        <p className="ff-description">
          Tuyến thay thế đã được duyệt. Xem kết quả và phiên bản tuyến bên dưới.
        </p>
      ) : (
        <form
          className="ff-form ff-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit(String(new FormData(e.currentTarget).get("reason")));
            setSubmitted(true);
          }}
        >
          <label>
            Lý do đổi tuyến
            <textarea
              name="reason"
              rows={2}
              required
              minLength={10}
              maxLength={600}
              placeholder="Mô tả đoạn ùn tắc, vị trí hiện tại và ảnh hưởng dự kiến…"
              defaultValue={
                submitted
                  ? ""
                  : "Đoạn qua Đồng Nai đang ùn tắc. Đề xuất qua Dầu Giây, dự kiến chậm 15 phút."
              }
            />
          </label>
          <div className="ff-form-grid">
            <label>
              Điểm đi thay thế
              <select defaultValue="Dầu Giây" name="point">
                <option>Dầu Giây</option>
              </select>
            </label>
            <label>
              Dự kiến qua điểm mới
              <input value="20/10/2026 · 10:30" readOnly />
            </label>
          </div>
          <p className="ff-footnote">
            Kịch bản thiết kế: TP. HCM → Dầu Giây → Bình Thuận → Nha Trang. Chưa
            dùng dịch vụ bản đồ để tính đường hoặc ETA thực tế.
          </p>
          <div className="ff-actions">
            <button className="ff-button ff-primary" type="submit">
              Gửi đề nghị
              <ArrowRight size={16} />
            </button>
            <span>Điều phối hoặc giám đốc duyệt một lần.</span>
          </div>
        </form>
      )}
    </section>
  );
}
function ClockIcon() {
  return <CornerUpRight size={24} />;
}
function RouteDecision({
  onDecision,
}: {
  onDecision: (approve: boolean, note: string) => void;
}) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="ff-route-decision">
      <label>
        Ghi chú xét duyệt
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={600}
          placeholder="Ghi chú cho tài xế; bắt buộc khi từ chối…"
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
          onClick={() => onDecision(true, note)}
        >
          <Check size={16} />
          Chấp thuận đổi tuyến
        </button>
        <button
          className="ff-button"
          onClick={() => {
            if (!note.trim()) {
              setError("Nhập lý do để tài xế biết vì sao đề nghị bị từ chối.");
              return;
            }
            onDecision(false, note);
          }}
        >
          Từ chối
        </button>
      </div>
      <p className="ff-footnote">
        Chấp thuận của bạn có hiệu lực ngay trong bản thiết kế; không cần cấp
        duyệt thứ hai.
      </p>
    </div>
  );
}
