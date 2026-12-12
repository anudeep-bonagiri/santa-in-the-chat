import crypto from "node:crypto";

// Santa's own Linq number is public on the website, so the mirror keeps it. Read per call so tests can set it.
function ownNumber() {
  const d = String(process.env.LINQ_NUMBER || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

// Join codes are one of these words plus 4 digits. lib/brain.js builds codes from this same list.
export const CODE_WORDS = ["ELF", "SNOW", "HOLLY", "COCOA", "MINT", "STAR", "BELL", "PINE"];
const CODE_RE = new RegExp(`\\b(?:${CODE_WORDS.join("|")})[\\s-]?\\d{4}\\b`, "gi");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Hides emails, phone numbers (except Santa's own), join codes and /j/ links, member names and exchange names,
// so nobody reading the mirror can join a stranger's exchange.
// opts.groups: exchange names to hide anywhere. opts.quoted: for Santa's own replies, which always put the
// exchange name in double quotes, hide any quoted span of 1 to 40 chars.
export function redact(text, names = [], opts = {}) {
  let t = String(text || "");
  const own = ownNumber();
  t = t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]");
  t = t.replace(/\/j\/[^\s"'<>]*[^\s"'<>.,!?;:)]/g, "/j/[code]");
  t = t.replace(CODE_RE, "[code]");
  t = t.replace(/\+?\d[\d\s().-]{7,}\d/g, (m) => {
    const d = m.replace(/\D/g, "");
    return own && (d === own || d === "1" + own) ? m : "[phone]";
  });
  const groups = (opts.groups || []).map((g) => String(g || "").trim()).filter((g) => g.length > 1);
  for (const g of groups.sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(g)}(?![\\p{L}\\p{N}])`, "giu"), "[group]");
  }
  for (const n of names.filter((x) => x && x.length > 1).sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`\\b${esc(n)}\\b`, "g"), "[name]");
  }
  if (opts.quoted) t = t.replace(/"([^"\n]{1,40})"/g, (m, inner) => (/^\[[a-z]+\]$/.test(inner) ? m : `"[group]"`));
  return t;
}

// One-way id for stored feedback: HMAC-SHA256 with MS_INGEST_KEY when set, else SHA-256, 16 hex.
// Web tester handles keep a "web:" prefix so their notes can be told apart from real texts.
export function hashHandle(handle) {
  const h = String(handle || "");
  if (!h) return null;
  const key = (process.env.MS_INGEST_KEY || "").trim();
  const digest = (key ? crypto.createHmac("sha256", key) : crypto.createHash("sha256")).update(h).digest("hex").slice(0, 16);
  return h.startsWith("web:") ? `web:${digest}` : digest;
}

// Merry Shipmas user counting: HMAC of "{project}:linq:{sender}", raw numbers never leave the server.
export async function pingUser(sender) {
  const project = (process.env.MS_PROJECT_ID || "").trim(), key = (process.env.MS_INGEST_KEY || "").trim();
  if (!project || !key || !sender) return { skipped: true };
  const digest = crypto.createHmac("sha256", key).update(`${project}:linq:${sender}`).digest("hex");
  const body = JSON.stringify({ project_id: project, channel: "linq", hashed_person_id: `u_${digest.slice(0, 24)}` });
  try {
    const r = await Promise.race([
      fetch(process.env.MS_USERS_ENDPOINT || "https://app.merryshipmas.com/api/v1/public/users", {
        method: "POST", headers: { "Content-Type": "application/json", "X-MS-Ingest-Key": key }, body,
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2500)),
    ]);
    return { status: r.status };
  } catch (e) { return { error: String(e.message) }; }
}
