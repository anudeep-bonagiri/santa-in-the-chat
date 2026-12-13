import { handle } from "../lib/brain.js";
import { nsStore } from "../lib/store.js";
import { mirrorIn, mirrorOut } from "../lib/privacy.js";
import { getStore, ctx, json, preflight } from "../lib/runtime.js";

// CORS preflight for the web tester when it's called from another origin.
export function OPTIONS() { return preflight(); }

// Web tester for judges without an iPhone. Same brain, separate namespace, nothing is texted.
// Body: { session: "abc123", as: "you" | "mom" | "sam" | any short id, text: "START" }
export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return json({ ok: false, error: "send JSON" }, 400); }
  const session = String(body.session || "demo").replace(/[^a-z0-9]/gi, "").slice(0, 24) || "demo";
  const persona = String(body.as || "you").replace(/[^a-z0-9]/gi, "").slice(0, 16).toLowerCase() || "you";
  const text = String(body.text || "").slice(0, 400);
  if (!text.trim()) return json({ ok: false, error: "text is empty" }, 400);

  const store = nsStore(await getStore());
  const me = `web:${session}:${persona}`;
  const t0 = Date.now();
  const actions = await handle(store, { from: me, chatId: `webchat:${session}:${persona}`, isGroup: false, text }, ctx({ number: process.env.LINQ_NUMBER || "+1 (Santa)" }));
  const label = (h) => (h && h.startsWith(`web:${session}:`) ? h.split(":")[2] : h ? "other" : "group");
  const replies = actions.map((a) => ({ to: a.to ? label(a.to) : "group", text: a.text, effect: a.effect ? a.effect.name : null }));

  // Feedback notes save through nsStore with a "web:" handle; the public mirror only shows a placeholder.
  await store.addTurn({ source: "web", dir: "in", kind: "web", text: actions.some((a) => a.feedback) ? "FEEDBACK [note]" : mirrorIn(text) });
  for (const r of replies.filter((r) => r.to === persona)) await store.addTurn({ source: "web", dir: "out", kind: "web", text: mirrorOut(r.text) });
  return json({ ok: true, as: persona, ms: Date.now() - t0, replies });
}
