// Santa's contact card: shared into 1:1 chats after Santa's replies, at most once a day per chat,
// never in groups or where Santa sent nothing, and never at the cost of the webhook. Plus the setup script logic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { postInbound } from "./linq-fake.js";
import { maybeShareCard, runCardSetup, planCardSetup, cardImageUrl, e164, SHARE_EVERY_MS } from "../lib/contact-card.js";
import { memoryStore } from "../lib/store.js";

delete process.env.DATABASE_URL;
delete process.env.SANTA_CONTACT_CARD;
process.env.LINQ_NUMBER = "+14155550000";

async function capturingErrors(fn) {
  const real = console.error, lines = [];
  console.error = (...args) => lines.push(args.map(String).join(" "));
  try { return { value: await fn(), lines }; } finally { console.error = real; }
}

// Runs fn with the clock moved forward by ms (the webhook signature check moves with it).
async function later(ms, fn) {
  const real = Date.now;
  Date.now = () => real() + ms;
  try { return await fn(); } finally { Date.now = real; }
}

const dm = (from, text, extra = {}) => postInbound({ text, from, chatId: "dm-" + from, ...extra });
const err = (status, code) => () => new Response(JSON.stringify({ success: false, error: { status, code, message: "nope" } }), { status });

test("a 1:1 reply is followed by one share, after the replies; not again within 24 h; again after 24 h", async () => {
  const from = "+12105550301";
  const order = [];
  const first = await dm(from, "HELP", { respond: () => { order.push("send"); return null; }, respondShare: () => { order.push("share"); return null; } });
  assert.equal(first.res.status, 200);
  assert.ok(first.sent.length >= 1);
  assert.deepEqual(first.shares, [{ path: `/chats/${encodeURIComponent("dm-" + from)}/share_contact_card`, share: true, chatId: "dm-" + from }]);
  assert.deepEqual(order, [...first.sent.map(() => "send"), "share"], "the share comes after every reply");

  const second = await dm(from, "HELP");
  assert.ok(second.sent.length >= 1);
  assert.equal(second.shares.length, 0, "not again in the same day");

  const almost = await later(SHARE_EVERY_MS - 60000, () => dm(from, "HELP"));
  assert.equal(almost.shares.length, 0);

  const nextDay = await later(SHARE_EVERY_MS + 1000, () => dm(from, "HELP"));
  assert.equal(nextDay.shares.length, 1);
  assert.equal(nextDay.shares[0].chatId, "dm-" + from);

  // Another person's chat has its own clock.
  const other = await dm("+12105550302", "HELP");
  assert.equal(other.shares.length, 1);
});

test("never shared in a group chat, even when Santa replies there", async () => {
  const r = await postInbound({ text: "start a secret santa", from: "+12105550303", chatId: "grp-card", isGroup: true });
  assert.equal(r.sent.length, 1);
  assert.equal(r.sent[0].chatId, "grp-card");
  assert.equal(r.shares.length, 0);
});

test("never shared when nothing reached the chat, or right after STOP", async () => {
  // Every send refused: no outbound message in the chat, so no share (and Linq would refuse it anyway).
  const { value: failed } = await capturingErrors(() => dm("+12105550304", "HELP", { respond: err(403, 2026) }));
  assert.equal(failed.res.status, 200);
  assert.equal(failed.shares.length, 0);

  // STOP: Santa's "I won't text you again" goes out, but no contact card prompt follows it.
  const stop = await dm("+12105550305", "STOP");
  assert.equal(stop.sent.length, 1);
  assert.equal(stop.shares.length, 0);

  // Unit level: no results, failed results, or results for some other chat.
  const st = memoryStore();
  const inbound = { from: "+1A", chatId: "dm-a", isGroup: false };
  const share = async () => { throw new Error("must not be called"); };
  assert.equal(await maybeShareCard(st, inbound, [], { share }), "nothing sent");
  assert.equal(await maybeShareCard(st, inbound, [{ ok: false, chatId: "dm-a" }], { share }), "nothing sent");
  assert.equal(await maybeShareCard(st, inbound, [{ ok: true, chatId: null }], { share }), "nothing sent");
  assert.equal(await maybeShareCard(st, inbound, [{ ok: true, chatId: "other" }], { share }), "nothing sent");
  assert.equal(await maybeShareCard(st, { ...inbound, chatId: null }, [{ ok: true, chatId: null }], { share }), "no chat");
  assert.equal(await maybeShareCard(st, { ...inbound, isGroup: true }, [{ ok: true, chatId: "dm-a" }], { share }), "group");
});

