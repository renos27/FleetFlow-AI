import type {
  Candidate,
  Dashboard,
  Driver,
  Location,
  TransportRequest,
  Trip,
  User,
  Vehicle,
} from "./types";
export type FleetVehicle = Vehicle & {
  image?: string;
  journey?: {code:string;status:string;origin:string;destination:string;start:string}|null;
  features: string[];
  min_temp: number | null;
  max_temp: number | null;
};
export type FleetTrip = Omit<Trip, "vehicle"> & {
  vehicle: FleetVehicle;
  driver_id: string;
  route_revision: number;
};
export type PickupChange = {
  new_point?:Location;
  id: string;
  version: number;
  status: string;
  old_pickup_id: string;
  old_pickup: string;
  old_earliest: string;
  old_latest: string;
  new_pickup_id: string;
  new_pickup: string;
  new_time: string;
};
export type FleetRequest = TransportRequest & {
  booking?:{scheduled:boolean;dimensions_cm:number[];packages:number}|null;
  cancellation_request?:{status:string;note:string;decision_note?:string}|null;
  ai_state?:{phase:string;updated_at?:string;analysis_id?:string;status?:string};
  pickup_address?:import('./AddressPicker').PreciseAddress|null;
  dropoff_address?:import('./AddressPicker').PreciseAddress|null;
  version: number;
  owner_id: string | null;
  goods: string[];
  min_temp: number | null;
  max_temp: number | null;
  decision_note: string;
  allocation: {
    id: string;
    trip_id: string;
    trip_code: string;
    plate: string;
    approved_by: string | null;
    created_at: string;
    pickup_seq: number;
    dropoff_seq: number;
  } | null;
  pickup_change: PickupChange | null;
};
export type RoutePoint = {
  location_id: string;
  name: string;
  seq: number;
  arrival: string;
};
export type RouteProposal = {
  id: string;
  trip_id: string;
  trip_code: string;
  driver: string;
  trip_version: number;
  reason: string;
  old_route: RoutePoint[];
  new_route: RoutePoint[];
  base_revision: number;
  status: string;
  version: number;
  created_at: string;
  decided_at: string | null;
  decision_note: string;
  decided_by: string | null;
  affected_requests: {
    id: string;
    code: string;
    contact_name: string;
    pickup_id: string;
    pickup: string;
    dropoff_id: string;
    dropoff: string;
    owner_linked: boolean;
    pickup_removed: boolean;
    future_pickup: boolean;
    old_dropoff_time: string | null;
    new_dropoff_time: string | null;
    deadline: string;
    within_deadline: boolean;
    pickup_changed: boolean;
  }[];
  schedule_minutes?: {old:number;new:number;basis:string};
};
type Factors='gps'|'detour'|'route'|'capacity'|'wait';
export type MatchResult = {
  policy?:string;
  analysis_id?:string;
  snapshot_id:string;
  request_id: string;
  request_version: number;
  candidates: (Candidate & { score?:number;score_parts?:Record<Factors,number|null>;score_weights?:Record<Factors,number>;priority_group?:number;equal_priority_count?:number; spatial?:SpatialEvidence; trip_version: number; ai_explanation?:string; ai_reason_codes?:string[]; compartment?: {id:string;name:string;min_kg:number;min_m3:number}|null })[];
  rejected: (Candidate & { trip_version: number; compartment?: {id:string;name:string}|null })[];
  ranking: string;
  ai_used: boolean;
  ai_status:string;
  ai_message:string;
  ai_model:string|null;
  ai_cached:boolean;
  ai_duration_ms:number;
  eligible_count:number;
  analysed_count:number;
};
export type SpatialEvidence = {
  policy:{max_point_m:number;max_added_s:number;gps_max_age_s:number;gps_max_accuracy_m:number};
  status:'review'|'verified'|'rejected'|'not_requested';warnings:string[];reasons:string[];
  route_stop?:{latitude:number;longitude:number;remaining_m:number}|null;pickup_offset_m:number|null;dropoff_offset_m:number|null;added_duration_s:number|null;vehicle_to_pickup_m?:number;
  pickup_eta:string|null;dropoff_eta:string|null;
  gps:{used?:boolean;usable?:boolean;observed_at?:string;accuracy_m?:number;source?:string;simulated?:boolean};
};
export type Workspace = {
  ai_enabled:boolean;
  pagination: Record<string,import('./Pagination').PageMeta>;
  user: User;
  vehicles: FleetVehicle[];
  drivers: Driver[];
  locations: Location[];
  trips: FleetTrip[];
  requests: FleetRequest[];
  route_proposals: RouteProposal[];
  dashboard: Dashboard & { assigned_requests: number; pending_routes: number };
};
export const roleNames: Record<User["role"], string> = {
  admin: "Quản trị kỹ thuật",
  dispatcher: "Điều phối viên",
  manager: "Giám đốc",
  customer: "Khách hàng",
  driver: "Tài xế",
};
export const statusNames: Record<string, string> = {
  'delivery.pickup':'Đã đón khách / nhận hàng',
  'delivery.dropoff':'Đã trả khách / giao hàng',
  arrived:'Đã đến điểm',departed:'Đã rời điểm',
  awaiting_customer: "Đã duyệt · chờ khách xác nhận",
  withdrawn: "Đã rút đề nghị",
  pending: "Chờ điều phối",
  in_transit: "Đã đón / đang vận chuyển",
  assigned: "Đã phân công",
  pickup_pending: "Chờ xác nhận điểm đón",
  needs_contact: "Cần liên hệ lại",
  expired: "Hết giờ đón",
  rejected: "Đã từ chối",
  completed: "Hoàn tất",
  planned: "Sắp khởi hành",
  in_progress: "Đang vận chuyển",
  approved: "Đã chấp thuận",
  cancelled: "Đã hủy",
};
export const goodsNames: Record<string, string> = {
  frozen: "Hàng đông lạnh",
  ventilated: "Cần thông gió",
  fruit: "Trái cây",
  fragile: "Hàng dễ vỡ",
};
export const num = (n: number) =>
  new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 }).format(n);
export const loadLabel = (r: {
  kind: string;
  seats: number;
  kg: number;
  m3: number;
}) =>
  r.kind === "passenger"
    ? `${num(r.seats)} ghế`
    : `${num(r.kg)} kg · ${num(r.m3)} m³`;
export const dateTime = (value: string) =>
  new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(value));
export const clock = (value: string) =>
  new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(value));
export const localDateTime = (value: string) =>
  new Intl.DateTimeFormat("sv-SE", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
    hourCycle: "h23",
  })
    .format(new Date(value))
    .replace(" ", "T");
export const toIso = (value: string) =>
  `${value.length === 16 ? value + ":00" : value}+07:00`;
export const tomorrow = () => {
  const day = new Date(Date.now() + 86400000);
  return localDateTime(day.toISOString()).slice(0, 10);
};
