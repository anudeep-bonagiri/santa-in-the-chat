import { handle } from "../lib/brain.js";
import { verifyWebhook, deliver } from "../lib/linq.js";
import { maybeShareCard } from "../lib/contact-card.js";
import { mirrorIn, mirrorOut, pingUser, redact } from "../lib/privacy.js";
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
  const eventId = evt.event_id || request.headers.get("webhook-id");
  // Every database step runs before any text goes out. If one fails, the event is un-marked and Linq
  // gets a 500, so its retry is handled again instead of being dropped as a duplicate.
  let store = null, marked = false, actions;
  try {
    store = await getStore();
    if (!(await store.firstSeen(eventId))) return json({ ok: true, duplicate: true });
    marked = true;
    actions = await handle(store, inbound, ctx());

    // Public mirror for judges: inbound shows only the command word, Santa's replies only their fixed wording.
    // Feedback notes always show as a placeholder. Group chatter Santa stayed quiet on is never mirrored.
    if (!inbound.isGroup || actions.length) {
      const kind = inbound.isGroup ? "group" : "direct";
      const inText = actions.some((a) => a.feedback) ? "FEEDBACK [note]" : mirrorIn(inbound.text);
      await store.addTurn({ source: "linq", dir: "in", kind, text: inText });
      for (const a of actions.filter((x) => x.to === inbound.from || (!x.to && x.chatId === inbound.chatId))) {
        await store.addTurn({ source: "linq", dir: "out", kind, text: mirrorOut(a.text) });
      }
    }
  } catch (e) {
    console.error("webhook failed, asking Linq to retry", JSON.stringify({ event: eventId, error: redact(String((e && e.message) || e)).slice(0, 300) }));
    if (marked) {
      try { await store.forgetSeen(eventId); } catch (e2) { console.error("webhook could not un-mark event", JSON.stringify({ event: eventId, error: redact(String((e2 && e2.message) || e2)).slice(0, 200) })); }
    }
    return json({ ok: false, error: "temporary error, please retry" }, 500);
  }

  // Santa sees every message in a group. Only people who actually talk to Santa count as users.
  const telemetry = !inbound.isGroup || actions.length ? pingUser(inbound.from) : null;
  // Sends are never retried by a 500: some texts may already be out. Failed sends are logged in deliver.
  const results = await deliver(actions, inbound);
  // After the replies are out: offer Santa's name and photo in this 1:1, at most once a day. Never throws.
  await maybeShareCard(store, inbound, results);
  await telemetry;
  return json({ ok: true, sent: results.length, failed: results.filter((r) => !r.ok).length, ms: Date.now() - t0 });
}

export async function GET() {
  return json({ ok: true, hint: "Linq posts message.received events here." });
}
