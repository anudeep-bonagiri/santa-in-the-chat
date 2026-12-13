// Webhook reliability: a failed database step is retried by Linq instead of lost, sends time out fast,
// and failed sends are logged without raw phone numbers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { postInbound, withFakeLinq, hang } from "./linq-fake.js";
import { deliver, LINQ_TIMEOUT_MS } from "../lib/linq.js";
import { handle } from "../lib/brain.js";
import { memoryStore } from "../lib/store.js";
import { hashHandle } from "../lib/privacy.js";

delete process.env.DATABASE_URL;
const { getStore } = await import("../lib/runtime.js");

// Captures console.error lines while fn runs.
async function capturingErrors(fn) {
  const real = console.error, lines = [];
  console.error = (...args) => lines.push(args.map(String).join(" "));
  try { return { value: await fn(), lines }; } finally { console.error = real; }
}

test("a database error un-marks the event and returns 500, so Linq's retry is handled, once", async () => {
  const from = "+12105550190";
  const store = await getStore();
  const realGetUser = store.getUser;
  let failNext = true;
  store.getUser = async (h) => {
    if (failNext) { failNext = false; throw new Error(`Neon: connection terminated while reading ${from}`); }
    return realGetUser(h);
  };
  try {
    const { value: first, lines } = await capturingErrors(() => postInbound({ text: "START", from, eventId: "evt_retry_1" }));
    assert.equal(first.res.status, 500);
    assert.equal(first.sent.length, 0, "nothing goes out when handling failed");
    assert.equal(lines.length, 1);
    assert.match(lines[0], /webhook failed, asking Linq to retry/);
    assert.doesNotMatch(lines.join("\n"), /2105550190/, "logs never carry the raw number");

    // Linq retries with the same event id: handled this time.
    const retry = await postInbound({ text: "START", from, eventId: "evt_retry_1" });
    assert.equal(retry.res.status, 200);
    assert.equal(retry.sent.length, 1);
    assert.match(retry.sent[0].text, /Santa in the Chat/);

    // A third delivery of the same event is a duplicate and sends nothing.
    const dup = await postInbound({ text: "START", from, eventId: "evt_retry_1" });
    assert.equal((await dup.res.json()).duplicate, true);
    assert.equal(dup.sent.length, 0);
  } finally {
    store.getUser = realGetUser;
  }
});

