// Two stores with the same interface: in-memory (tests, local) and Postgres (live).
// Exchanges are JSON documents with a version number, so concurrent joins never lose an update.

import { redact, hashHandle } from "./privacy.js";

// Feedback never stores a raw phone number: the note is redacted and the handle is one-way hashed.
function feedbackRow(f) {
  return { at: f.at || new Date().toISOString(), handle: hashHandle(f.handle), code: f.code || null, text: redact(f.text).slice(0, 500) };
}

// Group sign-ups keep only the hashed handle, like feedback. The raw number to text later stays in the
// person's own user record (santa_users), which marks the sign-up with `signup`.
const isWebHash = (h) => String(h || "").startsWith("web:");

export function memoryStore() {
  const users = new Map(), chats = new Map(), exchanges = new Map(), turns = [], seen = new Set(), feedback = [], signups = new Map(), rates = new Map(), cards = new Map();
  const clone = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);
  return {
    async getUser(h) { return clone(users.get(h)); },
    async saveUser(u) { users.set(u.handle, clone(u)); },
    async getChat(chatId) { return clone(chats.get(chatId)); },
    async saveChat(c) { chats.set(c.chatId, clone(c)); },
    async getExchange(code) { return code ? clone(exchanges.get(code)) : null; },
    async getExchangeByChat(chatId) {
      for (const e of exchanges.values()) if (e.chatId === chatId) return clone(e);
      return null;
    },
    async createExchange(ex) {
      if (exchanges.has(ex.code)) throw new Error("code taken");
      exchanges.set(ex.code, clone({ ...ex, version: 1 }));
    },
    async updateExchange(code, mutate) {
      const e = clone(exchanges.get(code));
      if (!e) throw new Error("no exchange " + code);
      mutate(e); e.version = (e.version || 0) + 1;
      exchanges.set(code, clone(e));
      return clone(e);
    },
    async addTurn(t) { turns.push({ ...t, at: t.at || new Date().toISOString() }); },
    async recentTurns(n, source) { return turns.filter((t) => !source || t.source === source).slice(-n); },
    async firstSeen(id) { if (seen.has(id)) return false; seen.add(id); return true; },
    async forgetSeen(id) { seen.delete(id); },
    async saveFeedback(f) { feedback.push(feedbackRow(f)); },
    async listFeedback(n = 50) { return clone(feedback.slice(-n).reverse()); },
    // True when this is a new sign-up, false when the person was already signed up.
    async saveSignup(handle) {
      const h = hashHandle(handle);
      if (signups.has(h)) return false;
      signups.set(h, { at: new Date().toISOString(), handle: h });
      return true;
    },
    async removeSignup(handle) { signups.delete(hashHandle(handle)); },
    async countSignups() { return [...signups.keys()].filter((h) => !isWebHash(h)).length; },
    // Rate-limit counters, one per (already hashed) key and window start. Starting a new counter
    // sweeps out earlier windows.
    async bumpRate(key, windowStart) {
      const id = `${windowStart} ${key}`;
      if (!rates.has(id)) for (const [k, r] of rates) if (r.windowStart < windowStart) rates.delete(k);
      const r = rates.get(id) || { key, windowStart, count: 0 };
      r.count++;
      rates.set(id, r);
      return r.count;
    },
    async peekRate(key, windowStart) { return rates.get(`${windowStart} ${key}`)?.count || 0; },
    async listRates() { return [...rates.values()].map((r) => ({ key: r.key, window_start: new Date(r.windowStart).toISOString(), count: r.count })); },
    // Contact card shares, one record per chat id: { at } in ms. claimCardShare records `now` and returns
    // true only if the last share was at least `gapMs` ago; releaseCardShare undoes a claim.
    async claimCardShare(chatId, now, gapMs) {
      const c = cards.get(chatId);
      if (c && now - c.at < gapMs) return false;
      cards.set(chatId, { at: now });
      return true;
    },
    async releaseCardShare(chatId) { cards.delete(chatId); },
    async counts() { return { exchanges: exchanges.size, users: users.size }; },
  };
}

let _sql = null;
async function sqlClient() {
  if (_sql) return _sql;
  const { neon } = await import("@neondatabase/serverless");
  _sql = neon(process.env.DATABASE_URL);
  return _sql;
}

