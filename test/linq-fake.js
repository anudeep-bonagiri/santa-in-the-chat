// Signed fake Linq webhooks for tests. Linq sends are stubbed and recorded, nothing leaves the test.
import crypto from "node:crypto";

export const secret = "whsec_" + Buffer.from("test-secret-bytes-1234567890abcd").toString("base64");

export function sign(id, ts, body) {
  const key = Buffer.from(secret.slice(6), "base64");
  return "v1," + crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
}

const API = "https://api.linqapp.com/api/partner/v3";
let eventN = 0;

// Posts a signed message.received event (webhook_version 2026-02-03 shape) to api/webhook.js.
// Returns the response and every send Santa made: { chatId } for POST /chats/{id}/messages, { to } for POST /messages.
export async function postInbound({ text, from = "+12105550134", chatId = "chat-" + from, isGroup = false, mentions = null }) {
  const { POST } = await import("../api/webhook.js");
  const realFetch = globalThis.fetch, prevSecret = process.env.LINQ_WEBHOOK_SECRET;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith(API)) {
      const path = u.slice(API.length), body = JSON.parse(init.body);
      const chat = path.match(/^\/chats\/([^/]+)\/messages$/);
      sent.push({ path, chatId: chat ? decodeURIComponent(chat[1]) : null, to: body.to ? body.to.join(",") : null, text: body.message.parts[0].value, effect: body.message.effect || null });
    }
    return new Response("{}", { status: 200 });
  };
  process.env.LINQ_WEBHOOK_SECRET = secret;
  try {
    const id = `evt_t_${++eventN}_${Date.now()}`;
    const part = { type: "text", value: text, mentions };
    const body = JSON.stringify({ event_type: "message.received", event_id: id, data: {
      direction: "inbound", sender_handle: { handle: from, is_me: false }, chat: { id: chatId, is_group: isGroup },
      parts: [part],
    } });
    const ts = Math.floor(Date.now() / 1000);
    const res = await POST(new Request("https://x/api/webhook", { method: "POST", body,
      headers: { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": sign(id, ts, body) } }));
    return { res, sent };
  } finally {
    globalThis.fetch = realFetch;
    if (prevSecret === undefined) delete process.env.LINQ_WEBHOOK_SECRET; else process.env.LINQ_WEBHOOK_SECRET = prevSecret;
  }
}
