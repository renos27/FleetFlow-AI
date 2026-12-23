import { useState,useMemo } from "react";
import {
  ArrowRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  List,
  MapPin,
  Route,
  Search,
  Truck,
} from "lucide-react";
import type { Trip, Vehicle } from "./types";
import {
  addDays,
  calendarDays,
  dayKey,
  daysApart,
  layoutTrips,
  mergeJournalVehicles,
  overlapsDates,
  tripRange,
  validDay,
  weekOf,
} from "./journal-utils";

const dateLabel = (day: string) =>
  validDay(day) ? day.split("-").reverse().join("/") : "—";
const momentFormat = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const moment = (value:string)=>momentFormat.format(new Date(value));
const hourFormat = new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
  });
const hour=(value:string)=>hourFormat.format(new Date(value));
const weekdayFormat=new Intl.DateTimeFormat('vi-VN',{weekday:'short',timeZone:'Asia/Ho_Chi_Minh'});
const statuses: Record<string, string> = {
  planned: "Sắp khởi hành",
  in_progress: "Đang vận chuyển",
  completed: "Hoàn tất",
  cancelled: "Đã hủy",
};

export default function JourneyJournal({
  trips,
  vehicles,
  onOpenTrip,
}: {
  trips: Trip[];
  vehicles: Vehicle[];
  onOpenTrip: (trip: Trip) => void;
}) {
  const firstTripDay = trips
    .map((t) => tripRange(t)?.startDay)
    .filter((v): v is string => !!v)
    .sort()[0];
  const [range, setRange] = useState(() =>
    weekOf(firstTripDay || dayKey(new Date())),
  );
  const [vehicleId, setVehicleId] = useState("all");
  const [status, setStatus] = useState("all");
  const [kind, setKind] = useState("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"calendar" | "list">(() => window.matchMedia("(max-width: 699px)").matches ? "list" : "calendar");
  const valid =
    validDay(range.from) && validDay(range.to) && range.from <= range.to;
  const days = useMemo(()=>calendarDays(range.from, range.to),[range.from,range.to]);
  const journalVehicles = useMemo(()=>mergeJournalVehicles(vehicles,trips),[vehicles,trips]);
  const filteredVehicles = useMemo(()=>journalVehicles.filter(
    (v) =>
      (vehicleId === "all" || v.id === vehicleId) &&
      (kind === "all" || v.kind === kind),
  ),[journalVehicles,vehicleId,kind]);
  const vehicleIds = useMemo(()=>new Set(filteredVehicles.map((v) => v.id)),[filteredVehicles]);
  const visibleTrips = useMemo(()=>trips
    .filter(
      (t) =>
        vehicleIds.has(t.vehicle.id) &&
        overlapsDates(t, range.from, range.to) &&
        (status === "all" || t.status === status) &&
        `${t.code} ${t.vehicle.plate} ${t.driver} ${t.stops.map((s) => s.name).join(" ")}`
          .toLocaleLowerCase("vi")
          .includes(query.trim().toLocaleLowerCase("vi")),
    )
    .sort(
      (a, b) =>
        tripRange(a)!.start - tripRange(b)!.start ||
        a.code.localeCompare(b.code),
    ),[trips,vehicleIds,range.from,range.to,status,query]);
  const calendarVehicles =
    query.trim() || status !== "all"
      ? filteredVehicles.filter((v) =>
          visibleTrips.some((t) => t.vehicle.id === v.id),
        )
      : filteredVehicles;
  const unscheduledCount = trips.filter((t) => !tripRange(t)).length;
  const placementsByVehicle=useMemo(()=>{
    const grouped=new Map<string,Trip[]>();
    for(const trip of visibleTrips){const group=grouped.get(trip.vehicle.id)||[];group.push(trip);grouped.set(trip.vehicle.id,group)}
    return new Map(Array.from(grouped,([id,rows])=>[id,layoutTrips(rows,range.from,range.to)]));
  },[visibleTrips,range.from,range.to]);
  function moveWeek(offset: number) {
    const from = addDays(range.from || dayKey(new Date()), offset * 7);
    setRange({ from, to: addDays(from, 6) });
  }

  return (
    <div className="journal"><p className="ff-footnote">Lịch bên dưới hiển thị các chuyến trong trang dữ liệu đã chọn. Dùng bộ tìm ngày phía trên để lọc toàn bộ lịch, rồi chuyển trang nếu có thêm chuyến.</p>
      <section
        className="panel journal-filters"
        aria-label="Bộ lọc sổ hành trình"
      >
        <div className="journal-date-filters">
          <label>
            Từ ngày
            <input
              type="date"
              value={range.from}
              onInput={(e) => setRange({ ...range, from: e.currentTarget.value })}
              onChange={(e) => setRange({ ...range, from: e.target.value })}
            />
          </label>
          <label>
            Đến ngày
            <input
              type="date"
              value={range.to}
              onInput={(e) => setRange({ ...range, to: e.currentTarget.value })}
              onChange={(e) => setRange({ ...range, to: e.target.value })}
            />
          </label>
          <label>
            Phương tiện
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
            >
              <option value="all">Tất cả xe</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.plate} · {v.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Loại xe
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="all">Tất cả loại xe</option>
              <option value="passenger">Xe khách</option>
              <option value="cargo">Xe tải</option>
            </select>
          </label>
          <label>
            Trạng thái
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">Tất cả trạng thái</option>
              {Object.entries(statuses).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="journal-search-row">
          <div className="search-field">
            <Search size={16} />
            <input
              aria-label="Tìm trong sổ hành trình"
              placeholder="Tìm mã chuyến, tài xế, biển số hoặc điểm đi qua…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            className="button secondary"
            onClick={() => {
              setRange(weekOf(firstTripDay || dayKey(new Date())));
              setVehicleId("all");
              setStatus("all");
              setKind("all");
              setQuery("");
            }}
          >
            Về lịch có dữ liệu
          </button>
        </div>
        {!valid && (
          <p className="form-error" role="alert">
            Chọn đủ ngày bắt đầu/kết thúc; ngày kết thúc phải từ ngày bắt đầu
            trở đi.
          </p>
        )}
      </section>
      <div className="journal-summary">
        <span>
          <Route size={16} />
          <strong>{visibleTrips.length}</strong> hành trình trong khoảng chọn
        </span>
        <span>
          <Truck size={16} />
          <strong>
            {new Set(visibleTrips.map((t) => t.vehicle.id)).size}
          </strong>{" "}
          xe có lịch
        </span>
        <span>
          <Clock3 size={16} /> Giờ Việt Nam · Lịch dự kiến từ dữ liệu chuyến
        </span>
      </div>
      <section className="panel journal-schedule">
        <div className="panel-heading journal-heading">
          <div>
            <span className="eyebrow">Hành trình theo phương tiện</span>
            <h2>
              {dateLabel(range.from)} <ArrowRight size={15} />{" "}
              {dateLabel(range.to)}
            </h2>
            <p>
              Bấm vào chuyến để xem toàn tuyến, giờ qua từng điểm và sức chứa.
            </p>
          </div>
          <div className="journal-controls">
            <div className="segmented" aria-label="Cách xem hành trình">
              <button
                aria-pressed={view === "calendar"}
                className={view === "calendar" ? "selected" : ""}
                onClick={() => setView("calendar")}
              >
                <CalendarDays size={15} /> Lịch theo xe
              </button>
              <button
                aria-pressed={view === "list"}
                className={view === "list" ? "selected" : ""}
                onClick={() => setView("list")}
              >
                <List size={15} /> Danh sách
              </button>
            </div>
            <div className="journal-week-controls">
              <button
                className="icon-button"
                aria-label="Tuần trước"
                disabled={!valid}
                onClick={() => moveWeek(-1)}
              >
                <ChevronLeft size={18} />
              </button>
              <button
                className="text-link"
                onClick={() => setRange(weekOf(dayKey(new Date())))}
              >
                Tuần này
              </button>
              <button
                className="icon-button"
                aria-label="Tuần sau"
                disabled={!valid}
                onClick={() => moveWeek(1)}
              >
                <ChevronRight size={18} />
              </button>
            </div>
          </div>
        </div>
        {valid && view === "calendar" && days.length > 0 && (
          <div
            className="journal-calendar-scroll"
            tabIndex={0}
            role="region"
            aria-label="Lịch hành trình theo xe, cuộn ngang để xem các ngày"
          >
            <table
              className="journal-calendar"
              style={{ minWidth: 190 + days.length * 150 }}
            >
              <colgroup>
                <col style={{ width: 190 }} />
                {days.map((day) => (
                  <col key={day} />
                ))}
              </colgroup>
              <thead>
                <tr>
                  <th scope="col" className="journal-vehicle-heading">
                    Phương tiện
                  </th>
                  {days.map((day) => (
                    <th
                      key={day}
                      scope="col"
                      className={
                        day === dayKey(new Date()) ? "calendar-today" : ""
                      }
                    >
                      <span>
                        {weekdayFormat.format(new Date(`${day}T12:00:00+07:00`))}
                      </span>
                      <strong>
                        {day.slice(8)}/{day.slice(5, 7)}
                      </strong>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {calendarVehicles.map((vehicle) => {
                  const placements = placementsByVehicle.get(vehicle.id)||[];
                  const vehicleTrips=placements.map(p=>p.trip);
                  const laneCount = Math.max(
                    1,
                    ...placements.map((p) => p.lane + 1),
                  );
                  return (
                    <tr key={vehicle.id}>
                      <th scope="row" className="journal-vehicle-label">
                        <div>
                          <span className={`kind-icon ${vehicle.kind}`}>
                            <Truck size={18} />
                          </span>
                          <div>
                            <strong>{vehicle.plate}</strong>
                            <small>{vehicle.name}</small>
                            <span>
                              {vehicleTrips.length
                                ? `${vehicleTrips.length} chuyến`
                                : "Chưa có lịch trong khoảng này"}
                            </span>
                          </div>
                        </div>
                      </th>
                      <td
                        colSpan={days.length}
                        className="journal-calendar-cell"
                      >
                        <div
                          className="journal-day-grid"
                          style={{
                            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`,
                            gridTemplateRows: `repeat(${laneCount}, 140px)`,
                          }}
                        >
                          {days.map((day, i) => (
                            <div
                              key={day}
                              aria-hidden="true"
                              className={`journal-day-background ${day === dayKey(new Date()) ? "calendar-today" : ""}`}
                              style={{
                                gridColumn: i + 1,
                                gridRow: `1 / span ${laneCount}`,
                              }}
                            />
                          ))}
                          {placements.map(
                            ({
                              trip,
                              startColumn,
                              endColumn,
                              lane,
                              continuesBefore,
                              continuesAfter,
                            }) => (
                              <button
                                key={trip.id}
                                className={`journal-trip-bar ${trip.vehicle.kind} ${trip.status}`}
                                style={{
                                  gridColumn: `${startColumn} / ${endColumn + 1}`,
                                  gridRow: lane + 1,
                                }}
                                title={`${trip.code} · ${trip.vehicle.plate} · ${moment(trip.stops[0].arrival)} → ${moment(trip.stops.at(-1)!.arrival)} · ${trip.stops.map((s) => s.name).join(" → ")}`}
                                onClick={() => onOpenTrip(trip)}
                              >
                                <span>
                                  <strong>
                                    {continuesBefore ? "← " : ""}
                                    {trip.code}
                                    {continuesAfter ? " →" : ""}
                                  </strong>
                                  <small>
                                    {statuses[trip.status] || trip.status}
                                  </small>
                                </span>
                                <b>
                                  {trip.stops[0].name} →{" "}
                                  {trip.stops.at(-1)!.name}
                                </b>
                                <small>
                                  {hour(trip.stops[0].arrival)} →{" "}
                                  {hour(trip.stops.at(-1)!.arrival)} ·{" "}
                                  {daysApart(
                                    tripRange(trip)!.startDay,
                                    tripRange(trip)!.endDay,
                                  ) + 1}{" "}
                                  ngày lịch
                                </small>
                              </button>
                            ),
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!calendarVehicles.length && (
              <div className="empty">
                <CalendarDays size={24} />
                <p>Không có phương tiện hoặc chuyến đáp ứng bộ lọc.</p>
              </div>
            )}
          </div>
        )}
        {valid && (view === "list" || days.length === 0) && (
          <div className="journal-list">
            {days.length === 0 && (
              <p className="journal-range-note">
                Khoảng chọn dài hơn 31 ngày: hiển thị danh sách để dễ đọc. Thu
                hẹp khoảng ngày để xem lịch ô.
              </p>
            )}
            {visibleTrips.map((trip) => (
              <article className="journey-entry" key={trip.id}>
                <div className="journey-entry-heading">
                  <div>
                    <span className={`kind-icon ${trip.vehicle.kind}`}>
                      <Truck size={18} />
                    </span>
                    <div>
                      <h3>
                        {trip.vehicle.plate}
                        <span>{trip.code}</span>
                      </h3>
                      <small>
                        {trip.vehicle.name} · Tài xế: {trip.driver}
                      </small>
                    </div>
                  </div>
                  <span className={`badge ${trip.status}`}>
                    <i />
                    {statuses[trip.status] || trip.status}
                  </span>
                </div>
                <div className="journey-period">
                  <CalendarDays size={15} />
                  <strong>{moment(trip.stops[0].arrival)}</strong>
                  <ArrowRight size={15} />
                  <strong>{moment(trip.stops.at(-1)!.arrival)}</strong>
                </div>
                <ol className="journey-stop-list">
                  {trip.stops.map((stop) => (
                    <li key={stop.id}>
                      <MapPin size={14} />
                      <strong>{stop.name}</strong>
                      <span>{moment(stop.arrival)}</span>
                    </li>
                  ))}
                </ol>
                <div className="journey-entry-footer">
                  <span>
                    Thời gian dự kiến · Cập nhật {moment(trip.updated_at)}
                  </span>
                  <button
                    className="text-link"
                    onClick={() => onOpenTrip(trip)}
                  >
                    Xem chi tiết chuyến <ChevronRight size={16} />
                  </button>
                </div>
              </article>
            ))}
            {visibleTrips.length === 0 && (
              <div className="empty">
                <CalendarDays size={25} />
                <p>Không có chuyến trong khoảng ngày hoặc bộ lọc đang chọn.</p>
              </div>
            )}
          </div>
        )}
        {valid &&
          view === "calendar" &&
          days.length > 0 &&
          visibleTrips.length === 0 &&
          calendarVehicles.length > 0 && (
            <div className="panel-foot">
              Chưa có chuyến trong khoảng ngày này. Chọn “Về lịch có dữ liệu”
              hoặc đổi ngày để xem các chuyến đã lưu.
            </div>
          )}
        <div className="panel-foot journal-legend">
          <span>
            <i className="legend-passenger" /> Xe khách
          </span>
          <span>
            <i className="legend-cargo" /> Xe tải
          </span>
          <span>
            <CalendarDays size={14} /> Chuyến qua nhiều ngày được trải dài trên
            lịch.
          </span>
        </div>
      </section>
      <div className="journal-note">
        <Clock3 size={17} />
        <p>
          <strong>Phân biệt lịch dự kiến và hành trình thực tế:</strong> sổ hiện
          lấy thời gian từ lịch chuyến đã lưu. Giờ thực tế được xem trong lịch sử tiến độ; GPS điện thoại nằm ở thẻ Bản đồ hành trình. Lịch dự kiến không xác nhận xe đã đi qua điểm. Lập và sửa chuyến tại Lập & sắp lịch xe.
        </p>
      </div>
      {unscheduledCount > 0 && (
        <p className="form-error">
          Có {unscheduledCount} chuyến thiếu lịch hoặc thứ tự thời gian không
          hợp lệ, chưa đưa lên lịch.
        </p>
      )}
    </div>
  );
}