export async function migrate() {
  const sql = await sqlClient();
  await sql`create table if not exists santa_users (handle text primary key, data jsonb not null, updated_at timestamptz default now())`;
  await sql`create table if not exists santa_exchanges (code text primary key, chat_id text, data jsonb not null, version int not null default 1, updated_at timestamptz default now())`;
  await sql`create index if not exists santa_exchanges_chat on santa_exchanges (chat_id)`;
  await sql`create table if not exists santa_turns (id bigserial primary key, at timestamptz default now(), source text not null, dir text not null, kind text not null, text text not null)`;
  await sql`create table if not exists santa_seen (id text primary key, at timestamptz default now())`;
  await sql`create table if not exists santa_feedback (id serial primary key, at timestamptz default now(), handle text, code text, text text)`;
  await sql`create table if not exists santa_signups (id serial primary key, at timestamptz default now(), handle text not null unique)`;
  await sql`create table if not exists santa_rate (key text not null, window_start timestamptz not null, count int not null default 0, primary key (key, window_start))`;
}

export async function pgStore() {
  const sql = await sqlClient();
  return {
    async getUser(h) {
      const r = await sql`select data from santa_users where handle = ${h}`;
      return r[0] ? r[0].data : null;
    },
    async saveUser(u) {
      await sql`insert into santa_users (handle, data) values (${u.handle}, ${JSON.stringify(u)}::jsonb)
                on conflict (handle) do update set data = excluded.data, updated_at = now()`;
    },
    // Group chat settings (like a STOP mute) live in santa_users under a "chat:" key. Handles never start with it.
    async getChat(chatId) {
      const r = await sql`select data from santa_users where handle = ${"chat:" + chatId}`;
      return r[0] ? r[0].data : null;
    },
    async saveChat(c) {
      await sql`insert into santa_users (handle, data) values (${"chat:" + c.chatId}, ${JSON.stringify(c)}::jsonb)
                on conflict (handle) do update set data = excluded.data, updated_at = now()`;
    },
    async getExchange(code) {
      if (!code) return null;
      const r = await sql`select data, version from santa_exchanges where code = ${code}`;
      return r[0] ? { ...r[0].data, version: r[0].version } : null;
    },
    async getExchangeByChat(chatId) {
      const r = await sql`select data, version from santa_exchanges where chat_id = ${chatId} order by updated_at desc limit 1`;
      return r[0] ? { ...r[0].data, version: r[0].version } : null;
    },
    async createExchange(ex) {
      const doc = { ...ex, version: 1 };
      await sql`insert into santa_exchanges (code, chat_id, data, version) values (${ex.code}, ${ex.chatId || null}, ${JSON.stringify(doc)}::jsonb, 1)`;
    },
    async updateExchange(code, mutate) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const r = await sql`select data, version from santa_exchanges where code = ${code}`;
        if (!r[0]) throw new Error("no exchange " + code);
        const v = r[0].version;
        const e = { ...r[0].data, version: v };
        mutate(e);
        e.version = v + 1;
        const w = await sql`update santa_exchanges set data = ${JSON.stringify(e)}::jsonb, version = ${v + 1}, chat_id = ${e.chatId || null}, updated_at = now()
                            where code = ${code} and version = ${v} returning code`;
        if (w.length) return e;
      }
      throw new Error("busy, try again");
    },
    async addTurn(t) {
      await sql`insert into santa_turns (source, dir, kind, text) values (${t.source}, ${t.dir}, ${t.kind}, ${t.text})`;
    },
    async recentTurns(n, source) {
      const r = source
        ? await sql`select at, source, dir, kind, text from santa_turns where source = ${source} order by id desc limit ${n}`
        : await sql`select at, source, dir, kind, text from santa_turns order by id desc limit ${n}`;
      return r.reverse();
    },
    async firstSeen(id) {
      const r = await sql`insert into santa_seen (id) values (${id}) on conflict do nothing returning id`;
      return r.length > 0;
    },
    // Undoes firstSeen when handling failed, so Linq's retry of the same event is handled again.
    async forgetSeen(id) {
      await sql`delete from santa_seen where id = ${id}`;
    },
    async saveFeedback(f) {
      const row = feedbackRow(f);
      await sql`insert into santa_feedback (at, handle, code, text) values (${row.at}, ${row.handle}, ${row.code}, ${row.text})`;
    },
    async listFeedback(n = 50) {
      return sql`select at, handle, code, text from santa_feedback order by id desc limit ${n}`;
    },
    async saveSignup(handle) {
      const r = await sql`insert into santa_signups (handle) values (${hashHandle(handle)}) on conflict (handle) do nothing returning id`;
      return r.length > 0;
    },
    async removeSignup(handle) {
      await sql`delete from santa_signups where handle = ${hashHandle(handle)}`;
    },
    async countSignups() {
      const r = await sql`select count(*)::int as n from santa_signups where handle not like 'web:%'`;
      return r[0].n;
    },
    // Rate-limit counters. The upsert is one statement, so concurrent requests never lose a count.
    // About one bump in 20 also deletes earlier windows; a failed cleanup never fails the request.
    async bumpRate(key, windowStart) {
      const ws = new Date(windowStart).toISOString();
      const r = await sql`insert into santa_rate (key, window_start, count) values (${key}, ${ws}, 1)
                          on conflict (key, window_start) do update set count = santa_rate.count + 1 returning count`;
      if (Math.random() < 0.05) {
        try { await sql`delete from santa_rate where window_start < ${ws}`; } catch {}
      }
      return r[0].count;
    },
    async peekRate(key, windowStart) {
      const r = await sql`select count from santa_rate where key = ${key} and window_start = ${new Date(windowStart).toISOString()}`;
      return r[0] ? r[0].count : 0;
    },
    async listRates() {
      return sql`select key, window_start, count from santa_rate order by window_start, key`;
    },
    // Contact card shares live in santa_users under a "card:" key (handles never start with it), keyed by
    // chat id, so no phone number is stored. The claim is one conditional upsert: of two webhooks for the
    // same chat at once, only one wins. Releasing deletes the row, which is the same as an expired claim.
    async claimCardShare(chatId, now, gapMs) {
      const r = await sql`insert into santa_users (handle, data) values (${"card:" + chatId}, ${JSON.stringify({ at: now })}::jsonb)
                          on conflict (handle) do update set data = excluded.data, updated_at = now()
                          where coalesce((santa_users.data->>'at')::bigint, 0) <= ${now - gapMs}
                          returning handle`;
      return r.length > 0;
    },
    async releaseCardShare(chatId) {
      await sql`delete from santa_users where handle = ${"card:" + chatId}`;
    },
    async counts() {
      const a = await sql`select count(*)::int as n from santa_exchanges where code not like 'web:%'`;
      return { exchanges: a[0].n };
    },
  };
}

