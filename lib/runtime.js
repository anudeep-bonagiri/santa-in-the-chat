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

// Every JSON response, and the OPTIONS preflight, carry the same CORS headers.
export const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };

export const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS, ...headers } });

export const preflight = () => new Response(null, { status: 204, headers: { ...CORS, "Access-Control-Max-Age": "86400" } });
