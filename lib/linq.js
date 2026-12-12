import crypto from "node:crypto";

const API = "https://api.linqapp.com/api/partner/v3";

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

async function call(path, body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12000);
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

export function sendToChat(chatId, a) { return call(`/chats/${chatId}/messages`, { message: messageBody(a) }); }
export function sendToHandle(handle, a) { return call(`/messages`, { to: [handle], message: messageBody(a) }); }

// Executes brain actions. Replies to the sender go back into the chat they wrote from.
// Each recipient's texts go out in order; different recipients go out in parallel.
export async function deliver(actions, inbound) {
  const queues = new Map();
  for (const a of actions) {
    const key = a.to || `chat:${a.chatId}`;
    if (!queues.has(key)) queues.set(key, []);
    queues.get(key).push(a);
  }
  const results = [];
  await Promise.all([...queues.values()].map(async (list) => {
    for (const a of list) {
      let r;
      if (!a.to) r = await sendToChat(a.chatId, a);
      else if (inbound && a.to === inbound.from && inbound.chatId && !inbound.isGroup) r = await sendToChat(inbound.chatId, a);
      else r = await sendToHandle(a.to, a);
      // Effects can fail on SMS/RCS lines; retry once without the effect.
      if (!r.ok && a.effect) r = a.to && !(inbound && a.to === inbound.from && !inbound.isGroup) ? await sendToHandle(a.to, { ...a, effect: null }) : await sendToChat(a.chatId || inbound.chatId, { ...a, effect: null });
      results.push({ to: a.to ? "handle" : "chat", ok: r.ok, status: r.status, error: r.ok ? undefined : r.error });
    }
  }));
  return results;
}
