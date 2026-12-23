// Isolated demonstration data. This module does not call or write the production API.
export type DemoRole = "dispatcher" | "manager" | "customer" | "driver";
export type DemoKind = "passenger" | "cargo";
export type DemoStatus =
  | "pending"
  | "assigned"
  | "pickup_pending"
  | "needs_contact"
  | "rejected";
export type DemoTrip = {
  id: string;
  plate: string;
  kind: DemoKind;
  driver: string;
  seats: number;
  kg: number;
  m3: number;
  stops: string[];
  times: string[];
  free: { seats: number; kg: number; m3: number }[];
  features: string[];
  minTemp?: number;
  maxTemp?: number;
  current: number;
  version: number;
};
export type DemoRequest = {
  id: string;
  customer: string;
  kind: DemoKind;
  pickup: string;
  dropoff: string;
  earliest: string;
  latest: string;
  seats: number;
  kg: number;
  m3: number;
  goods: string[];
  minTemp?: number;
  maxTemp?: number;
  note: string;
  status: DemoStatus;
  tripId?: string;
  approvedBy?: string;
  newPickup?: string;
  newTime?: string;
};
export type RouteProposal = {
  id: string;
  tripId: string;
  reason: string;
  oldStops: string[];
  oldTimes: string[];
  newStops: string[];
  newTimes: string[];
  status: "pending" | "approved" | "rejected";
  decidedBy?: string;
  decisionNote?: string;
};
export type DemoState = {
  trips: DemoTrip[];
  requests: DemoRequest[];
  routes: RouteProposal[];
};
const route = ["TP. Hồ Chí Minh", "Đồng Nai", "Bình Thuận", "Nha Trang"];
const times = ["08:00", "10:15", "12:00", "14:30"];
export const roleNames: Record<DemoRole, string> = {
  dispatcher: "Điều phối viên",
  manager: "Giám đốc",
  customer: "Khách hàng",
  driver: "Tài xế",
};
export const people: Record<DemoRole, string> = {
  dispatcher: "Trần Thu Hà",
  manager: "Nguyễn Minh Quân",
  customer: "Minh Anh",
  driver: "Phạm Hoàng Nam",
};
export const statusNames: Record<DemoStatus, string> = {
  pending: "Chờ điều phối",
  assigned: "Đã phân công",
  pickup_pending: "Chờ xác nhận điểm đón",
  needs_contact: "Cần liên hệ lại",
  rejected: "Đã từ chối",
};
export const goodsNames: Record<string, string> = {
  frozen: "Hàng đông lạnh",
  fruit: "Trái cây",
  fragile: "Hàng dễ vỡ",
};
export const format = (n: number) =>
  new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(n);
export const requestLoad = (
  r: Pick<DemoRequest, "kind" | "seats" | "kg" | "m3">,
) =>
  r.kind === "passenger"
    ? `${format(r.seats)} hành khách`
    : `${format(r.kg)} kg · ${format(r.m3)} m³`;
