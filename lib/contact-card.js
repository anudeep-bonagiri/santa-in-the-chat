// Santa's contact card: the name "Santa" and the 🎅 photo that iMessage offers to save for Santa's number.
// Linq calls this a Contact Card (iMessage Name and Photo Sharing). It is set up once per line
// (scripts/setup-contact-card.mjs or the Linq dashboard), then shared into each 1:1 chat.
import { shareContactCard, errorCode } from "./linq.js";
import { redact } from "./privacy.js";

export const DEFAULT_SITE = "https://santa-in-the-chat.vercel.app";
export const CARD_NAME = "Santa";
// Linq: share once a day per chat after the first outbound message. Calls within 24 h never show the
// prompt twice, and each chat allows at most one share every 5 minutes.
export const SHARE_EVERY_MS = 24 * 60 * 60 * 1000;

export const cardSharingOn = (env = process.env) => !/^(off|0|false|no)$/i.test(String(env.SANTA_CONTACT_CARD || "").trim());

// Shares Santa's card into the 1:1 chat a message came from, after Santa's replies went out.
// Returns what happened as a short word (for tests and logs). Never throws: a share is a nice-to-have.
//
// Retry policy, per chat: the time is claimed in the store before the call. It is kept when Linq answered
// (success, 429, or any other 4xx such as 404/2012 "no active card" or 403 "not iMessage"), so a missing
// card costs at most one call per chat per day, never a storm, and fixes itself the day after the card is
// set up. It is released on a timeout, network error or 5xx, so the next message in that chat tries again.
export async function maybeShareCard(store, inbound, results, { now = Date.now(), env = process.env, share = shareContactCard } = {}) {
  try {
    if (!cardSharingOn(env)) return "off";
    if (!inbound || inbound.isGroup) return "group";
    if (!inbound.chatId) return "no chat";
    // Linq needs an earlier outbound message in the chat, and Santa never shares where it stayed silent.
    if (!(results || []).some((r) => r && r.ok && r.chatId === inbound.chatId)) return "nothing sent";
    // Someone who just texted STOP gets "I won't text you again", not a contact card prompt.
    const u = await store.getUser(inbound.from);
    if (u && u.stopped) return "stopped";
    if (!(await store.claimCardShare(inbound.chatId, now, SHARE_EVERY_MS))) return "recent";

    const r = await share(inbound.chatId);
    if (r.ok) return "shared";
    const code = errorCode(r.error);
    console.error("linq share_contact_card failed", JSON.stringify({ status: r.status, code }));
    if (r.status === 0 || r.status >= 500) {
      await store.releaseCardShare(inbound.chatId);
      return "failed, will retry";
    }
    return "failed";
  } catch (e) {
    console.error("contact card share skipped", JSON.stringify({ error: redact(String((e && e.message) || e)).slice(0, 160) }));
    return "error";
  }
}

// ---- One-time setup (scripts/setup-contact-card.mjs) ----

// E.164, so "+1 (415) 294-7150" and "4152947150" both become "+14152947150".
export function e164(n) {
  const s = String(n || "").trim();
  const digits = s.replace(/\D/g, "");
  if (!digits) return null;
  const out = s.startsWith("+") ? "+" + digits : digits.length === 10 ? "+1" + digits : "+" + digits;
  return /^\+\d{8,15}$/.test(out) ? out : null;
}

export function cardImageUrl(env = process.env) {
  if (env.SANTA_CONTACT_IMAGE_URL) return env.SANTA_CONTACT_IMAGE_URL.trim();
  return (String(env.SITE_URL || "").trim().replace(/\/+$/, "") || DEFAULT_SITE) + "/santa-contact.png";
}

const cardPath = (phone) => `/contact_card?phone_number=${encodeURIComponent(phone)}`;
export const readCardRequest = (phone) => ({ method: "GET", path: cardPath(phone) });

// What to send, given the current card (null when Linq has none).
export function planCardSetup(existing, { phone, imageUrl, name = CARD_NAME }) {
  if (!existing) {
    return { action: "create", method: "POST", path: "/contact_card", body: { phone_number: phone, first_name: name, image_url: imageUrl } };
  }
  if (existing.first_name === name && existing.image_url === imageUrl && existing.is_active !== false) {
    return { action: "none" };
  }
  return { action: "update", method: "PATCH", path: cardPath(phone), body: { first_name: name, image_url: imageUrl } };
}

// Linq may wrap the card; accept { phone_number, ... } or { data: {...} } or { contact_card: {...} }.
const unwrap = (d) => (d && (d.contact_card || (d.data && d.data.phone_number ? d.data : null))) || d || null;

// Only the card's public fields are ever printed.
const showCard = (c) => (c ? { phone_number: c.phone_number, first_name: c.first_name, last_name: c.last_name ?? null, image_url: c.image_url, is_active: c.is_active } : null);

// Runs the setup. `request(method, path, body)` is lib/linq.js linqRequest in real use, a fake in tests.
// Dry run calls nothing and prints the requests it would make. Returns { ok, card?, plan?, requests? }.
export async function runCardSetup({ env = process.env, dryRun = false, request, log = console.log }) {
  const phone = e164(env.LINQ_NUMBER);
  if (!phone) return { ok: false, error: "LINQ_NUMBER is missing or not a phone number" };
  const imageUrl = cardImageUrl(env);
  if (!/^https:\/\//.test(imageUrl)) return { ok: false, error: `image URL must be https: ${imageUrl}` };

  if (dryRun) {
    const read = readCardRequest(phone);
    const requests = [read, planCardSetup(null, { phone, imageUrl }), planCardSetup({}, { phone, imageUrl })];
    log(`dry run: nothing is sent to Linq.`);
    log(`1. ${read.method} ${read.path}`);
    log(`2a. if there is no card (404): ${requests[1].method} ${requests[1].path} ${JSON.stringify(requests[1].body)}`);
    log(`2b. if a card exists: ${requests[2].method} ${requests[2].path} ${JSON.stringify(requests[2].body)} (skipped when it already matches)`);
    return { ok: true, dryRun: true, requests };
  }

  if (!env.LINQ_API_KEY) return { ok: false, error: "LINQ_API_KEY is missing" };
  const read = readCardRequest(phone);
  const got = await request(read.method, read.path);
  let existing = null;
  if (got.ok) existing = unwrap(got.data);
  else if (got.status !== 404) return { ok: false, error: `reading the card failed: status ${got.status}, code ${errorCode(got.error)}` };

  const plan = planCardSetup(existing, { phone, imageUrl });
  if (plan.action === "none") {
    log("The contact card is already set:");
    log(JSON.stringify(showCard(existing), null, 2));
    return { ok: true, plan, card: showCard(existing) };
  }
  log(`${plan.action === "create" ? "Creating" : "Updating"} the contact card: ${plan.method} ${plan.path}`);
  const r = await request(plan.method, plan.path, plan.body);
  if (!r.ok) {
    const code = errorCode(r.error);
    const hint = r.status === 403 ? " (contact cards work on iMessage lines only)" : r.status === 429 ? " (at most 3 creates/updates per 10 minutes, try later)" : "";
    return { ok: false, plan, error: `${plan.method} failed: status ${r.status}, code ${code}${hint}` };
  }
  const card = showCard(unwrap(r.data));
  log("Done. The contact card is now:");
  log(JSON.stringify(card, null, 2));
  return { ok: true, plan, card };
}