test("a failing share never fails the webhook; logs carry status and code only", async () => {
  // 404/2012 (no active card): logged, and not retried for that chat until the next day.
  const from = "+12105550306";
  const { value: r, lines } = await capturingErrors(() => dm(from, "HELP", { respondShare: err(404, 2012) }));
  assert.equal(r.res.status, 200);
  assert.equal((await r.res.json()).ok, true);
  assert.equal(r.shares.length, 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^linq share_contact_card failed /);
  assert.deepEqual(JSON.parse(lines[0].replace(/^linq share_contact_card failed /, "")), { status: 404, code: 2012 });
  assert.doesNotMatch(lines.join("\n"), /2105550306/);
  assert.equal((await dm(from, "HELP")).shares.length, 0, "no retry storm on a missing card");
  assert.equal((await later(SHARE_EVERY_MS + 1000, () => dm(from, "HELP"))).shares.length, 1, "tried again the next day");

  // 429: counted as an attempt too.
  const f429 = "+12105550307";
  await capturingErrors(() => dm(f429, "HELP", { respondShare: err(429, 1429) }));
  assert.equal((await dm(f429, "HELP")).shares.length, 0);

  // A 5xx or a timeout releases the claim, so the next message tries again.
  const f5xx = "+12105550308";
  const { value: r5 } = await capturingErrors(() => dm(f5xx, "HELP", { respondShare: () => new Response("oops", { status: 502 }) }));
  assert.equal(r5.res.status, 200);
  assert.equal((await dm(f5xx, "HELP")).shares.length, 1);

  // The share throwing, or the store failing, is caught too.
  const st = memoryStore();
  const inbound = { from: "+1B", chatId: "dm-b", isGroup: false };
  const sent = [{ ok: true, chatId: "dm-b" }];
  const { value: thrown } = await capturingErrors(() => maybeShareCard(st, inbound, sent, { share: async () => { throw new Error("boom +1 415 555 0000"); } }));
  assert.equal(thrown, "error");
  const broken = { ...memoryStore(), claimCardShare: async () => { throw new Error("Neon: connection terminated"); } };
  const { value: v2, lines: l2 } = await capturingErrors(() => maybeShareCard(broken, inbound, sent, { share: async () => ({ ok: true }) }));
  assert.equal(v2, "error");
  assert.doesNotMatch(l2.join("\n"), /415 555 0000/);
});

test("SANTA_CONTACT_CARD=off turns sharing off", async () => {
  process.env.SANTA_CONTACT_CARD = "off";
  try {
    const r = await dm("+12105550309", "HELP");
    assert.ok(r.sent.length >= 1);
    assert.equal(r.shares.length, 0);
  } finally { delete process.env.SANTA_CONTACT_CARD; }
  assert.equal((await dm("+12105550309", "HELP")).shares.length, 1, "on again by default");

  const st = memoryStore();
  const sent = [{ ok: true, chatId: "dm-c" }];
  for (const v of ["OFF", "0", "false", "no"]) {
    assert.equal(await maybeShareCard(st, { from: "+1C", chatId: "dm-c" }, sent, { env: { SANTA_CONTACT_CARD: v } }), "off");
  }
});

test("the store claim is once per gap per chat, and a release frees it", async () => {
  const st = memoryStore();
  const t = 1_800_000_000_000;
  assert.equal(await st.claimCardShare("c1", t, SHARE_EVERY_MS), true);
  assert.equal(await st.claimCardShare("c1", t + 1000, SHARE_EVERY_MS), false);
  assert.equal(await st.claimCardShare("c2", t + 1000, SHARE_EVERY_MS), true);
  assert.equal(await st.claimCardShare("c1", t + SHARE_EVERY_MS, SHARE_EVERY_MS), true);
  await st.releaseCardShare("c1");
  assert.equal(await st.claimCardShare("c1", t + SHARE_EVERY_MS + 1, SHARE_EVERY_MS), true);
});

// ---- setup script logic ----

const ENV = { LINQ_API_KEY: "sk_live_never_print_me", LINQ_NUMBER: "+1 (415) 294-7150" };
const IMG = "https://santa-in-the-chat.vercel.app/santa-contact.png";

function fakeLinq(answers) {
  const calls = [];
  const request = async (method, path, body) => {
    calls.push({ method, path, body });
    const a = answers.shift();
    return a;
  };
  return { calls, request };
}

