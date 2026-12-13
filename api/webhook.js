import { handle } from "../lib/brain.js";
import { verifyWebhook, deliver } from "../lib/linq.js";
import { redact, pingUser } from "../lib/privacy.js";
import { getStore, ctx, json } from "../lib/runtime.js";

export const maxDuration = 60;

// The message text. An @mention of Santa's own line is cut out, so "@Santa who's in" reads as "who's in".
// Mention ranges are UTF-16 offsets, the same units as JS string indexes.
function readParts(parts) {
  const texts = (parts || []).filter((p) => p && p.type === "text" && typeof p.value === "string");
  let mentioned = false;
  const stripped = texts.map((p) => {
    let v = p.value;
    const mine = (Array.isArray(p.mentions) ? p.mentions : [])
      .filter((m) => m && m.is_me && Array.isArray(m.range) && Number.isInteger(m.range[0]) && Number.isInteger(m.range[1]) && m.range[0] >= 0 && m.range[0] < m.range[1] && m.range[1] <= v.length)
      .sort((a, b) => b.range[0] - a.range[0]);
    for (const m of mine) { mentioned = true; v = v.slice(0, m.range[0]) + v.slice(m.range[1]); }
    return v;
  }).join(" ").trim();
  // A bare "@Santa" keeps its text, so Santa can answer it.
  return { text: stripped || texts.map((p) => p.value).join(" ").trim(), mentioned };
}

export async function POST(request) {
  const raw = await request.text();
  const v = verifyWebhook(request.headers, raw, process.env.LINQ_WEBHOOK_SECRET);
  if (!v.ok) return json({ ok: false, error: v.why }, 401);

  let evt;
  try { evt = JSON.parse(raw); } catch { return json({ ok: false, error: "bad json" }, 400); }
  if (evt.event_type !== "message.received") return json({ ok: true, ignored: evt.event_type });

  const d = evt.data || {};
  if (d.direction && d.direction !== "inbound") return json({ ok: true, ignored: "outbound" });
  if (d.sender_handle && d.sender_handle.is_me) return json({ ok: true, ignored: "echo" });

  const store = await getStore();
  if (!(await store.firstSeen(evt.event_id || request.headers.get("webhook-id")))) return json({ ok: true, duplicate: true });

  const { text, mentioned } = readParts(d.parts);
  const inbound = {
    from: d.sender_handle && d.sender_handle.handle,
    chatId: d.chat && d.chat.id,
    isGroup: !!(d.chat && d.chat.is_group),
    mentioned,
    text,
  };
  if (!inbound.from || !inbound.text) return json({ ok: true, ignored: "no text" });

  const t0 = Date.now();
  // Santa sees every message in a group. Only people who actually talk to Santa count as users.
  let telemetry = inbound.isGroup ? null : pingUser(inbound.from);
  const actions = await handle(store, inbound, ctx());
  const results = await deliver(actions, inbound);
  if (inbound.isGroup && actions.length) telemetry = pingUser(inbound.from);

  // Redacted mirror for judges: phone numbers, emails and member names removed.
  // Feedback notes are for the team only, so the public mirror shows a placeholder instead.
  // Group chatter Santa stayed quiet on is never mirrored: it's a private conversation.
  if (!inbound.isGroup || actions.length) {
    const user = await store.getUser(inbound.from);
    const ex = user && user.current ? await store.getExchange(user.current) : null;
    const chatEx = inbound.isGroup ? await store.getExchangeByChat(inbound.chatId) : null;
    // Full and first names, since group replies list first names.
    const names = [...new Set([ex, chatEx].filter(Boolean).flatMap((e) => e.members.flatMap((m) => [m.name, m.name.split(" ")[0]])))];
    // The exchange name, including one just typed during NEW setup, shows as [group].
    const groups = [ex && ex.name, chatEx && chatEx.name, user && user.draft && user.draft.name];
    const kind = inbound.isGroup ? "group" : "direct";
    const inText = actions.some((a) => a.feedback) ? "FEEDBACK [note]" : redact(inbound.text, names, { groups });
    await store.addTurn({ source: "linq", dir: "in", kind, text: inText });
    for (const a of actions.filter((x) => x.to === inbound.from || (!x.to && x.chatId === inbound.chatId))) {
      await store.addTurn({ source: "linq", dir: "out", kind, text: redact(a.text, names, { groups, quoted: true }) });
    }
  }
  await telemetry;
  return json({ ok: true, sent: results.length, failed: results.filter((r) => !r.ok).length, ms: Date.now() - t0 });
}

export async function GET() {
  return json({ ok: true, hint: "Linq posts message.received events here." });
}
