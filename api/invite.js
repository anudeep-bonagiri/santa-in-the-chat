import { getStore, json } from "../lib/runtime.js";
import { hashIp } from "../lib/privacy.js";

// Join codes have only about 72,000 values, so lookups are rate limited per client: 30 per 10 minutes,
// and 10 per 10 minutes of codes that don't exist. Once a client hits the miss limit, every lookup gets
// 429 until the window ends, so the 429 itself never tells a real code from a guess. Real codes never
// count as misses, so a family opening a real invite stays far below both limits.
const WINDOW_MS = 10 * 60 * 1000, MAX_LOOKUPS = 30, MAX_MISSES = 10;

// Clients are counted by a 16-hex HMAC of the first x-forwarded-for address (else x-real-ip), never the raw IP.
function clientId(request) {
  const h = request.headers;
  return hashIp((h.get("x-forwarded-for") || "").split(",")[0].trim() || (h.get("x-real-ip") || "").trim() || "unknown");
}

// Invite preview for /j/CODE: GET /api/invite?code=ELF-1234.
// Returns only what the forwarded invite already says (name, budget, date) plus how many have joined.
// Never member names, numbers or wishlists. Unknown, drawn or malformed codes all get {ok:false}.
export async function GET(request) {
  const raw = (new URL(request.url).searchParams.get("code") || "").toUpperCase().trim();
  const m = raw.match(/^([A-Z]{3,5})[\s-]?(\d{4})$/);
  if (!m) return json({ ok: false });
  const now = Date.now(), win = now - (now % WINDOW_MS), who = clientId(request);
  let ex;
  try {
    const store = await getStore();
    const [lookups, misses] = await Promise.all([store.bumpRate(`invite:${who}`, win), store.peekRate(`miss:${who}`, win)]);
    if (lookups > MAX_LOOKUPS || misses >= MAX_MISSES) {
      return json({ ok: false, error: "Too many lookups. Try again in a few minutes." }, 429,
        { "Retry-After": String(Math.ceil((win + WINDOW_MS - now) / 1000)) });
    }
    ex = await store.getExchange(`${m[1]}-${m[2]}`);
    if (!ex) await store.bumpRate(`miss:${who}`, win);
  } catch {
    return json({ ok: false }, 503);
  }
  if (!ex || ex.status !== "open") return json({ ok: false });
  return json({
    ok: true,
    name: String(ex.name || "").slice(0, 80),
    budget: Number.isFinite(ex.budget) ? ex.budget : null,
    date: ex.date && ex.date.label ? String(ex.date.label) : null,
    count: Array.isArray(ex.members) ? ex.members.length : 0,
  });
}