export function initialDesignState(): DemoState {
  return {
    trips: [
      {
        id: "FF-K01",
        plate: "51B-482.16",
        kind: "passenger",
        driver: "Nguyễn Văn An",
        seats: 16,
        kg: 0,
        m3: 0,
        stops: [...route],
        times: [...times],
        free: [
          { seats: 16, kg: 0, m3: 0 },
          { seats: 8, kg: 0, m3: 0 },
          { seats: 2, kg: 0, m3: 0 },
        ],
        features: [],
        current: 1,
        version: 1,
      },
      {
        id: "FF-K02",
        plate: "51B-629.38",
        kind: "passenger",
        driver: "Trần Minh Hải",
        seats: 16,
        kg: 0,
        m3: 0,
        stops: [...route],
        times: ["08:15", "10:30", "12:15", "14:45"],
        free: [
          { seats: 16, kg: 0, m3: 0 },
          { seats: 6, kg: 0, m3: 0 },
          { seats: 6, kg: 0, m3: 0 },
        ],
        features: [],
        current: 0,
        version: 1,
      },
      {
        id: "FF-T01",
        plate: "51C-783.24",
        kind: "cargo",
        driver: "Lê Quốc Bảo",
        seats: 0,
        kg: 2000,
        m3: 12,
        stops: [...route],
        times: [...times],
        free: [
          { seats: 0, kg: 2000, m3: 12 },
          { seats: 0, kg: 500, m3: 1 },
          { seats: 0, kg: 500, m3: 1 },
        ],
        features: [],
        current: 1,
        version: 1,
      },
      {
        id: "FF-T02",
        plate: "51C-945.67",
        kind: "cargo",
        driver: "Phạm Hoàng Nam",
        seats: 0,
        kg: 3500,
        m3: 18,
        stops: [...route],
        times: [...times],
        free: [
          { seats: 0, kg: 3500, m3: 18 },
          { seats: 0, kg: 2500, m3: 14 },
          { seats: 0, kg: 2500, m3: 14 },
        ],
        features: ["frozen", "fragile"],
        minTemp: -25,
        maxTemp: 8,
        current: 1,
        version: 1,
      },
    ],
    requests: [
      {
        id: "YC-001",
        customer: "Minh Anh",
        kind: "passenger",
        pickup: "Đồng Nai",
        dropoff: "Nha Trang",
        earliest: "10:00",
        latest: "10:45",
        seats: 5,
        kg: 0,
        m3: 0,
        goods: [],
        note: "Nhóm khách đi cùng nhau.",
        status: "pending",
      },
      {
        id: "YC-002",
        customer: "Kho An Phú",
        kind: "cargo",
        pickup: "Đồng Nai",
        dropoff: "Nha Trang",
        earliest: "10:00",
        latest: "10:45",
        seats: 0,
        kg: 200,
        m3: 2,
        goods: ["fruit"],
        note: "Trái cây đóng thùng, không yêu cầu xe lạnh.",
        status: "pending",
      },
      {
        id: "YC-003",
        customer: "Hoàng Hà",
        kind: "cargo",
        pickup: "Bình Thuận",
        dropoff: "Nha Trang",
        earliest: "11:45",
        latest: "12:30",
        seats: 0,
        kg: 100,
        m3: 1,
        goods: ["fragile"],
        note: "Thùng thủy tinh, chằng buộc riêng.",
        status: "pending",
      },
      {
        id: "YC-004",
        customer: "Minh Anh",
        kind: "cargo",
        pickup: "Đồng Nai",
        dropoff: "Nha Trang",
        earliest: "10:00",
        latest: "10:45",
        seats: 0,
        kg: 400,
        m3: 3,
        goods: ["frozen"],
        minTemp: -22,
        maxTemp: -18,
        note: "Hải sản đông lạnh, giữ nhiệt liên tục.",
        status: "assigned",
        tripId: "FF-T02",
        approvedBy: "Trần Thu Hà",
      },
    ],
    routes: [],
  };
}