test("setup: phone number, image URL and plan", () => {
  assert.equal(e164("+1 (415) 294-7150"), "+14152947150");
  assert.equal(e164("4152947150"), "+14152947150");
  assert.equal(e164(""), null);
  assert.equal(e164("12"), null);
  assert.equal(cardImageUrl({}), IMG);
  assert.equal(cardImageUrl({ SITE_URL: "https://santa.example/" }), "https://santa.example/santa-contact.png");
  assert.equal(cardImageUrl({ SITE_URL: "https://santa.example", SANTA_CONTACT_IMAGE_URL: "https://cdn.example/s.png" }), "https://cdn.example/s.png");

  const opts = { phone: "+14152947150", imageUrl: IMG };
  assert.deepEqual(planCardSetup(null, opts), { action: "create", method: "POST", path: "/contact_card", body: { phone_number: "+14152947150", first_name: "Santa", image_url: IMG } });
  assert.deepEqual(planCardSetup({ first_name: "Linq", image_url: null, is_active: true }, opts),
    { action: "update", method: "PATCH", path: "/contact_card?phone_number=%2B14152947150", body: { first_name: "Santa", image_url: IMG } });
  assert.deepEqual(planCardSetup({ first_name: "Santa", image_url: IMG, is_active: true }, opts), { action: "none" });
});

test("setup --dry-run calls nothing and prints the requests, never the key", async () => {
  const { calls, request } = fakeLinq([]);
  const out = [];
  const r = await runCardSetup({ env: ENV, dryRun: true, request, log: (l) => out.push(l) });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 0);
  assert.deepEqual(r.requests.map((q) => [q.method, q.path]), [
    ["GET", "/contact_card?phone_number=%2B14152947150"],
    ["POST", "/contact_card"],
    ["PATCH", "/contact_card?phone_number=%2B14152947150"],
  ]);
  assert.deepEqual(r.requests[1].body, { phone_number: "+14152947150", first_name: "Santa", image_url: IMG });
  assert.doesNotMatch(out.join("\n"), /sk_live/);
  // Dry run works without a key.
  assert.equal((await runCardSetup({ env: { LINQ_NUMBER: ENV.LINQ_NUMBER }, dryRun: true, request, log: () => {} })).ok, true);
});

test("setup creates when there is no card, patches when there is one, skips when it matches", async () => {
  const card = (c) => ({ ok: true, data: { phone_number: "+14152947150", last_name: null, is_active: true, ...c } });
  const out = [];
  const log = (l) => out.push(l);

  let f = fakeLinq([{ ok: false, status: 404, error: JSON.stringify({ error: { status: 404, code: 2012 } }) }, card({ first_name: "Santa", image_url: IMG })]);
  let r = await runCardSetup({ env: ENV, request: f.request, log });
  assert.equal(r.ok, true);
  assert.deepEqual(f.calls.map((c) => c.method), ["GET", "POST"]);
  assert.deepEqual(f.calls[1].body, { phone_number: "+14152947150", first_name: "Santa", image_url: IMG });
  assert.deepEqual(r.card, { phone_number: "+14152947150", first_name: "Santa", last_name: null, image_url: IMG, is_active: true });

  f = fakeLinq([card({ first_name: "Linq Line", image_url: "https://old.example/x.png" }), card({ first_name: "Santa", image_url: IMG })]);
  r = await runCardSetup({ env: ENV, request: f.request, log });
  assert.deepEqual(f.calls.map((c) => [c.method, c.path, c.body]), [
    ["GET", "/contact_card?phone_number=%2B14152947150", undefined],
    ["PATCH", "/contact_card?phone_number=%2B14152947150", { first_name: "Santa", image_url: IMG }],
  ]);
  assert.equal(r.plan.action, "update");

  f = fakeLinq([card({ first_name: "Santa", image_url: IMG })]);
  r = await runCardSetup({ env: ENV, request: f.request, log });
  assert.equal(r.plan.action, "none");
  assert.equal(f.calls.length, 1, "no write when it already matches (writes are limited to 3 per 10 min)");

  f = fakeLinq([{ ok: false, status: 404, error: "" }, { ok: false, status: 403, error: JSON.stringify({ error: { status: 403, code: 2011 } }) }]);
  r = await runCardSetup({ env: ENV, request: f.request, log });
  assert.equal(r.ok, false);
  assert.match(r.error, /status 403, code 2011 \(contact cards work on iMessage lines only\)/);

  f = fakeLinq([{ ok: false, status: 500, error: "" }]);
  r = await runCardSetup({ env: ENV, request: f.request, log });
  assert.equal(r.ok, false);
  assert.equal(f.calls.length, 1, "an unreadable card is never overwritten blindly");

  assert.equal((await runCardSetup({ env: { LINQ_NUMBER: ENV.LINQ_NUMBER }, request: f.request, log })).error, "LINQ_API_KEY is missing");
  assert.doesNotMatch(out.join("\n"), /sk_live/);
});
