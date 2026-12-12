import { getStore, json } from "../lib/runtime.js";

export async function GET() {
  let db = "memory";
  try {
    const s = await getStore();
    if (process.env.DATABASE_URL) { await s.counts(); db = "ok"; }
  } catch (e) { db = "error"; }
  return json({
    ok: true,
    service: "santa-in-the-chat",
    number: process.env.LINQ_NUMBER || null,
    linq: !!process.env.LINQ_API_KEY && !!process.env.LINQ_WEBHOOK_SECRET,
    db,
    time: new Date().toISOString(),
  });
}