test("a failed mirror write also un-marks the event before anything is sent", async () => {
  const store = await getStore();
  const realAdd = store.addTurn;
  store.addTurn = async () => { throw new Error("Neon: too many connections"); };
  try {
    const { value: r } = await capturingErrors(() => postInbound({ text: "HELP", from: "+12105550191", eventId: "evt_retry_2" }));
    assert.equal(r.res.status, 500);
    assert.equal(r.sent.length, 0);
  } finally {
    store.addTurn = realAdd;
  }
  const again = await postInbound({ text: "HELP", from: "+12105550191", eventId: "evt_retry_2" });
  assert.equal(again.res.status, 200);
  assert.match(again.sent[0].text, /^Here's what I can do:/);
});

test("failed sends are logged with status and a recipient hash, never the raw number", async () => {
  const from = "+12105550192";
  const { value: r, lines } = await capturingErrors(() => postInbound({
    text: "START", from,
    respond: () => new Response(JSON.stringify({ success: false, error: { status: 403, code: 2026, message: `Recipient ${from} is blocked` } }), { status: 403 }),
  }));
  assert.equal(r.res.status, 200, "sends are not retried with a 500: some texts may already be out");
  const body = await r.res.json();
  assert.equal(body.failed, 1);
  assert.equal(lines.length, 1);
  const logged = JSON.parse(lines[0].replace(/^linq send failed /, ""));
  assert.equal(logged.status, 403);
  assert.equal(logged.code, 2026);
  assert.equal(logged.to, hashHandle("chat:chat-" + from));
  assert.doesNotMatch(lines[0], /2105550192/);
});

test("worst case: DRAW for 10 with every Linq call hanging stays well under 60 s, in order per recipient", async () => {
  assert.equal(LINQ_TIMEOUT_MS, 5000);
  const st = memoryStore();
  const ctx = { now: new Date("2026-12-12T22:00:00Z"), rand: () => 0.42 };
  const go = (from, text) => handle(st, { from, text, chatId: "dm-" + from, isGroup: false }, ctx);
  await go("+1P0", "new"); await go("+1P0", "Ten"); await go("+1P0", "20"); await go("+1P0", "dec 24");
  const code = (await go("+1P0", "Pat")).map((o) => o.text).join(" ").match(/JOIN ([A-Z]+-\d{4})/)[1];
  for (let i = 1; i < 10; i++) { await go("+1P" + i, "join " + code); await go("+1P" + i, "Person" + i); }
  const actions = await go("+1P0", "draw");
  assert.equal(actions.filter((a) => a.effect && a.effect.name === "invisible").length, 10);

  const timeoutMs = 40;
  const t0 = Date.now();
  const { value: { value: results, sent }, lines } = await capturingErrors(() =>
    withFakeLinq(() => deliver(actions, { from: "+1P0", chatId: "dm-+1P0", isGroup: false }, { timeoutMs }), (s, init) => hang(init)));
  const elapsed = Date.now() - t0;
  assert.equal(results.length, actions.length);
  assert.ok(results.every((r) => !r.ok && r.status === 0));
  assert.ok(lines.every((l) => !/\+1P\d/.test(l)), "no raw handles in logs");

  // Calls in a row per destination: the organizer's queue is the longest.
  const perDest = new Map();
  for (const s of sent) { const k = s.chatId || s.to; perDest.set(k, [...(perDest.get(k) || []), s]); }
  const longest = Math.max(...[...perDest.values()].map((l) => l.length));
  assert.ok(longest <= 5, `longest queue made ${longest} calls`);
  assert.ok(longest * LINQ_TIMEOUT_MS <= 30000, "worst case at the real timeout is at most 30 s");
  assert.ok(elapsed < longest * timeoutMs + 400, `took ${elapsed} ms`);

  // Order per recipient: giftee first, then the ASK tip (each retried once without its effect if needed).
  for (const [k, list] of perDest) {
    const texts = list.map((s) => s.text).filter((t, i, a) => a.indexOf(t) === i);
    assert.match(texts[0], /you're Secret Santa for/, k);
    assert.match(texts[1], /Text ASK/, k);
  }
});

test("a refused send goes out once more as plain text; a 1005 link refusal sends the link on its own", async () => {
  const inbound = { from: "+1Q", chatId: "grp-q", isGroup: true };
  const start = { chatId: "grp-q", text: "🎅 Secret Santa is on! Join in a private text so nobody sees who you get: text JOIN ELF-1234 to +1 (415) 294-7150 or tap https://santa.example/j/ELF-1234\nWhoever started this is the organizer.", effect: { type: "screen", name: "sparkles" } };
  const refuse = (code) => new Response(JSON.stringify({ success: false, error: { status: 400, code, message: "First outbound message cannot contain links" } }), { status: 400 });

  // 1005: the first try is refused, then the text without the link, then the link alone.
  let first = true;
  let r = await capturingErrors(() => withFakeLinq(() => deliver([start], inbound), () => (first ? ((first = false), refuse(1005)) : null)));
  assert.deepEqual(r.value.sent.map((s) => [s.text, s.effect]), [
    [start.text, start.effect],
    ["🎅 Secret Santa is on! Join in a private text so nobody sees who you get: text JOIN ELF-1234 to +1 (415) 294-7150\nWhoever started this is the organizer.", null],
    ["https://santa.example/j/ELF-1234", null],
  ]);
  assert.deepEqual(r.value.value.map((x) => x.ok), [true]);
  assert.equal(r.lines.length, 1);

  // Any other refusal of a text with an effect: the same text again, plain.
  first = true;
  r = await capturingErrors(() => withFakeLinq(() => deliver([start], inbound), () => (first ? ((first = false), refuse(1001)) : null)));
  assert.deepEqual(r.value.sent.map((s) => [s.text, s.effect]), [[start.text, start.effect], [start.text, null]]);

  // A timeout or a server error is never re-sent: it may already have gone out.
  for (const respond of [(s, init) => hang(init), () => new Response("oops", { status: 502 })]) {
    r = await capturingErrors(() => withFakeLinq(() => deliver([start], inbound, { timeoutMs: 30 }), respond));
    assert.equal(r.value.sent.length, 1);
    assert.equal(r.value.value[0].ok, false);
    assert.equal(r.lines.length, 1);
  }
});

test("the group start post keeps its link and effect: it goes to an existing chat, which Linq allows", async () => {
  const prev = process.env.SITE_URL;
  process.env.SITE_URL = "https://santa.example";
  let sent;
  try {
    ({ sent } = await postInbound({ text: "start a secret santa", from: "+12105550199", chatId: "grp-first", isGroup: true }));
  } finally {
    if (prev === undefined) delete process.env.SITE_URL; else process.env.SITE_URL = prev;
  }
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/chats/grp-first/messages", "never POST /v3/chats, where the first-message rule applies");
  assert.match(sent[0].text, /https?:\/\/\S+\/j\/[A-Z]+-\d{4}/);
  assert.deepEqual(sent[0].effect, { type: "screen", name: "sparkles" });
});
