import { memoryStore, pgStore, migrate } from "./store.js";

let storePromise = null;
export function getStore() {
  if (!storePromise) {
    storePromise = (async () => {
      if (!process.env.DATABASE_URL) return memoryStore();
      await migrate();
      return pgStore();
    })().catch((e) => { storePromise = null; throw e; });
  }
  return storePromise;
}

export function ctx(extra = {}) {
  return {
    siteUrl: (process.env.SITE_URL || "").replace(/\/$/, "") || null,
    number: process.env.LINQ_NUMBER || null,
    ...extra,
  };
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" } });