function indices(trip: DemoTrip, r: DemoRequest) {
  // A reserved request keeps its original segment reservation while the customer reviews a new stop.
  const pickup = r.tripId === trip.id && r.newPickup ? r.newPickup : r.pickup;
  return [trip.stops.indexOf(pickup), trip.stops.indexOf(r.dropoff)];
}
export function available(
  trip: DemoTrip,
  requests: DemoRequest[],
  excluding?: string,
) {
  return trip.free.map((base, i) => {
    const used = requests
      .filter(
        (r) =>
          r.id !== excluding && r.tripId === trip.id && r.status !== "rejected",
      )
      .filter((r) => {
        const [a, b] = indices(trip, r);
        return a <= i && i < b;
      });
    return {
      seats: base.seats - used.reduce((n, r) => n + r.seats, 0),
      kg: base.kg - used.reduce((n, r) => n + r.kg, 0),
      m3: base.m3 - used.reduce((n, r) => n + r.m3, 0),
    };
  });
}
export function evaluateMatch(
  trip: DemoTrip,
  request: DemoRequest,
  requests: DemoRequest[],
) {
  const reasons: string[] = [];
  const a = trip.stops.indexOf(request.pickup),
    b = trip.stops.indexOf(request.dropoff);
  if (trip.kind !== request.kind) reasons.push("Khác loại vận chuyển");
  if (a < 0 || b < 0 || a >= b)
    reasons.push("Không có đúng thứ tự đón → trả trên tuyến");
  if (a >= 0 && a < trip.current) reasons.push("Xe đã qua điểm đón");
  if (
    a >= 0 &&
    (trip.times[a] < request.earliest || trip.times[a] > request.latest)
  )
    reasons.push("Ngoài khoảng giờ đón yêu cầu");
  const segments = available(trip, requests, request.id).slice(
    Math.max(0, a),
    Math.max(0, b),
  );
  const min = {
    seats: segments.length ? Math.min(...segments.map((s) => s.seats)) : 0,
    kg: segments.length ? Math.min(...segments.map((s) => s.kg)) : 0,
    m3: segments.length ? Math.min(...segments.map((s) => s.m3)) : 0,
  };
  if (trip.kind === request.kind && a >= 0 && b > a) {
    if (request.kind === "passenger" && min.seats < request.seats)
      reasons.push(`Chặng ít chỗ nhất chỉ còn ${min.seats} ghế`);
    if (
      request.kind === "cargo" &&
      (min.kg < request.kg || min.m3 < request.m3)
    )
      reasons.push(
        `Còn ${format(min.kg)} kg · ${format(min.m3)} m³, chưa đủ đồng thời`,
      );
  }
  if (request.kind === "cargo" && trip.kind === "cargo") {
    if (request.goods.includes("fragile") && !trip.features.includes("fragile"))
      reasons.push("Chưa có trang bị bảo vệ hàng dễ vỡ");
    if (request.goods.includes("frozen") && !trip.features.includes("frozen"))
      reasons.push("Không có khoang đông lạnh");
    if (request.minTemp !== undefined && request.maxTemp !== undefined) {
      if (
        trip.minTemp === undefined ||
        trip.maxTemp === undefined ||
        Math.max(request.minTemp, trip.minTemp) >
          Math.min(request.maxTemp, trip.maxTemp)
      )
        reasons.push("Không đáp ứng dải nhiệt độ");
      const shared = requests
        .filter(
          (r) =>
            r.id !== request.id &&
            r.tripId === trip.id &&
            r.status !== "rejected" &&
            r.minTemp !== undefined &&
            r.maxTemp !== undefined,
        )
        .filter((r) => {
          const [c, d] = indices(trip, r);
          return a < d && c < b;
        });
      const low = Math.max(request.minTemp, ...shared.map((r) => r.minTemp!));
      const high = Math.min(request.maxTemp, ...shared.map((r) => r.maxTemp!));
      if (low > high)
        reasons.push("Dải nhiệt độ xung đột với hàng đang cùng khoang");
    } else if (
      request.goods.includes("fruit") &&
      requests.some(
        (r) =>
          r.tripId === trip.id &&
          r.goods.includes("frozen") &&
          r.status !== "rejected" &&
          (() => {
            const [c, d] = indices(trip, r);
            return a < d && c < b;
          })(),
      )
    ) {
      reasons.push(
        "Khoang đang chở hàng đông lạnh; cần xác nhận điều kiện bảo quản trái cây",
      );
    }
  }
  return {
    trip,
    reasons,
    feasible: reasons.length === 0,
    min,
    pickupAt: a >= 0 ? trip.times[a] : "—",
  };
}
export function assignDemo(
  state: DemoState,
  requestId: string,
  tripId: string,
  role: DemoRole,
): DemoState {
  if (role !== "dispatcher")
    throw new Error("Chỉ điều phối viên chấp thuận ghép chuyến.");
  const r = state.requests.find((r) => r.id === requestId),
    trip = state.trips.find((t) => t.id === tripId);
  if (!r || !trip || r.status !== "pending")
    throw new Error("Yêu cầu không còn ở trạng thái chờ điều phối.");
  const evaluation = evaluateMatch(trip, r, state.requests);
  if (!evaluation.feasible) throw new Error(evaluation.reasons.join(". "));
  return {
    ...state,
    requests: state.requests.map((item) =>
      item.id === r.id
        ? { ...item, status: "assigned", tripId, approvedBy: people.dispatcher }
        : item,
    ),
  };
}
export function decideRoute(
  state: DemoState,
  id: string,
  role: DemoRole,
  approve: boolean,
  note: string,
): DemoState {
  if (role !== "dispatcher" && role !== "manager")
    throw new Error("Chỉ điều phối hoặc giám đốc được duyệt đổi tuyến.");
  const proposal = state.routes.find((r) => r.id === id);
  if (!proposal || proposal.status !== "pending")
    throw new Error("Đề nghị đã được xử lý. Một người duyệt là đủ.");
  const actor = people[role];
  return {
    ...state,
    routes: state.routes.map((r) =>
      r.id === id
        ? {
            ...r,
            status: approve ? "approved" : "rejected",
            decidedBy: actor,
            decisionNote: note,
          }
        : r,
    ),
    trips: state.trips.map((t) =>
      approve && t.id === proposal.tripId
        ? {
            ...t,
            stops: [...proposal.newStops],
            times: [...proposal.newTimes],
            version: t.version + 1,
          }
        : t,
    ),
    requests: state.requests.map((r) => {
      if (!approve || r.tripId !== proposal.tripId || r.status === "rejected")
        return r;
      const index = proposal.oldStops.indexOf(r.pickup);
      if (index >= 0 && proposal.newStops[index] !== r.pickup)
        return {
          ...r,
          status: "pickup_pending",
          newPickup: proposal.newStops[index],
          newTime: proposal.newTimes[index],
        };
      return r;
    }),
  };
}
