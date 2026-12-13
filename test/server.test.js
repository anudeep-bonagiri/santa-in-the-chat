import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { verifyWebhook } from "../lib/linq.js";
import { redact, hashHandle, mirrorIn, mirrorOut } from "../lib/privacy.js";
import { memoryStore, nsStore } from "../lib/store.js";
import { handle } from "../lib/brain.js";
import { secret, sign, postInbound } from "./linq-fake.js";

// Posts a signed 1:1 Linq message.received event to api/webhook.js. Linq sends are stubbed, nothing leaves the test.
const viaWebhook = async (text, from = "+12105550134") => (await postInbound({ text, from })).res;

test("webhook signature: valid, tampered, stale", () => {
  const body = JSON.stringify({ event_type: "message.received" });
  const now = 1_800_000_000;
  const h = (sig, ts = now) => new Headers({ "webhook-id": "msg_1", "webhook-timestamp": String(ts), "webhook-signature": sig });
  assert.equal(verifyWebhook(h(sign("msg_1", now, body)), body, secret, now).ok, true);
  assert.equal(verifyWebhook(h("v1,AAAA " + sign("msg_1", now, body)), body, secret, now).ok, true);
  assert.equal(verifyWebhook(h(sign("msg_1", now, body)), body + " ", secret, now).ok, false);
  assert.equal(verifyWebhook(h(sign("msg_1", now - 400, body), now - 400), body, secret, now).ok, false);
  assert.equal(verifyWebhook(new Headers(), body, secret, now).ok, false);
});

test("redaction removes phones, emails and names", () => {
  const t = redact("Priya (+1 415-555-0199, priya@x.com) joined. Text 4155550199", ["Priya"]);
  assert.doesNotMatch(t, /Priya|415|@x\.com/);
});

test("redaction keeps Santa's own public number and hides others", () => {
  const prev = process.env.LINQ_NUMBER;
  process.env.LINQ_NUMBER = "+14152947150";
  try {
    const t = redact("Text JOIN STAR-6182 to +14152947150 or (415) 294-7150. Bo is at +1 (210) 555-0134");
    assert.match(t, /to \+14152947150 or/);
    assert.match(t, /\(415\) 294-7150/);
    assert.match(t, /Bo is at \[phone\]$/);
    assert.doesNotMatch(t, /210|0134/);
  } finally {
    if (prev === undefined) delete process.env.LINQ_NUMBER; else process.env.LINQ_NUMBER = prev;
  }
});

