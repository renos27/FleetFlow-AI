export type Kind = "passenger" | "cargo";
export type User = {
  id: string;
  name: string;
  username: string;
  role: "dispatcher" | "manager" | "customer" | "driver" | "admin";
  driver_id?: string | null;
  contact?:string;
  driver_profile?:{id:string;name:string;phone:string;active:boolean}|null;
};
export type Vehicle = {
  id: string;
  plate: string;
  name: string;
  kind: Kind;
  seats: number;
  kg: number;
  m3: number;
  status: string;
};
export type Driver = {
  id: string;
  name: string;
  phone: string;
  active: boolean;
};
export type Location = { id: string; code: string; name: string; latitude?:number|null; longitude?:number|null; address?:string; coordinate_source?:string;verified?:boolean;service_conditions?:string;passenger_allowed?:boolean;cargo_allowed?:boolean };
export type Segment = {
  from: string;
  to: string;
  seq: number;
  seats: number;
  kg: number;
  m3: number;
};
export type Stop = {
  departure?:string|null;
  id: string;
  location_id: string;
  name: string;
  seq: number;
  arrival: string;
};
export type Trip = {
  id: string;
  code: string;
  status: string;
  version: number;
  current_seq: number;
  vehicle: Vehicle;
  driver: string;
  updated_at: string;
  stops: Stop[];
  segments: Segment[];
};
export type TransportRequest = {
  id: string;
  code: string;
  kind: Kind;
  contact_name: string;
  pickup_id: string;
  dropoff_id: string;
  pickup: string;
  dropoff: string;
  pickup_earliest: string;
  pickup_latest: string;
  delivery_latest: string;
  seats: number;
  kg: number;
  m3: number;
  status: string;
  note: string;
  created_at: string;
};
export type Candidate = {
  ai_explanation?:string;
  trip_id: string;
  trip_code: string;
  plate: string;
  kind: Kind;
  driver: string;
  feasible: boolean;
  reasons: string[];
  pickup_at: string | null;
  dropoff_at: string | null;
  min_seats: number;
  min_kg: number;
  min_m3: number;
  segments: Segment[];
};
export type Recommendation = {
  request_id: string;
  candidates: Candidate[];
  rejected: Candidate[];
  ranking: string;
  generated_at: string;
  preview_only: boolean;
};
export type Dashboard = {
  demo_date: string;
  total_vehicles: number;
  active_trips: number;
  planned_trips: number;
  pending_requests: number;
  total_requests: number;
  updated_at: string;
  ai_enabled: boolean;
};
export type Page =
  | "dashboard"
  | "catalog"
  | "trips"
  | "requests"
  | "dispatch"
  | "journal";
