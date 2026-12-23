import test from "node:test";
import assert from "node:assert/strict";
import {
  initialDesignState,
  evaluateMatch,
  assignDemo,
  decideRoute,
  available,
} from "../src/design-data.ts";

test("Ghép khách xét chặng ít ghế nhất, kể cả khi chọn thủ công", () => {
  const state = initialDesignState(),
    r = state.requests[0];
  assert.equal(
    evaluateMatch(state.trips[0], r, state.requests).feasible,
    false,
  );
  assert.throws(() => assignDemo(state, r.id, "FF-K01", "dispatcher"), /2 ghế/);
  const next = assignDemo(state, r.id, "FF-K02", "dispatcher");
  assert.equal(next.requests[0].status, "assigned");
  assert.equal(available(next.trips[1], next.requests)[2].seats, 1);
  assert.throws(
    () => assignDemo(next, r.id, "FF-K02", "dispatcher"),
    /không còn/,
  );
});
test("Giám đốc không chấp thuận ghép thông thường", () => {
  const s = initialDesignState();
  assert.throws(
    () => assignDemo(s, "YC-001", "FF-K02", "manager"),
    /Chỉ điều phối/,
  );
});
test("Ghép hàng xét đồng thời kg, m³, trang bị và khoang đang chở", () => {
  const s = initialDesignState();
  assert.match(
    evaluateMatch(s.trips[2], s.requests[1], s.requests).reasons.join(" "),
    /chưa đủ đồng thời/,
  );
  assert.match(
    evaluateMatch(s.trips[3], s.requests[1], s.requests).reasons.join(" "),
    /đông lạnh/,
  );
  assert.equal(
    evaluateMatch(s.trips[3], s.requests[2], s.requests).feasible,
    true,
  );
  const warm = { ...s.requests[2], minTemp: 2, maxTemp: 8 };
  assert.match(
    evaluateMatch(s.trips[3], warm, s.requests).reasons.join(" "),
    /xung đột/,
  );
  const cold = {
    ...s.requests[2],
    goods: ["frozen"],
    minTemp: -22,
    maxTemp: -18,
  };
  assert.match(
    evaluateMatch(s.trips[2], cold, s.requests).reasons.join(" "),
    /Không có khoang/,
  );
});
test("Tuyến và giờ đón không phù hợp phải bị loại", () => {
  const s = initialDesignState(),
    t = s.trips[1],
    r = s.requests[0];
  assert.equal(
    evaluateMatch(t, { ...r, pickup: "Dầu Giây" }, s.requests).feasible,
    false,
  );
  assert.equal(
    evaluateMatch(t, { ...r, earliest: "11:00" }, s.requests).feasible,
    false,
  );
  assert.equal(
    evaluateMatch(
      t,
      { ...r, pickup: "Nha Trang", dropoff: "Đồng Nai" },
      s.requests,
    ).feasible,
    false,
  );
});
function withProposal() {
  const s = initialDesignState(),
    t = s.trips[3];
  s.routes = [
    {
      id: "DT-001",
      tripId: t.id,
      reason: "Ùn tắc đoạn Đồng Nai",
      oldStops: [...t.stops],
      oldTimes: [...t.times],
      newStops: ["TP. Hồ Chí Minh", "Dầu Giây", "Bình Thuận", "Nha Trang"],
      newTimes: ["08:00", "10:30", "12:15", "14:45"],
      status: "pending",
    },
  ];
  return s;
}
for (const role of ["dispatcher", "manager"])
  test(`${role} duyệt đổi tuyến một lần, giữ cam kết cũ chờ khách đồng ý`, () => {
    const s = withProposal(),
      next = decideRoute(s, "DT-001", role, true, "Đồng ý tuyến thay thế");
    assert.equal(next.routes[0].status, "approved");
    assert.equal(next.trips[3].version, 2);
    assert.equal(next.requests[3].pickup, "Đồng Nai");
    assert.equal(next.requests[3].newPickup, "Dầu Giây");
    assert.equal(next.requests[3].status, "pickup_pending");
    assert.equal(available(next.trips[3], next.requests)[1].kg, 2100);
    assert.equal(s.trips[3].stops[1], "Đồng Nai");
    assert.equal(next.routes[0].oldStops[1], "Đồng Nai");
    const newOrder = {
      ...next.requests[3],
      id: "NEW-COLD",
      tripId: undefined,
      status: "pending",
      pickup: "Dầu Giây",
      earliest: "10:00",
      latest: "10:45",
    };
    assert.equal(
      evaluateMatch(next.trips[3], newOrder, next.requests).feasible,
      true,
    );
    assert.equal(
      evaluateMatch(
        next.trips[3],
        { ...newOrder, pickup: "Đồng Nai" },
        next.requests,
      ).feasible,
      false,
    );
    assert.throws(
      () => decideRoute(next, "DT-001", role, true, ""),
      /Một người duyệt/,
    );
  });
test("Tài xế không tự duyệt tuyến; từ chối không đổi hành trình", () => {
  const s = withProposal();
  assert.throws(
    () => decideRoute(s, "DT-001", "driver", true, ""),
    /Chỉ điều phối/,
  );
  const next = decideRoute(s, "DT-001", "manager", false, "Không đủ điều kiện");
  assert.deepEqual(next.trips, s.trips);
  assert.deepEqual(next.requests, s.requests);
});