test("web namespace cannot reach a real exchange, and STOP mutes a member", async () => {
  const inner = memoryStore();
  const ctx = { now: new Date("2026-12-12T22:00:00Z"), rand: () => 0.42 };
  const go = (st, from, text) => handle(st, { from, text, chatId: "c", isGroup: false }, ctx);
  await go(inner, "+1A", "new"); await go(inner, "+1A", "Fam"); await go(inner, "+1A", "20"); await go(inner, "+1A", "dec 24");
  const out = await go(inner, "+1A", "Anu");
  const code = out.map((o) => o.text).join(" ").match(/JOIN ([A-Z]+-\d{4})/)[1];
  const web = nsStore(inner);
  const w = await go(web, "web:s:mom", "join " + code);
  assert.match(w[0].text, /couldn't find/);
  await go(inner, "+1B", "join " + code); await go(inner, "+1B", "Bo");
  const s = await go(inner, "+1B", "stop");
  assert.match(s[0].text, /won't text you/);
  await go(inner, "+1C", "join " + code); const j = await go(inner, "+1C", "Cy");
  assert.ok(j.find((o) => o.to === "+1A"));
  const d = await go(inner, "+1A", "draw");
  assert.equal(d.filter((o) => o.to === "+1B").length, 0);
});

test("hashHandle: HMAC with MS_INGEST_KEY, else SHA-256, 16 hex, web prefix kept", () => {
  const prev = process.env.MS_INGEST_KEY;
  try {
    delete process.env.MS_INGEST_KEY;
    const plain = hashHandle("+12105550134");
    assert.equal(plain, crypto.createHash("sha256").update("+12105550134").digest("hex").slice(0, 16));
    process.env.MS_INGEST_KEY = "k1";
    const keyed = hashHandle("+12105550134");
    assert.equal(keyed, crypto.createHmac("sha256", "k1").update("+12105550134").digest("hex").slice(0, 16));
    assert.notEqual(plain, keyed);
    assert.match(hashHandle("web:s1:you"), /^web:[0-9a-f]{16}$/);
  } finally {
    if (prev === undefined) delete process.env.MS_INGEST_KEY; else process.env.MS_INGEST_KEY = prev;
  }
});

test("feedback from Linq and the web tester saves privately; /api/feedback is gated and hides handles", async () => {
  delete process.env.DATABASE_URL;
  const { getStore } = await import("../lib/runtime.js");
  const { POST: brainPOST } = await import("../api/brain.js");
  const { GET } = await import("../api/feedback.js");
  const store = await getStore();

  // A real text through the webhook.
  const r = await viaWebhook("FEEDBACK the reveal was fun, text me at 512-555-0188");
  assert.equal(r.status, 200);

  // The web tester goes through nsStore and saves with a "web:" handle.
  const w = await brainPOST(new Request("https://x/api/brain", { method: "POST", body: JSON.stringify({ session: "fb1", as: "you", text: "FEEDBACK more snow please" }) }));
  assert.equal((await w.json()).replies[0].text, "Thanks! Your note went straight to the team.");
  const rows = await store.listFeedback(50);
  assert.ok(rows.find((x) => /^web:[0-9a-f]{16}$/.test(x.handle) && x.text === "more snow please"));
  assert.ok(rows.find((x) => /^[0-9a-f]{16}$/.test(x.handle) && /\[phone\]$/.test(x.text)));

  // The public mirrors show a placeholder, never the note.
  const mirror = JSON.stringify([...(await store.recentTurns(10, "linq")), ...(await store.recentTurns(10, "web"))]);
  assert.match(mirror, /FEEDBACK \[note\]/);
  assert.doesNotMatch(mirror, /reveal was fun|more snow/);

  const prevKey = process.env.FEEDBACK_KEY;
  try {
    delete process.env.FEEDBACK_KEY;
    assert.equal((await GET(new Request("https://x/api/feedback?key="))).status, 401);
    process.env.FEEDBACK_KEY = "team-secret";
    assert.equal((await GET(new Request("https://x/api/feedback"))).status, 401);
    assert.equal((await GET(new Request("https://x/api/feedback?key=wrong"))).status, 401);
    const ok = await GET(new Request("https://x/api/feedback?key=team-secret"));
    assert.equal(ok.status, 200);
    const data = await ok.json();
    assert.equal(data.ok, true);
    assert.equal(data.count, 2);
    assert.deepEqual(data.items.map((i) => i.source), ["web", "linq"]);
    assert.deepEqual(Object.keys(data.items[0]).sort(), ["at", "code", "source", "text"]);
    assert.match(data.items[1].text, /^the reveal was fun, text me at \[phone\]$/);
    assert.doesNotMatch(JSON.stringify(data), /2105550134|512-555|handle/);
  } finally {
    if (prevKey === undefined) delete process.env.FEEDBACK_KEY; else process.env.FEEDBACK_KEY = prevKey;
  }
});

test("redaction hides join codes, join links and exchange names, keeps Santa's own number", () => {
  const prev = process.env.LINQ_NUMBER;
  process.env.LINQ_NUMBER = "+14152947150";
  try {
    const invite = 'Join our Secret Santa "Roommates" ($30 gifts). Text JOIN STAR-6182 to +14152947150 or tap https://santa-in-the-chat.vercel.app/j/STAR-6182.';
    assert.equal(redact(invite, [], { quoted: true }),
      'Join our Secret Santa "[group]" ($30 gifts). Text JOIN [code] to +14152947150 or tap https://santa-in-the-chat.vercel.app/j/[code].');
    // Codes match the generator's words in any case and the spacing people type; other words stay.
    assert.equal(redact("join elf 4821, or holly-0042, or PINE9999"), "join [code], or [code], or [code]");
    assert.equal(redact("Order 4821 and BIG-1234 and STAR-61829"), "Order 4821 and BIG-1234 and STAR-61829");
    // Any /j/ path is hidden, the rest of the URL is kept.
    assert.equal(redact("tap https://x.app/j/whatever?ref=1 now"), "tap https://x.app/j/[code] now");
    // Quoted exchange names in Santa's replies, and known exchange names anywhere.
    assert.equal(redact('🎄 "Office Elves" is ready ($30, Thu Dec 24).', [], { quoted: true }), '🎄 "[group]" is ready ($30, Thu Dec 24).');
    assert.equal(redact("🤫 Roommates: you're Secret Santa for Raj.", ["Raj"], { groups: ["Roommates"] }),
      "🤫 [group]: you're Secret Santa for [name].");
    assert.equal(redact("roommates", [], { groups: ["Roommates"] }), "[group]");
    // Inbound text keeps its quotes unless asked.
    assert.equal(redact('the "draw" button'), 'the "draw" button');
  } finally {
    if (prev === undefined) delete process.env.LINQ_NUMBER; else process.env.LINQ_NUMBER = prev;
  }
});

test("live mirror: a NEW setup over Linq never shows the code, the join link or the exchange name", async () => {
  delete process.env.DATABASE_URL;
  const { GET } = await import("../api/turns.js");
  const prevSite = process.env.SITE_URL;
  process.env.SITE_URL = "https://santa-in-the-chat.vercel.app";
  try {
    const me = "+13105550111";
    for (const t of ["new", "Lopez Cousins", "30", "dec 24", "Marisol"]) assert.equal((await viaWebhook(t, me)).status, 200);
    const { getStore } = await import("../lib/runtime.js");
    const store = await getStore();
    const code = (await store.getUser(me)).current;
    assert.match(code, /^[A-Z]+-\d{4}$/);
    const raw = JSON.stringify(await store.recentTurns(20, "linq"));
    const shown = JSON.stringify((await (await GET()).json()).turns);
    for (const out of [raw, shown]) {
      assert.doesNotMatch(out, new RegExp(code));
      assert.doesNotMatch(out, /Lopez|Marisol|\/j\/[A-Z]/);
    }
    assert.match(raw, /\/j\/\[code\]/);
    assert.match(raw, /\[group\]\\" is ready/);
  } finally {
    if (prevSite === undefined) delete process.env.SITE_URL; else process.env.SITE_URL = prevSite;
  }
});

test("api/turns re-redacts rows stored before the code rule existed", async () => {
  delete process.env.DATABASE_URL;
  const { getStore } = await import("../lib/runtime.js");
  const { GET } = await import("../api/turns.js");
  const store = await getStore();
  await store.addTurn({ source: "linq", dir: "in", kind: "direct", text: "JOIN STAR-6182" });
  await store.addTurn({ source: "linq", dir: "out", kind: "direct", text: 'Found "Office Elves" 🎄 What name should your Secret Santa see? Or tap https://santa-in-the-chat.vercel.app/j/STAR-6182' });
  const turns = (await (await GET()).json()).turns.slice(-2);
  assert.equal(turns[0].text, "JOIN [code]");
  assert.equal(turns[1].text, 'Found "[group]" 🎄 What name should your Secret Santa see?');
});

test("redact matches names case-insensitively with Unicode boundaries", () => {
  assert.equal(redact("sam", ["Sam"]), "[name]");
  assert.equal(redact("ÉMILE and josé", ["Émile", "José"]), "[name] and [name]");
  assert.equal(redact("Samantha", ["Sam"]), "Samantha");
});

test("mirror: inbound shows only command words, never free text", () => {
  assert.equal(mirrorIn("ANSWER 4512 Oak Hollow Dr, San Antonio TX 78249"), "ANSWER [reply]");
  assert.equal(mirrorIn("ask what's your shoe size?"), "ASK [question]");
  assert.equal(mirrorIn("WISH fuzzy socks, 4512 Oak Hollow Dr"), "WISH [wishlist]");
  assert.equal(mirrorIn("JOIN ELF-1234"), "JOIN [code]");
  assert.equal(mirrorIn("ELF 1234"), "[code]");
  for (const name of ["Émile", "josé", "sam", "Émile Test", "4512 Oak Hollow Dr"]) assert.equal(mirrorIn(name), "[reply]");
  assert.equal(mirrorIn("STOP"), "STOP");
  assert.equal(mirrorIn("FEEDBACK [note]"), "FEEDBACK [note]");
  assert.equal(mirrorIn(mirrorIn("ANSWER my address")), "ANSWER [reply]");
});

test("mirror: Santa's relays of questions, answers, wishlists and names become placeholders", () => {
  const cases = [
    ['🎅 Your Secret Santa in "Office Elves" asks:\n"what is your home address?"\nText ANSWER and your reply. I\'ll pass it back without telling you who asked.', /address|Office/],
    ['🎁 Émile answered:\n"4512 Oak Hollow Dr, San Antonio TX 78249"', /Oak|Émile|78249/],
    ["🎁 Your giftee josé updated their wishlist: socks to 4512 Oak Hollow Dr", /josé|Oak/],
    ["🤫 Lopez Cousins: you're Secret Santa for Émile.\nBudget $30, swap Thu Dec 24.\nTheir wishlist: a red scarf", /Lopez|Émile|scarf/],
    ['"Lopez Cousins" ($30): 3 in (Émile, josé, sam).\nNeed 0 more to draw.', /Lopez|Émile|josé|sam/],
    ["Your wishlist: 4512 Oak Hollow Dr\nSend WISH and new ideas to replace it.", /Oak/],
    ["Sent to sam anonymously. I'll text you their answer.", /sam /],
    ['🎄 "Lopez Cousins" is ready ($30, Thu Dec 24). You\'re in as Émile.\nForward the next message to your group.', /Lopez|Émile/],
    ["something Santa never says, with Émile", /Émile/],
  ];
  for (const [text, leak] of cases) {
    const shown = mirrorOut(text);
    assert.doesNotMatch(shown, leak, shown);
    assert.equal(mirrorOut(shown), shown, "idempotent: " + shown);
  }
  assert.equal(mirrorOut('🎁 Émile answered:\n"4512 Oak Hollow Dr"'), '🎁 [name] answered:\n"[answer]"');
  assert.equal(mirrorOut("Budget set to $30."), "Budget set to $30.");
  assert.equal(mirrorOut("something Santa never says"), "[reply]");
});

test("api/turns hides free text in old stored rows and in a live name step", async () => {
  delete process.env.DATABASE_URL;
  const { getStore } = await import("../lib/runtime.js");
  const { GET } = await import("../api/turns.js");
  const store = await getStore();
  await store.addTurn({ source: "linq", dir: "in", kind: "direct", text: "ANSWER 4512 Oak Hollow Dr, San Antonio TX 78249" });
  await store.addTurn({ source: "linq", dir: "out", kind: "direct", text: '🎁 josé answered:\n"4512 Oak Hollow Dr"' });
  let shown = JSON.stringify(await (await GET()).json());
  assert.doesNotMatch(shown, /Oak|78249|josé/);
  assert.match(shown, /ANSWER \[reply\]/);
  const me = "+13105550177";
  for (const t of ["new", "Émile Family", "none", "skip", "Émile"]) assert.equal((await viaWebhook(t, me)).status, 200);
  shown = JSON.stringify(await (await GET()).json());
  const raw = JSON.stringify(await store.recentTurns(20, "linq"));
  assert.doesNotMatch(shown, /Émile|mile|Oak/);
  assert.doesNotMatch(raw, /Émile|mile/);
});

test("mirror: replies about people who texted STOP never show names", () => {
  const cases = [
    "Sorry, Émile has left this Secret Santa, so I can't pass your question along.",
    "🎄 Names drawn for 3 people! Everyone just got their person in a private text, hidden under invisible ink.\nI left out Émile because they texted STOP.",
    'I need at least 3 people to draw. 3 joined, but Émile texted STOP, so only 2 can take part. Forward this:\nJoin our Secret Santa "Lopez Cousins". Text JOIN STAR-1234',
    'You\'d texted STOP before names were drawn for "Lopez Cousins", so you\'re not in this one. Text NEW to start your own.',
    "Nudged 2 people who haven't bought yet. I didn't say who reminded them. 1 more hasn't bought but texted STOP, so I left them out.",
  ];
  for (const t of cases) {
    const shown = mirrorOut(t);
    assert.doesNotMatch(shown, /Émile|Lopez|STAR-1234/, shown);
    assert.notEqual(shown, "[reply]", t);
    assert.equal(mirrorOut(shown), shown, "idempotent: " + shown);
  }
});

test("api/brain answers an OPTIONS preflight with 204 and the same CORS headers as POST", async () => {
  delete process.env.DATABASE_URL;
  const { OPTIONS, POST } = await import("../api/brain.js");
  const pre = await OPTIONS(new Request("https://x/api/brain", { method: "OPTIONS" }));
  assert.equal(pre.status, 204);
  assert.equal(await pre.text(), "");
  const post = await POST(new Request("https://x/api/brain", { method: "POST", body: JSON.stringify({ session: "cors1", text: "HELP" }) }));
  assert.equal(post.status, 200);
  for (const h of ["Access-Control-Allow-Origin", "Access-Control-Allow-Methods", "Access-Control-Allow-Headers"]) {
    assert.ok(pre.headers.get(h), h);
    assert.equal(pre.headers.get(h), post.headers.get(h), h);
  }
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(pre.headers.get("Access-Control-Allow-Methods"), /POST/);
  assert.match(pre.headers.get("Access-Control-Allow-Headers"), /Content-Type/);
});
