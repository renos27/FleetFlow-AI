import type { Trip,Vehicle } from "./types.ts";

export function mergeJournalVehicles(vehicles:Vehicle[],trips:Trip[]):Vehicle[]{
  return Array.from(new Map([...vehicles,...trips.map(t=>t.vehicle)].map(v=>[v.id,v])).values());
}

const DAY_MS = 86_400_000;
const vietnamDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function dayKey(value: string | number | Date): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = Object.fromEntries(
    vietnamDate.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(`${day}T12:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day
  );
}

export function addDays(day: string, count: number): string {
  if (!validDay(day)) return "";
  return new Date(new Date(`${day}T12:00:00Z`).getTime() + count * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

export function daysApart(from: string, to: string): number {
  if (!validDay(from) || !validDay(to)) return NaN;
  return Math.round(
    (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS,
  );
}

export function weekOf(day: string): { from: string; to: string } {
  if (!validDay(day)) return { from: "", to: "" };
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  const from = addDays(day, -((weekday + 6) % 7));
  return { from, to: addDays(from, 6) };
}

export function calendarDays(from: string, to: string): string[] {
  const count = daysApart(from, to) + 1;
  if (!Number.isFinite(count) || count < 1 || count > 31) return [];
  return Array.from({ length: count }, (_, i) => addDays(from, i));
}

export function tripRange(trip: Trip) {
  const ordered = [...trip.stops].sort((a, b) => a.seq - b.seq);
  if (ordered.length < 2) return null;
  const start = Date.parse(ordered[0].arrival);
  const end = Date.parse(ordered[ordered.length - 1].arrival);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end)
    return null;
  // End is exclusive: arrival at 00:00 does not occupy the following day.
  return { start, end, startDay: dayKey(start), endDay: dayKey(end - 1) };
}

export function overlapsDates(trip: Trip, from: string, to: string): boolean {
  if (!validDay(from) || !validDay(to) || from > to) return false;
  const range = tripRange(trip);
  if (!range) return false;
  const start = Date.parse(`${from}T00:00:00+07:00`);
  const end = Date.parse(`${addDays(to, 1)}T00:00:00+07:00`);
  return range.start < end && range.end > start;
}

export function layoutTrips(trips: Trip[], from: string, to: string) {
  if(!validDay(from)||!validDay(to)||from>to)return [];
  const windowStart=Date.parse(`${from}T00:00:00+07:00`),windowEnd=Date.parse(`${addDays(to,1)}T00:00:00+07:00`);
  const lanes: number[] = [];
  return trips
    .map(trip=>({trip,range:tripRange(trip)}))
    .filter((entry):entry is {trip:Trip;range:NonNullable<ReturnType<typeof tripRange>>}=>!!entry.range&&entry.range.start<windowEnd&&entry.range.end>windowStart)
    .sort(
      (a, b) =>
        a.range.start - b.range.start ||
        a.trip.code.localeCompare(b.trip.code),
    )
    .map(({trip,range}) => {
      const startColumn = Math.max(0, daysApart(from, range.startDay)) + 1;
      const endColumn =
        Math.min(daysApart(from, to), daysApart(from, range.endDay)) + 1;
      let lane = lanes.findIndex((end) => end < startColumn);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = endColumn;
      return {
        trip,
        startColumn,
        endColumn,
        lane,
        continuesBefore: range.startDay < from,
        continuesAfter: range.endDay > to,
      };
    });
}
