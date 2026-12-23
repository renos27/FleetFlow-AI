import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  calendarDays,
  dayKey,
  layoutTrips,
  mergeJournalVehicles,
  overlapsDates,
  tripRange,
  validDay,
  weekOf,
} from "../src/journal-utils.ts";

for(const count of [26,126])test(`trips remain visible when vehicle catalog has ${count} independently paged records`,()=>{
 const all=Array.from({length:count},(_,i)=>({id:`v${i}`,plate:`SIM-${i}`,kind:'passenger'}));
 const trips=[{id:'late',vehicle:all[count-1]}];
 const merged=mergeJournalVehicles(all.slice(0,25),trips);
 assert.ok(merged.some(v=>v.id===trips[0].vehicle.id));
 assert.equal(mergeJournalVehicles(merged,trips).length,merged.length);
});

const trip = (start, end, code = "TEST") => ({
  code,
  stops: [
    { seq: 1, arrival: start },
    { seq: 2, arrival: end },
  ],
});

test("dates are consistently displayed in Vietnam even for UTC timestamps", () => {
  assert.equal(dayKey("2026-10-20T18:30:00Z"), "2026-10-21");
  assert.equal(dayKey("2026-10-20T00:30:00+07:00"), "2026-10-20");
});
test("week starts on Monday, handles month/year boundaries", () => {
  assert.deepEqual(weekOf("2026-10-25"), {
    from: "2026-10-19",
    to: "2026-10-25",
  });
  assert.deepEqual(weekOf("2027-01-01"), {
    from: "2026-12-28",
    to: "2027-01-03",
  });
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});
test("bad/reversed dates are rejected and long ranges do not allocate huge calendars", () => {
  assert.equal(validDay("2026-02-30"), false);
  assert.deepEqual(calendarDays("2026-10-20", "2026-10-19"), []);
  assert.deepEqual(calendarDays("2026-01-01", "2026-12-31"), []);
  assert.equal(calendarDays("2026-10-19", "2026-10-25").length, 7);
  assert.deepEqual(calendarDays("", "2026-10-25"), []);
});
test("single-day trip occupies only its own calendar column", () => {
  const t = trip("2026-10-20T08:00:00+07:00", "2026-10-20T14:30:00+07:00");
  const result = layoutTrips([t], "2026-10-19", "2026-10-25")[0];
  assert.equal(result.startColumn, 2);
  assert.equal(result.endColumn, 2);
  assert.equal(overlapsDates(t, "2026-10-21", "2026-10-25"), false);
});
test("multi-day journeys span all occupied days", () => {
  const t = trip("2026-10-20T22:00:00+07:00", "2026-10-22T08:00:00+07:00");
  const result = layoutTrips([t], "2026-10-19", "2026-10-25")[0];
  assert.equal(result.startColumn, 2);
  assert.equal(result.endColumn, 4);
  assert.equal(overlapsDates(t, "2026-10-21", "2026-10-21"), true);
});
test("journeys beginning before a window still appear, clipped at both edges", () => {
  const t = trip("2026-10-17T08:00:00+07:00", "2026-10-28T08:00:00+07:00");
  const result = layoutTrips([t], "2026-10-19", "2026-10-25")[0];
  assert.equal(result.startColumn, 1);
  assert.equal(result.endColumn, 7);
  assert.equal(result.continuesBefore, true);
  assert.equal(result.continuesAfter, true);
});
test("a trip ending exactly at midnight does not occupy the next day", () => {
  const t = trip("2026-10-20T08:00:00+07:00", "2026-10-21T00:00:00+07:00");
  assert.equal(tripRange(t).endDay, "2026-10-20");
  assert.equal(overlapsDates(t, "2026-10-21", "2026-10-21"), false);
  assert.equal(overlapsDates(t, "2026-10-20", "2026-10-20"), true);
});
test("two journeys on the same day remain visible on separate calendar lanes", () => {
  const a = trip("2026-10-20T08:00:00+07:00", "2026-10-20T10:00:00+07:00", "A");
  const b = trip("2026-10-20T15:00:00+07:00", "2026-10-20T20:00:00+07:00", "B");
  const c = trip("2026-10-21T08:00:00+07:00", "2026-10-21T10:00:00+07:00", "C");
  const rows = layoutTrips([c, b, a], "2026-10-19", "2026-10-25");
  assert.deepEqual(
    rows.map((r) => [r.trip.code, r.lane]),
    [
      ["A", 0],
      ["B", 1],
      ["C", 0],
    ],
  );
});
test("missing, invalid or backwards trip schedules do not crash the journal", () => {
  assert.equal(tripRange({ stops: [] }), null);
  assert.equal(tripRange(trip("invalid", "2026-10-21T00:00:00+07:00")), null);
  assert.equal(
    tripRange(trip("2026-10-22T08:00:00+07:00", "2026-10-20T08:00:00+07:00")),
    null,
  );
  assert.equal(
    overlapsDates(
      trip("2026-10-20T08:00:00+07:00", "2026-10-21T08:00:00+07:00"),
      "bad",
      "2026-10-21",
    ),
    false,
  );
});
