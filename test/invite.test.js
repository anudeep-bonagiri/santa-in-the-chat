import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

// GET /api/invite against the in-memory store. Date is mocked so a 10-minute window never ends mid-test:
// NOW is one second into a window, so Retry-After is always 599.
delete process.env.DATABASE_URL;
const { getStore } = await import("../lib/runtime.js");
const { GET } = await import("../api/invite.js");
const store = await getStore();
const NOW = Date.UTC(2026, 11, 12, 22, 0, 1);
const TOO_MANY = { ok: false, error: "Too many lookups. Try again in a few minutes." };

await store.createExchange({ code: "ELF-1234", status: "open", name: "Lopez Cousins", budget: 30, date: { label: "Thu Dec 24" }, members: [{}, {}] });
await store.createExchange({ code: "STAR-5555", status: "drawn", name: "Done Already", members: [{}, {}, {}] });

const get = (code, headers) => GET(new Request("https://x/api/invite?code=" + encodeURIComponent(code), { headers }));
const from = (ip) => ({ "x-forwarded-for": ip });

test("invite lookups under the limit all answer with the preview", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  for (let i = 0; i < 30; i++) {
    const r = await get("ELF-1234", from("203.0.113.1"));
    assert.equal(r.status, 200, `lookup ${i + 1}`);
    assert.deepEqual(await r.json(), { ok: true, name: "Lopez Cousins", budget: 30, date: "Thu Dec 24", count: 2 });
  }
});

test("the 31st lookup in 10 minutes gets 429 with Retry-After; other clients and the next window are fine", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  for (let i = 0; i < 30; i++) assert.equal((await get("ELF-1234", from("203.0.113.2"))).status, 200);
  const r = await get("ELF-1234", from("203.0.113.2, 10.0.0.9"));
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("Retry-After"), "599");
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(await r.json(), TOO_MANY);
  assert.equal((await get("ELF-1234", from("203.0.113.3"))).status, 200);
  // The next window starts fresh, and starting it sweeps out the old window's counters.
  t.mock.timers.tick(10 * 60 * 1000);
  assert.equal((await get("ELF-1234", from("203.0.113.2"))).status, 200);
  const old = new Date(NOW - 1000).toISOString();
  assert.equal((await store.listRates()).filter((x) => x.window_start === old).length, 0);
});

test("misses have their own limit of 10; real and drawn invites never count toward it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const ip = from("198.51.100.20");
  for (let i = 0; i < 15; i++) assert.equal((await get("ELF-1234", ip)).status, 200);
  for (let i = 1; i <= 10; i++) {
    const r = await get(`HOLLY-${String(i).padStart(4, "0")}`, ip);
    assert.equal(r.status, 200, `miss ${i}`);
    assert.deepEqual(await r.json(), { ok: false });
  }
  // The 11th guess is cut off at 25 lookups, well before 30. A real code is refused too, so the 429
  // can't be used to tell real codes from guesses.
  const guess = await get("HOLLY-0011", ip);
  assert.equal(guess.status, 429);
  assert.equal(guess.headers.get("Retry-After"), "599");
  assert.deepEqual(await guess.json(), TOO_MANY);
  assert.equal((await get("ELF-1234", ip)).status, 429);
  // A drawn exchange exists, so reopening its link is not a miss.
  for (let i = 0; i < 12; i++) {
    const r = await get("STAR-5555", from("198.51.100.21"));
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: false });
  }
  // Malformed codes never reach the store or the counters.
  const before = (await store.listRates()).length;
  for (let i = 0; i < 40; i++) assert.equal((await get("nope", from("198.51.100.22"))).status, 200);
  assert.equal((await store.listRates()).length, before);
});

test("rate counters store only a keyed 16-hex hash of the client IP, never the IP", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const prev = process.env.MS_INGEST_KEY;
  process.env.MS_INGEST_KEY = "rate-test-key";
  const hmac = (ip) => crypto.createHmac("sha256", "rate-test-key").update(ip).digest("hex").slice(0, 16);
  try {
    await get("ELF-1234", { "x-forwarded-for": "192.0.2.77, 10.0.0.1", "x-real-ip": "192.0.2.99" });
    await get("PINE-0404", { "x-forwarded-for": "192.0.2.77" });
    await get("ELF-1234", { "x-real-ip": "192.0.2.88" });
    const rows = await store.listRates();
    for (const r of rows) assert.match(r.key, /^(invite|miss):[0-9a-f]{16}$/);
    assert.doesNotMatch(JSON.stringify(rows), /192\.0\.2|10\.0\.0\.1|203\.0\.113|198\.51\.100/);
    const count = (key) => rows.find((r) => r.key === key)?.count;
    assert.equal(count("invite:" + hmac("192.0.2.77")), 2);
    assert.equal(count("miss:" + hmac("192.0.2.77")), 1);
    assert.equal(count("invite:" + hmac("192.0.2.88")), 1);
    assert.equal(count("invite:" + hmac("192.0.2.99")), undefined);
  } finally {
    if (prev === undefined) delete process.env.MS_INGEST_KEY; else process.env.MS_INGEST_KEY = prev;
  }
});
