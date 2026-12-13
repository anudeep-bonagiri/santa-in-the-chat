import crypto from "node:crypto";
import { hashHandle, redact } from "./privacy.js";

const API = "https://api.linqapp.com/api/partner/v3";

// Each Linq call gives up after 5 s. Texts to one recipient go out in order and different recipients
// go in parallel, so the slowest queue sets the time. The worst case is DRAW for 10 people: the
// organizer's queue is their giftee (with an effect), the ASK tip and the draw confirmation (with an
// effect), so at most 5 calls in a row with the effect retries: 25 s, well under Vercel's 60 s.
export const LINQ_TIMEOUT_MS = 5000;

// Standard Webhooks: signed content is "{id}.{timestamp}.{body}", key is the base64 after "whsec_".
export function verifyWebhook(headers, rawBody, secret, nowSec = Math.floor(Date.now() / 1000)) {
  const id = headers.get("webhook-id"), ts = headers.get("webhook-timestamp"), sig = headers.get("webhook-signature");
  if (!id || !ts || !sig || !secret) return { ok: false, why: "missing headers or secret" };
  const t = parseInt(ts, 10);
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300) return { ok: false, why: "timestamp outside 300s window" };
  const key = Buffer.from(secret.startsWith("whsec_") ? secret.slice(6) : secret, "base64");
  const expected = crypto.createHmac("sha256", key).update(`${id}.${ts}.${rawBody}`).digest();
  const match = sig.split(" ").some((part) => {
    const [ver, b64] = part.split(",");
    if (ver !== "v1" || !b64) return false;
    const got = Buffer.from(b64, "base64");
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
  return match ? { ok: true, id } : { ok: false, why: "bad signature" };
}

async function call(path, body, timeoutMs = LINQ_TIMEOUT_MS) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(API + path, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.LINQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const txt = await r.text();
    if (!r.ok) return { ok: false, status: r.status, error: txt.slice(0, 300) };
    return { ok: true, data: txt ? JSON.parse(txt) : null };
  } catch (e) {
    return { ok: false, status: 0, error: String(e && e.message) };
  } finally { clearTimeout(timer); }
}

function messageBody(a) {
  const m = { parts: [{ type: "text", value: a.text }] };
  if (a.effect) m.effect = a.effect;
  return m;
}

export function sendToChat(chatId, a, timeoutMs) { return call(`/chats/${chatId}/messages`, { message: messageBody(a) }, timeoutMs); }
export function sendToHandle(handle, a, timeoutMs) { return call(`/messages`, { to: [handle], message: messageBody(a) }, timeoutMs); }

// Linq error bodies look like { error: { status, code, message } }. Only the numeric code is kept for logs.
function errorCode(error) {
  try { const e = JSON.parse(error); return (e && e.error && e.error.code) || (e && e.code) || null; } catch { return null; }
}

// A failed send is logged with its status and a one-way hash of the recipient, never the raw number.
function logFailure(dest, a, r) {
  console.error("linq send failed", JSON.stringify({
    status: r.status, code: errorCode(r.error), to: hashHandle(dest.chatId ? `chat:${dest.chatId}` : dest.handle),
    kind: dest.chatId ? "chat" : "handle", effect: a.effect ? a.effect.name : null, error: redact(r.error || "").slice(0, 160),
  }));
}

// Where one brain action goes. Group posts (chatId, no `to`) and replies in the chat the message came from
// go to that chat id, so a reply to a group message lands in the group, never in a 1:1 with the sender.
// A text to another person goes to their 1:1 by handle.
export function route(a, inbound) {
  if (a.chatId && (!a.to || (inbound && a.chatId === inbound.chatId))) return { chatId: a.chatId };
  if (inbound && a.to === inbound.from && inbound.chatId && !inbound.isGroup) return { chatId: inbound.chatId };
  return { handle: a.to };
}

// Executes brain actions. Each destination's texts go out in order; different destinations go out in parallel.
export async function deliver(actions, inbound, { timeoutMs = LINQ_TIMEOUT_MS } = {}) {
  const queues = new Map();
  for (const a of actions) {
    const dest = route(a, inbound);
    const key = dest.chatId ? `chat:${dest.chatId}` : dest.handle;
    if (!queues.has(key)) queues.set(key, { dest, list: [] });
    queues.get(key).list.push(a);
  }
  const results = [];
  await Promise.all([...queues.values()].map(async ({ dest, list }) => {
    const send = (a) => (dest.chatId ? sendToChat(dest.chatId, a, timeoutMs) : sendToHandle(dest.handle, a, timeoutMs));
    for (const a of list) {
      let r = await send(a);
      // Effects can fail on SMS/RCS lines; retry once without the effect.
      if (!r.ok && a.effect) { logFailure(dest, a, r); r = await send({ ...a, effect: null }); }
      if (!r.ok) logFailure(dest, { ...a, effect: null }, r);
      results.push({ to: dest.chatId ? "chat" : "handle", ok: r.ok, status: r.status, error: r.ok ? undefined : r.error });
    }
  }));
  return results;
}
