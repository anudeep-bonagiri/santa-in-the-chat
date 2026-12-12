import crypto from "node:crypto";

export function redact(text, names = []) {
  let t = String(text || "");
  t = t.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]");
  t = t.replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]");
  for (const n of names.filter((x) => x && x.length > 1).sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g"), "[name]");
  }
  return t;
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
