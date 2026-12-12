import crypto from "node:crypto";
import { getStore, json } from "../lib/runtime.js";

// Team-only read of real user feedback: GET /api/feedback?key=FEEDBACK_KEY.
// Notes were redacted before saving, and hashed handles never leave the server.
function keyMatches(given, want) {
  const a = crypto.createHash("sha256").update(String(given)).digest();
  const b = crypto.createHash("sha256").update(String(want)).digest();
  return crypto.timingSafeEqual(a, b);
}

export async function GET(request) {
  const want = (process.env.FEEDBACK_KEY || "").trim();
  const given = new URL(request.url).searchParams.get("key") || "";
  if (!want || !keyMatches(given, want)) return json({ ok: false, error: "unauthorized" }, 401);
  const store = await getStore();
  const rows = await store.listFeedback(50);
  const items = rows.map((r) => ({ at: r.at, code: r.code, text: r.text, source: String(r.handle || "").startsWith("web:") ? "web" : "linq" }));
  return json({ ok: true, count: items.length, items });
}
