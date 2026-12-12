import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { verifyWebhook } from "../lib/linq.js";
import { redact } from "../lib/privacy.js";
import { memoryStore, nsStore } from "../lib/store.js";
import { handle } from "../lib/brain.js";

const secret = "whsec_" + Buffer.from("test-secret-bytes-1234567890abcd").toString("base64");
function sign(id, ts, body) {
  const key = Buffer.from(secret.slice(6), "base64");
  return "v1," + crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
}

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