// Namespaced view for the web tester, so web play never mixes with real texts.
// "web:" contains a colon, which a texted code can never match.
export function nsStore(inner, pfx = "web:") {
  const add = (c) => (c ? pfx + c : c);
  const strip = (e) => (e ? { ...e, code: e.code.startsWith(pfx) ? e.code.slice(pfx.length) : e.code } : e);
  return {
    getUser: (h) => inner.getUser(h),
    saveUser: (u) => inner.saveUser({ ...u, current: u.current }),
    getChat: (chatId) => inner.getChat(chatId),
    saveChat: (c) => inner.saveChat(c),
    async getExchange(code) { return strip(await inner.getExchange(add(code))); },
    async getExchangeByChat(chatId) { return strip(await inner.getExchangeByChat(chatId)); },
    createExchange: (ex) => inner.createExchange({ ...ex, code: add(ex.code) }),
    async updateExchange(code, mutate) {
      return strip(await inner.updateExchange(add(code), (e) => { const real = e.code; e.code = real.slice(pfx.length); mutate(e); e.code = real; }));
    },
    addTurn: (t) => inner.addTurn(t),
    recentTurns: (n, s) => inner.recentTurns(n, s),
    firstSeen: (id) => inner.firstSeen(id),
    forgetSeen: (id) => inner.forgetSeen(id),
    saveFeedback: (f) => inner.saveFeedback({ ...f, handle: String(f.handle || "").startsWith(pfx) ? f.handle : pfx + f.handle, code: add(f.code) }),
    listFeedback: (n) => inner.listFeedback(n),
    saveSignup: (h) => inner.saveSignup(String(h || "").startsWith(pfx) ? h : pfx + h),
    removeSignup: (h) => inner.removeSignup(String(h || "").startsWith(pfx) ? h : pfx + h),
    countSignups: () => inner.countSignups(),
    claimCardShare: (chatId, now, gapMs) => inner.claimCardShare(chatId, now, gapMs),
    releaseCardShare: (chatId) => inner.releaseCardShare(chatId),
    counts: () => inner.counts(),
  };
}
