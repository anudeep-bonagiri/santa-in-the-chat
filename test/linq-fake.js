// Signed fake Linq webhooks for tests. Linq sends are stubbed and recorded, nothing leaves the test.
import crypto from "node:crypto";

export const secret = "whsec_" + Buffer.from("test-secret-bytes-1234567890abcd").toString("base64");

export function sign(id, ts, body) {
  const key = Buffer.from(secret.slice(6), "base64");
  return "v1," + crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
}

const API = "https://api.linqapp.com/api/partner/v3";
let eventN = 0;

// Reads one Linq API call the way the tests compare them.
export function readSend(url, init) {
  const path = String(url).slice(API.length), body = JSON.parse(init.body);
  const chat = path.match(/^\/chats\/([^/]+)\/messages$/);
  return { path, chatId: chat ? decodeURIComponent(chat[1]) : null, to: body.to ? body.to.join(",") : null, text: body.message.parts[0].value, effect: body.message.effect || null };
}

// Swaps globalThis.fetch for a Linq stub while fn runs. respond(send, init) may return a Response
// (default 200 {}), or a promise that never settles to simulate a hang until the abort signal fires.
export async function withFakeLinq(fn, respond = null) {
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith(API)) return new Response("{}", { status: 200 });
    const s = readSend(url, init);
    sent.push(s);
    const r = respond ? respond(s, init) : null;
    return r ? await r : new Response("{}", { status: 200 });
  };
  try { return { value: await fn(), sent }; } finally { globalThis.fetch = realFetch; }
}

// A fetch response that never comes: rejects only when the caller's AbortController fires.
export const hang = (init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("This operation was aborted"))));

// Posts a signed message.received event (webhook_version 2026-02-03 shape) to api/webhook.js.
// Returns the response and every send Santa made: { chatId } for POST /chats/{id}/messages, { to } for POST /messages.
// eventId repeats a delivery (Linq retries keep the id). respond fakes Linq's answer to each send.
export async function postInbound({ text, from = "+12105550134", chatId = "chat-" + from, isGroup = false, mentions = null, eventId = null, respond = null }) {
  const { POST } = await import("../api/webhook.js");
  const prevSecret = process.env.LINQ_WEBHOOK_SECRET;
  process.env.LINQ_WEBHOOK_SECRET = secret;
  try {
    const id = eventId || `evt_t_${++eventN}_${Date.now()}`;
    const part = { type: "text", value: text, mentions };
    const body = JSON.stringify({ event_type: "message.received", event_id: id, data: {
      direction: "inbound", sender_handle: { handle: from, is_me: false }, chat: { id: chatId, is_group: isGroup },
      parts: [part],
    } });
    const ts = Math.floor(Date.now() / 1000);
    const { value: res, sent } = await withFakeLinq(() => POST(new Request("https://x/api/webhook", { method: "POST", body,
      headers: { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": sign(id, ts, body) } })), respond);
    return { res, sent };
  } finally {
    if (prevSecret === undefined) delete process.env.LINQ_WEBHOOK_SECRET; else process.env.LINQ_WEBHOOK_SECRET = prevSecret;
  }
}
