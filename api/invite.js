import { getStore, json } from "../lib/runtime.js";

// Invite preview for /j/CODE: GET /api/invite?code=ELF-1234.
// Returns only what the forwarded invite already says (name, budget, date) plus how many have joined.
// Never member names, numbers or wishlists. Unknown, drawn or malformed codes all get {ok:false}.
export async function GET(request) {
  const raw = (new URL(request.url).searchParams.get("code") || "").toUpperCase().trim();
  const m = raw.match(/^([A-Z]{3,5})[\s-]?(\d{4})$/);
  if (!m) return json({ ok: false });
  let ex;
  try {
    ex = await (await getStore()).getExchange(`${m[1]}-${m[2]}`);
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
