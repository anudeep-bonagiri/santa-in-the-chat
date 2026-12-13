// Santa in the Chat: the conversation brain.
// Pure logic over a store. Takes one inbound text, returns the texts to send.
// No network calls here, so the same code runs behind Linq, the web tester and the tests.

import { redact, CODE_WORDS, SIGNUP_RE } from "./privacy.js";
import { readIntent, COMMANDS } from "./intent.js";

export function normalizeCode(raw) {
  const m = String(raw || "").toUpperCase().match(/\b([A-Z]{3,5})[\s-]?(\d{4})\b/);
  return m ? `${m[1]}-${m[2]}` : null;
}

function newCode(rand) {
  const w = CODE_WORDS[Math.floor(rand() * CODE_WORDS.length)];
  const n = String(Math.floor(1000 + rand() * 9000));
  return `${w}-${n}`;
}

// Keeps letters in any script, capitalizes only the first letter of each word and leaves the rest as typed:
// "josé ñúñez" -> "José Ñúñez", "McKenzie" stays "McKenzie".
export function cleanName(s) {
  const t = String(s || "").normalize("NFC").replace(/[^\p{L}\p{M}\p{N} .'-]/gu, "").trim().replace(/\s+/g, " ");
  if (!t) return null;
  return Array.from(t).slice(0, 24).join("").trim().replace(/(^|[\s-])(\p{Ll})/gu, (m, before, c) => before + c.toUpperCase());
}

// Santa's number the way people write it: +14152947150 -> +1 (415) 294-7150.
export function formatNumber(n) {
  const d = String(n || "").replace(/\D/g, "");
  const ten = d.length === 11 && d[0] === "1" ? d.slice(1) : d.length === 10 ? d : null;
  return ten ? `+1 (${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}` : String(n || "");
}

const ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

// "thirty", "twenty-five", "a hundred and fifty". Reads the first run of number words, or null.
function wordsToNumber(s) {
  let total = 0, cur = 0, seen = false;
  for (const w of String(s).toLowerCase().replace(/-/g, " ").match(/[a-z]+/g) || []) {
    if (w in ONES) cur += ONES[w];
    else if (w in TENS) cur += TENS[w];
    else if (w === "hundred") cur = (cur || 1) * 100;
    else if (w === "thousand") { total += (cur || 1) * 1000; cur = 0; }
    else if (w === "a" || w === "and") continue;
    else if (seen) break;
    else continue;
    seen = true;
  }
  return seen ? total + cur : null;
}

// "$30", "30 dollars", "about 25 bucks", "thirty". Whole dollars from 1 to 10,000, or null.
export function parseBudget(s) {
  const m = String(s || "").replace(/,/g, "").match(/(\d+(?:\.\d{1,2})?)/);
  const n = m ? Math.round(parseFloat(m[1])) : wordsToNumber(s);
  return n !== null && n >= 1 && n <= 10000 ? n : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_MS = 86400000;
// "Today" for people texting from the US: the server runs on UTC, so count days from UTC-6.
const US_OFFSET_MS = 6 * 3600000;

// Returns { iso: "2026-12-24", label: "Thu Dec 24" }, { iso, label, past: true } for a day that already
// went by (so Santa asks again instead of quietly moving it to next year), or null.
// Month-day dates without a year use the next one coming up, but only up to about six months ahead:
// "Jan 2" in December is next January, "Dec 5" on Dec 12 is in the past.
export function parseDate(s, now = new Date()) {
  const t = String(s || "").toLowerCase().replace(/[‘’]/g, "'").trim();
  const local = new Date(now.getTime() - US_OFFSET_MS);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const out = (ms, past = false) => {
    const d = new Date(ms);
    const label = `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`;
    return past ? { iso: d.toISOString().slice(0, 10), label: `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCDate()}`, past: true } : { iso: d.toISOString().slice(0, 10), label };
  };

  // Days counted from today.
  if (/^(?:today|tonight)\b/.test(t)) return out(today);
  if (/^tomorrow\b/.test(t)) return out(today + DAY_MS);
  if (/^yesterday\b/.test(t)) return out(today - DAY_MS, true);
  let m = t.match(/^(?:on\s+)?(this\s+|next\s+|coming\s+)?(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?$/);
  if (m) {
    let diff = (WEEKDAYS.indexOf(m[2]) - new Date(today).getUTCDay() + 7) % 7;
    if (diff === 0 && m[1] && m[1].trim() === "next") diff = 7;
    return out(today + diff * DAY_MS);
  }

  let month = null, day = null, year = null;
  if (/christmas eve|xmas eve/.test(t)) { month = 11; day = 24; }
  else if (/christmas|xmas/.test(t)) { month = 11; day = 25; }
  else if (/new year'?s? eve|nye\b/.test(t)) { month = 11; day = 31; }
  else if (/new year'?s? day/.test(t)) { month = 0; day = 1; }
  else {
    m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s*(\d{1,2})(?:st|nd|rd|th)?\b(?:,?\s*(\d{4}))?/);
    if (m) { month = MONTHS.indexOf(m[1]); day = +m[2]; year = m[3] ? +m[3] : null; }
    if (month === null) {
      m = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:of\s*)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s*(\d{4}))?/);
      if (m) { day = +m[1]; month = MONTHS.indexOf(m[2]); year = m[3] ? +m[3] : null; }
    }
    if (month === null) {
      m = t.match(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?\b/);
      if (m) { month = +m[1] - 1; day = +m[2]; year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : null; }
    }
    if (month === null) {
      m = t.match(/^(?:the\s*)?(\d{1,2})(?:st|nd|rd|th)?$/);
      if (m) { month = local.getUTCMonth(); day = +m[1]; year = local.getUTCFullYear(); }
    }
  }
  if (month === null || month < 0 || month > 11 || !day || day > 31) return null;
  const at = (y) => { const ms = Date.UTC(y, month, day); return new Date(ms).getUTCMonth() === month ? ms : null; };
  if (year !== null) {
    const ms = at(year);
    return ms === null ? null : out(ms, ms < today);
  }
  const thisYear = at(local.getUTCFullYear());
  if (thisYear !== null && thisYear >= today) return out(thisYear);
  const nextYear = at(local.getUTCFullYear() + 1);
  if (nextYear !== null && nextYear - today <= 183 * DAY_MS) return out(nextYear);
  return thisYear === null ? null : out(thisYear, true);
}

// Random derangement that respects exclusion pairs. Returns {giver: receiver} or null.
export function drawNames(handles, exclusions = [], rand = Math.random) {
  const n = handles.length;
  if (n < 3) return null;
  const banned = new Set();
  for (const [a, b] of exclusions) { banned.add(`${a}>${b}`); banned.add(`${b}>${a}`); }
  const ok = (g, r) => g !== r && !banned.has(`${g}>${r}`);
  for (let attempt = 0; attempt < 400; attempt++) {
    // Shuffle, then try a single cycle (everyone in one loop feels best for Secret Santa).
    const order = [...handles];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    let good = true;
    const map = {};
    for (let i = 0; i < n; i++) {
      const g = order[i], r = order[(i + 1) % n];
      if (!ok(g, r)) { good = false; break; }
      map[g] = r;
    }
    if (good) return map;
  }
  // Fallback: a random valid assignment, not just one cycle, by augmenting paths (Kuhn's matching).
  // It finds one whenever any valid draw exists and returns null quickly when none does.
  const shuffled = (list) => {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const options = new Map(handles.map((g) => [g, shuffled(handles.filter((r) => ok(g, r)))]));
  const giverOf = new Map();
  const give = (g, tried) => {
    for (const r of options.get(g)) {
      if (tried.has(r)) continue;
      tried.add(r);
      if (!giverOf.has(r) || give(giverOf.get(r), tried)) { giverOf.set(r, g); return true; }
    }
    return false;
  };
  for (const g of shuffled(handles)) if (!give(g, new Set())) return null;
  const map = {};
  for (const [r, g] of giverOf) map[g] = r;
  return map;
}

// Why a set of exclusions leaves no valid draw, in words. Assumes drawNames already returned null.
function whyNoDraw(members, exclusions) {
  const banned = new Set(exclusions.flatMap(([a, b]) => [`${a}>${b}`, `${b}>${a}`]));
  const stuck = members.find((g) => !members.some((r) => r !== g && !banned.has(`${g.handle}>${r.handle}`)));
  if (stuck) return `${stuck.name} would have nobody left to draw.`;
  if (members.length === 3) return "with only 3 people, keeping any two apart leaves no way to draw.";
  return `there'd be no fair way to draw names for these ${members.length} people.`;
}

const HELP = [
  "Here's what I can do:",
  "NEW: start a Secret Santa",
  "JOIN + code: join one (like JOIN ELF-4821)",
  "WISH + ideas: tell your Santa what you'd like",
  "ASK + question: ask your giftee anything, anonymously",
  "ANSWER + text: answer your Santa",
  "GIFTEE: see who you're buying for",
  "BOUGHT: mark your gift as bought",
  "WHO: see who's in",
  "FEEDBACK + note: tell the team what Santa should do better",
  "Organizer only: DRAW, REMIND, BUDGET 30, DATE Dec 24, EXCLUDE Sam and Alex (EXCLUDE NONE clears)",
].join("\n");

const FEEDBACK_ASK = "What should Santa do better? Reply with your note.";
const FEEDBACK_NUDGE = "How did that go? Text FEEDBACK and a note anytime.";
const SETUP_HINT = "(You're partway through a setup. Answer my last question, or CANCEL.)";
const SIGNED_UP = `You're signed up for Santa in your group chat, 99 cents per group. Nothing is charged now, and I'll text you before anything costs money. Group chats are free while we test: add me to a group and say "start a secret santa".`;

function inviteText(ex, ctx) {
  const tap = ctx.siteUrl ? `${ctx.siteUrl}/j/${ex.code}` : null;
  const num = ctx.number ? ` to ${formatNumber(ctx.number)}` : "";
  return [
    `Join our Secret Santa "${ex.name}"${ex.budget ? ` ($${ex.budget} gifts` : ""}${ex.budget && ex.date ? `, swap ${ex.date.label})` : ex.budget ? ")" : ""}.`,
    `Text JOIN ${ex.code}${num}${tap ? ` or tap ${tap}` : ""}`,
  ].join(" ");
}

function summary(ex) {
  const bits = [];
  if (ex.budget) bits.push(`$${ex.budget}`);
  if (ex.date) bits.push(ex.date.label);
  return bits.length ? ` (${bits.join(", ")})` : "";
}

function memberName(ex, handle) {
  const m = ex.members.find((x) => x.handle === handle);
  return m ? m.name : "someone";
}

function assignmentText(ex, giver) {
  const giftee = ex.assign[giver];
  const gm = ex.members.find((m) => m.handle === giftee);
  const lines = [`🤫 ${ex.name}: you're Secret Santa for ${gm ? gm.name : "someone"}.`];
  const rules = [];
  if (ex.budget) rules.push(`Budget $${ex.budget}`);
  if (ex.date) rules.push(`swap ${ex.date.label}`);
  if (rules.length) lines.push(rules.join(", ") + ".");
  lines.push(gm && gm.wish ? `Their wishlist: ${gm.wish}` : "No wishlist yet. I'll text you the moment they add one.");
  return lines.join("\n");
}

const ASK_HINT = "Want to know their size or favorite color? Text ASK and your question. I'll ask them without saying it's you.";
const OFFER_ASK = "Want me to ask your giftee that, without your name? Reply YES.";
const YES_RE = /^(?:y|yes|yeah|yep|yup|sure|ok|okay|please|yes please|do it|send it|go ahead)[\s!.]*$/;
const NO_RE = /^(?:n|no|nope|nah|no thanks|don'?t|never ?mind|not yet|cancel)[\s!.]*$/;
const looksLikeQuestion = (t) => /\?/.test(t) || /^(?:what|which|how|does|do|is|are|should|would|could|can|any|where|when|will|did)\b/i.test(t);
// "Hi Santa, who am I buying for?" reads as "who am I buying for?". A plain "hi" stays a greeting.
const GREETING_PREFIX = /^(?:(?:hi|hey|hello|yo|ok|okay)\b[\s,!.]*)?(?:santa\b[\s,!.:]*)?/i;
const STOP_RE = /^(stop|unsubscribe|stopall|quit)$/;

// ---------- Group chats ----------
// In a group Santa only does the public bits: start, how to join, who's in, and that names are drawn.
// Pairings, wishlists and questions stay in private texts. Santa never texts a group member privately
// before they've texted Santa (the Linq sandbox blocks that with Error 2008), so people join by texting in.
// Actions with a chatId and no `to` are posts into that group chat.

const GROUP_HELP = `🎅 In here I keep it simple: say "start a secret santa", "in" or "who's in". Everything secret happens in a private text with me.`;
const GROUP_STOPPED = "Okay, I'll stay quiet in this group. Private texts with me still work. Say START here to bring me back.";
const GROUP_DRAWN = "🎄 Names are drawn! Check your private texts from me. Swipe to reveal who you got 🤫";
const ALREADY_DRAWN = "🎄 Names are already drawn. Check your private texts from me 🤫";
const JOIN_PRIVATELY = "Join in a private text so nobody sees who you get:";
const G_START = /^(start|secret santa)$|^(?:(?:please|pls|can you|could you|will you|let'?s|lets)\s+)?(?:start|begin|set up|setup|create|make|run|organi[sz]e|do|new)(?:\s+(?:us|up))?(?:\s+(?:a|an|the|our|another))?\s+(?:new\s+)?secret santa\b/;
const G_JOIN = /^(in|i'?m in|im in|i am in|count me in|me too|add me|i'?ll join|ill join|i want in|join|join (us|me|in))$|^join\b.*\b[a-z]{3,5}[\s-]?\d{4}$|^[a-z]{3,5}[\s-]?\d{4}$/;
const G_WHO = /^(who'?s in|whos in|who is in|who'?s joined|whos joined|who joined|who'?s playing)$/;
const G_DRAW = /^(draw|draw names|draw now|draw names now|draw the names)$/;
const G_PRIVATE = /^(giftee|my giftee|who do i have|who did i get|who'?s my giftee|wishlist)$/;
const G_PRIVATE_LOUD = /^(giftee|wish|wishlist|ask|answer|reply|bought|done|budget|date|exclude)\b/;
const PRIVATE_WORD = { "my giftee": "GIFTEE", "who do i have": "GIFTEE", "who did i get": "GIFTEE", "who's my giftee": "GIFTEE", "whos my giftee": "GIFTEE", wishlist: "WISH", reply: "ANSWER", done: "BOUGHT" };

const firstName = (n) => String(n || "").split(" ")[0];
// "Sam", "Sam and Jo", "Sam, Jo and Al"
const listNames = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
// After the draw, the people who were in it. Anyone who had texted STOP at draw time is left out.
const drawnMembers = (ex) => ex.members.filter((m) => ex.assign && ex.assign[m.handle]);
const isStopped = async (store, handle) => { const u = await store.getUser(handle); return !!(u && u.stopped); };

// Reads a group message as a command. Strips "Santa," / "@Santa" / "hey Santa" and outer punctuation or emoji.
// addressed: said to Santa (an @mention, "Santa," or "hey Santa"). caps: first word typed like a command (WHO, DRAW).
function readGroupText(text, mentioned = false) {
  const raw = String(text || "").replace(/[‘’]/g, "'").trim();
  const a = raw.match(/^(?:(hey|hi|hello|yo|ok|okay|dear)\s+)?(@)?santa(?:\s+in\s+the\s+chat)?\b\s*([,:!?.]+)?\s*/i);
  const rest = a ? raw.slice(a[0].length) : raw;
  const addressed = !!mentioned || !!(a && (a[1] || a[2] || a[3] || !rest));
  const cmd = rest.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").replace(/\s+/g, " ");
  const first = (rest.split(/\s+/)[0] || "").replace(/[^\p{L}]/gu, "");
  const caps = first.length >= 2 && first === first.toUpperCase() && first !== first.toLowerCase();
  return { cmd, addressed, caps };
}

function joinHow(ex, ctx) {
  return `text JOIN ${ex.code}${ctx.number ? ` to ${formatNumber(ctx.number)}` : ""}${ctx.siteUrl ? ` or tap ${ctx.siteUrl}/j/${ex.code}` : ""}`;
}

async function chatMuted(store, chatId) {
  const c = chatId ? await store.getChat(chatId) : null;
  return !!(c && c.muted);
}

async function uniqueCode(store, rand) {
  let code = newCode(rand);
  for (let i = 0; i < 5 && (await store.getExchange(code)); i++) code = newCode(rand);
  return code;
}

// Private nudges to members who haven't bought, plus one gentle nudge in the group chat that names nobody.
// Anyone who texted STOP gets nothing, so `pending` counts only the people actually texted.
async function remindAll(store, ex, out) {
  const notBought = drawnMembers(ex).filter((m) => !(ex.bought || {})[m.handle] && m.handle !== ex.organizer);
  const pending = [];
  for (const m of notBought) if (!(await isStopped(store, m.handle))) pending.push(m);
  for (const m of pending) out.push({ to: m.handle, text: `🔔 Friendly nudge from the North Pole: "${ex.name}"${ex.date ? ` swaps ${ex.date.label}` : " is coming up"} and your gift isn't marked bought yet. Text BOUGHT once it is, or GIFTEE to see who you have.` });
  const posted = notBought.length > 0 && !!ex.chatId && !(await chatMuted(store, ex.chatId));
  if (posted) out.push({ chatId: ex.chatId, text: `🔔 Gentle nudge from the North Pole: "${ex.name}"${ex.date ? ` swaps ${ex.date.label}` : " is coming up"}. Bought your gift? Text me BOUGHT. Forgot who you have? Text me GIFTEE.`, effect: { type: "bubble", name: "gentle" } });
  return { pending: pending.length, stopped: notBought.length - pending.length, posted };
}

async function handleGroup(store, msg, ctx) {
  const out = [];
  if (!msg.chatId) return out;
  const post = (text, extra = {}) => out.push({ chatId: msg.chatId, text, ...extra });
  const { cmd, addressed, caps } = readGroupText(msg.text, msg.mentioned);
  const loud = addressed || caps;

  if (/^feedback\b/.test(cmd)) {
    post("Thanks! Text me FEEDBACK in a private chat, not the group, and I'll pass your note to the team.");
    return out;
  }
  if (SIGNUP_RE.test(cmd)) {
    post("🎅 Text me GROUP in a private chat and I'll sign you up for Santa in your group chat.");
    return out;
  }

  let ex = await store.getExchangeByChat(msg.chatId);
  if (G_START.test(cmd) || (cmd === "new" && loud)) {
    // Asking Santa to start is also how a group brings Santa back after STOP.
    const chat = await store.getChat(msg.chatId);
    if (chat && chat.muted) await store.saveChat({ ...chat, muted: false });
    if (ex && ex.status === "drawn") { post(ALREADY_DRAWN); return out; }
    if (ex) {
      const n = ex.members.length;
      post(`🎅 Secret Santa is already on here${n ? `, ${n} in so far` : ""}. ${JOIN_PRIVATELY} ${joinHow(ex, ctx)}`);
      return out;
    }
    const now = ctx.now || new Date();
    ex = {
      code: await uniqueCode(store, ctx.rand || Math.random), name: "Group Secret Santa", budget: null, date: null,
      organizer: msg.from, chatId: msg.chatId, status: "open", members: [], assign: {}, bought: {}, exclusions: [], createdAt: now.toISOString(), version: 0,
    };
    await store.createExchange(ex);
    // The starter is the organizer. They join privately like everyone else, which also lets Santa text them.
    const starter = await store.getUser(msg.from);
    const org = starter && starter.name ? `${firstName(starter.name)}, you're` : "Whoever started this is";
    post(`🎅 Secret Santa is on! ${JOIN_PRIVATELY} ${joinHow(ex, ctx)}\n${org} the organizer: join too, then text me DRAW once everyone's in.`, { effect: { type: "screen", name: "sparkles" } });
    return out;
  }

  if (!ex) {
    if (loud && (addressed || /^(help|commands)$/.test(cmd))) post(GROUP_HELP);
    return out;
  }
  const org = ex.members.find((m) => m.handle === ex.organizer);

  if (G_JOIN.test(cmd)) {
    if (ex.status === "drawn") post("Names are already drawn for this one, so I can't add anyone new. Sorry! 🎄");
    else if (ex.members.some((m) => m.handle === msg.from)) post("You're already in! 🎄 Watch your private texts for the draw.");
    else post(`🎁 ${JOIN_PRIVATELY} ${joinHow(ex, ctx)}`);
    return out;
  }

  // Count and first names only. Never who has whom.
  if (G_WHO.test(cmd) || ((cmd === "who" || cmd === "status") && loud)) {
    const n = ex.members.length, names = ex.members.map((m) => firstName(m.name)).join(", ");
    const drawn = drawnMembers(ex);
    if (!n) post(`🎄 Nobody's in yet. Be the first: ${joinHow(ex, ctx)}`);
    else if (ex.status === "drawn") post(`🎄 Names are drawn for ${drawn.length}: ${drawn.map((m) => firstName(m.name)).join(", ")}.`);
    else post(`🎄 ${n} in so far: ${names}.${n < 3 ? ` Need ${3 - n} more to draw.` : ""}`);
    return out;
  }

  if (G_DRAW.test(cmd) || (caps && /^draw\b/.test(cmd))) {
    if (ex.status === "drawn") { post(ALREADY_DRAWN); return out; }
    const who = msg.from === ex.organizer ? "Text me" : org ? `${firstName(org.name)} can text me` : "The organizer can text me";
    post(`🤫 I only draw names in private so nothing leaks. ${who} DRAW in a private chat${org ? "" : ` after joining with JOIN ${ex.code}`}.`);
    return out;
  }

  if (cmd === "remind" || (caps && /^remind\b/.test(cmd))) {
    if (msg.from !== ex.organizer) { post(`Only the organizer${org ? ` (${firstName(org.name)})` : ""} can send nudges.`); return out; }
    if (ex.status !== "drawn") { post("Nudges start after the draw 🎄"); return out; }
    const { pending, stopped } = await remindAll(store, ex, out);
    if (!pending && !stopped) post("Everyone's bought their gift already 🎉");
    return out;
  }

  const secret = cmd.match(G_PRIVATE) || (loud && cmd.match(G_PRIVATE_LOUD));
  if (secret) {
    post(`🤫 Let's keep that private. Text me ${PRIVATE_WORD[secret[1]] || secret[1].toUpperCase()} in a private chat instead.`);
    return out;
  }

  if (addressed && /^(thanks|thank you|thx|ty)\b/.test(cmd)) post("🎄 Anytime!");
  else if (addressed || (caps && /^(help|commands)$/.test(cmd))) post(GROUP_HELP);
  // Anything else is normal group chatter: stay quiet.
  return out;
}

// Public entry: runs the brain, then drops texts to anyone who opted out with STOP
// and posts to any group that muted Santa.
export async function handle(store, msg, ctx = {}) {
  const lower = String(msg.text || "").trim().toLowerCase();
  if (msg.isGroup) {
    // STOP in a group mutes Santa in that chat only. Everyone's private texts keep working.
    if (msg.chatId && STOP_RE.test(readGroupText(msg.text, msg.mentioned).cmd)) {
      const chat = (await store.getChat(msg.chatId)) || { chatId: msg.chatId };
      if (chat.muted) return [];
      await store.saveChat({ ...chat, muted: true });
      return [{ chatId: msg.chatId, text: GROUP_STOPPED }];
    }
  } else if (STOP_RE.test(lower)) {
    // STOP always opts out, even halfway through a setup or a feedback note.
    const u = (await store.getUser(msg.from)) || { handle: msg.from, name: null, step: null, current: null, draft: null, answerTo: null };
    u.stopped = true; u.step = null; u.draft = null; delete u.signup; delete u.pendingAsk;
    await store.saveUser(u);
    await store.removeSignup(msg.from);
    return [{ to: msg.from, chatId: msg.chatId, text: "Okay, I won't text you again. Text START anytime to come back." }];
  }
  if (!msg.isGroup) {
    const u = await store.getUser(msg.from);
    if (u && u.stopped) { u.stopped = false; await store.saveUser(u); }
  }
  const out = msg.isGroup ? await handleGroup(store, msg, ctx) : await handleInner(store, msg, ctx);
  const keep = [];
  const muted = new Map(), stopped = new Map();
  for (const a of out) {
    if (a.to && a.to !== msg.from) {
      // One lookup per person, not per text: a DRAW sends each member two texts.
      if (!stopped.has(a.to)) { const u = await store.getUser(a.to); stopped.set(a.to, !!(u && u.stopped)); }
      if (stopped.get(a.to)) continue;
    }
    if (!a.to && a.chatId) {
      if (!muted.has(a.chatId)) muted.set(a.chatId, await chatMuted(store, a.chatId));
      if (muted.get(a.chatId)) continue;
    }
    keep.push(a);
  }
  return keep;
}

async function handleInner(store, msg, ctx = {}) {
  const rand = ctx.rand || Math.random;
  const now = ctx.now || new Date();
  const out = [];
  const say = (text, extra = {}) => out.push({ to: msg.from, chatId: msg.chatId, text, ...extra });
  const tell = (handle, text, extra = {}) => out.push({ to: handle, text, ...extra });

  const raw = String(msg.text || "").trim();
  let text = raw.replace(/^[\s"'“”]+|[\s"'“”]+$/g, "");
  let lower, word, rest;
  // The first word without trailing punctuation, so "wishlist: socks" and "draw!" read as commands.
  const split = () => {
    lower = text.toLowerCase().replace(/[‘’]/g, "'");
    const first = lower.split(/\s+/)[0] || "";
    word = first.replace(/[^\p{L}\p{N}']+$/u, "");
    rest = text.slice(first.length).trim();
  };
  split();

  let user = (await store.getUser(msg.from)) || { handle: msg.from, name: null, step: null, current: null, draft: null, answerTo: null };
  const saveUser = () => store.saveUser(user);
  const currentEx = async () => (user.current ? store.getExchange(user.current) : null);
  // Ask for feedback once per person, ever: after their first BOUGHT or the organizer's first REMIND.
  // Never in the draw text, which should only be about the draw.
  const feedbackNudge = async (moment) => {
    if (Array.isArray(user.asked) && user.asked.length) return "";
    user.asked = [moment]; await saveUser();
    return "\n" + FEEDBACK_NUDGE;
  };
  // Someone in two or more exchanges hears which one a change went to ("Saved your wishlist to Roommates").
  const remember = (code) => { user.codes = [...new Set([...(user.codes || (user.current ? [user.current] : [])), code])].slice(-10); };
  const multi = () => (user.codes || []).length > 1;
  const named = (ex, word) => (multi() ? ` ${word} ${ex.name}` : "");

  // ---------- A question Santa offered to pass on: YES sends it, NO drops it, anything else moves on ----------
  if (user.pendingAsk) {
    const pend = user.pendingAsk;
    delete user.pendingAsk; await saveUser();
    // The offer stands for an hour, so a much later "yes" to something else never sends it.
    const fresh = now - new Date(pend.at || 0) < 3600000;
    if (fresh && YES_RE.test(lower)) {
      const pex = await store.getExchange(pend.code);
      if (!pex || pex.status !== "drawn" || !pex.assign[msg.from]) { say("Hmm, I can't send that one anymore. Text ASK and your question to try again."); return out; }
      return askGiftee(pex, pend.q);
    }
    if (fresh && NO_RE.test(lower)) { say("Okay, I won't send it. Text ASK and a question anytime."); return out; }
  }

  // ---------- Feedback: a note for the team, anytime in a 1:1 chat ----------
  const inFeedback = user.step === "feedback";

  // ---------- Group sign-up: one per person, nothing is charged ----------
  if (!inFeedback && SIGNUP_RE.test(lower)) {
    const fresh = await store.saveSignup(msg.from);
    if (!user.signup) { user.signup = now.toISOString(); await saveUser(); }
    say((fresh ? SIGNED_UP : "You're already signed up.") + (user.step ? "\n" + SETUP_HINT : ""));
    return out;
  }
  if (inFeedback && lower === "cancel") {
    user.step = null; await saveUser();
    say("Okay, no note sent. Text FEEDBACK anytime.");
    return out;
  }
  const fb = /^feedback\b[\s:,.-]*/i.exec(text);
  if (fb || (inFeedback && word !== "help" && lower !== "?")) {
    const note = (fb ? text.slice(fb[0].length) : text).trim().slice(0, 500);
    if (!note) {
      user.step = "feedback"; user.draft = null; await saveUser();
      say(FEEDBACK_ASK);
      return out;
    }
    const cur = await currentEx();
    const names = [user.name, ...(cur ? cur.members.map((m) => m.name) : [])];
    const groups = [cur && cur.name, user.draft && user.draft.name];
    await store.saveFeedback({ handle: msg.from, code: user.current || null, text: redact(note, names, { groups }), at: now.toISOString() });
    if (inFeedback) { user.step = null; await saveUser(); }
    // The flag tells the mirrors to hide the note itself; delivery ignores it.
    say(`Thanks! Your note went straight to the team.${user.step ? "\n" + SETUP_HINT : ""}`, { feedback: true });
    return out;
  }

  // ---------- Multi-step answers ----------
  if (user.step && lower === "cancel") {
    user.step = null; user.draft = null; await saveUser();
    say("Okay, cancelled. Text NEW anytime to start one, or HELP to see everything.");
    return out;
  }
  if (user.step && (word === "help" || lower === "?")) {
    say(HELP + "\n\n" + (inFeedback ? "(I'm still waiting on your note. Send it, or CANCEL.)" : SETUP_HINT));
    return out;
  }
  // NEW or JOIN mid-setup restarts cleanly instead of being saved as a name.
  if (user.step && (word === "new" || word === "join" || /^[a-z]{3,5}[\s-]?\d{4}$/.test(lower))) {
    user.step = null; user.draft = null;
  }

  if (user.step) {
    const step = user.step;
    if (step === "new_name") {
      const nm = text.replace(/\s+/g, " ").slice(0, 40).trim();
      if (!nm) { say("What should we call it? Something like \"Roommates\" or \"Office Elves\"."); return out; }
      user.draft = { name: nm }; user.step = "new_budget"; await saveUser();
      say(`Love it. What's the budget per gift? (like 30, or NONE)`);
      return out;
    }
    if (step === "new_budget") {
      const none = /^(none|no|skip|no limit)/.test(lower);
      const b = none ? null : parseBudget(text);
      if (!none && !b) { say("Just a number works, like 25. Or NONE for no limit."); return out; }
      user.draft.budget = b; user.step = "new_date"; await saveUser();
      say("When do you swap gifts? (like Dec 24, 12/20, or Christmas Eve)");
      return out;
    }
    if (step === "new_date") {
      const d = parseDate(text, now);
      if (d && d.past) { say(`${d.label} has already passed. When do you swap gifts? (like Dec 24 or 12/24, or SKIP)`); return out; }
      if (!d && !/^(skip|none|later|not sure|tbd)/.test(lower)) { say("I didn't catch the date. Try Dec 24 or 12/24. Or SKIP for now."); return out; }
      user.draft.date = d || null;
      if (!user.name) { user.step = "new_myname"; await saveUser(); say("Last one: what's your name? That's what your Santa will see."); return out; }
      return finishNew();
    }
    if (step === "new_myname") {
      const nm = cleanName(text);
      if (!nm) { say("What name should people see? Just a first name is perfect."); return out; }
      user.name = nm;
      return finishNew();
    }
    if (step === "join_name") {
      const nm = cleanName(text);
      if (!nm) { say("What name should your Secret Santa see? A first name is perfect."); return out; }
      user.name = nm; user.step = null;
      const ex = await store.getExchange(user.draft && user.draft.code);
      user.draft = null;
      if (!ex) { await saveUser(); say("Hmm, I lost track of that exchange. Text JOIN and the code again?"); return out; }
      return finishJoin(ex);
    }
  }

  // Sends a question to this person's giftee without their name.
  async function askGiftee(ex, question) {
    const giftee = ex.assign[msg.from];
    const q = question.slice(0, 280);
    const gu = (await store.getUser(giftee)) || { handle: giftee, name: memberName(ex, giftee), step: null, current: ex.code, draft: null, answerTo: null };
    if (gu.stopped) { say(`Sorry, ${memberName(ex, giftee)} has left this Secret Santa, so I can't pass your question along.`); return out; }
    gu.answerTo = { code: ex.code, santa: msg.from };
    await store.saveUser(gu);
    tell(giftee, `🎅 Your Secret Santa in "${ex.name}" asks:\n"${q}"\nText ANSWER and your reply. I'll pass it back without telling you who asked.`);
    say(`Sent to ${memberName(ex, giftee)}${named(ex, "in")} anonymously. I'll text you their answer.`);
    return out;
  }

  async function finishNew() {
    const code = await uniqueCode(store, rand);
    const ex = {
      code, name: user.draft.name, budget: user.draft.budget || null, date: user.draft.date || null,
      organizer: msg.from, chatId: null, status: "open",
      members: [{ handle: msg.from, name: user.name, wish: null, joinedAt: now.toISOString() }],
      assign: {}, bought: {}, exclusions: [], createdAt: now.toISOString(), version: 0,
    };
    await store.createExchange(ex);
    user.step = null; user.draft = null; user.current = code; remember(code); await saveUser();
    say(`🎄 "${ex.name}" is ready${summary(ex)}. You're in as ${user.name}.\nForward the next message to your group. Text WHO to see who's joined, and DRAW once 3 or more are in.`, { effect: { type: "screen", name: "sparkles" } });
    say(inviteText(ex, ctx));
    return out;
  }

  async function finishJoin(ex) {
    if (ex.members.find((m) => m.handle === msg.from)) {
      user.current = ex.code; remember(ex.code); await saveUser();
      say(`You're already in "${ex.name}" as ${memberName(ex, msg.from)}. ${ex.status === "drawn" ? "Text GIFTEE to see who you have." : "Sit tight until the draw."}`);
      return out;
    }
    if (ex.status === "drawn") {
      say(`Names for "${ex.name}" were already drawn, so I can't add you to this one. Ask the organizer to start a new one with NEW.`);
      return out;
    }
    const updated = await store.updateExchange(ex.code, (e) => {
      if (!e.members.find((m) => m.handle === msg.from)) e.members.push({ handle: msg.from, name: user.name, wish: null, joinedAt: now.toISOString() });
    });
    user.current = ex.code; remember(ex.code); await saveUser();
    // A group-started exchange's organizer joins privately like everyone else. Until they do, they've never
    // texted Santa directly, so join updates wait (the Linq sandbox rejects a first private text: Error 2008).
    const orgHint = updated.organizer === msg.from ? "\nYou're the organizer: set BUDGET 30 and DATE Dec 24 if you like, and text DRAW once 3 or more are in." : "";
    say(`🎁 You're in "${updated.name}"${summary(updated)} with ${updated.members.length} ${updated.members.length === 1 ? "person" : "people"} so far.\nTell your Santa what you'd like: text WISH and a few ideas, like WISH fuzzy socks, a mystery novel${orgHint}`);
    if (updated.organizer !== msg.from && updated.members.some((m) => m.handle === updated.organizer)) tell(updated.organizer, `${user.name} joined "${updated.name}". ${updated.members.length} in so far.${updated.members.length >= 3 ? " Text DRAW whenever everyone's in." : ""}`);
    return out;
  }

  // ---------- Plain-English phrases and typos ----------
  const greet = text.match(GREETING_PREFIX)[0];
  if (greet && greet.length < text.length) {
    const after = text.slice(greet.length).trim();
    const afterWord = (after.toLowerCase().split(/\s+/)[0] || "").replace(/[^\p{L}\p{N}']+$/u, "");
    if (readIntent(after) || COMMANDS.has(afterWord) || normalizeCode(after) || looksLikeQuestion(after)) { text = after; split(); }
  }
  let mapped = null;
  const intent = readIntent(text);
  // An exact command stays itself ("bought it" is BOUGHT), but "who am I buying for" is GIFTEE, not WHO.
  if (intent && !(COMMANDS.has(word) && intent.word === word)) {
    mapped = intent; word = intent.word; rest = intent.rest; lower = `${word} ${rest}`.trim().toLowerCase();
  }

  // ---------- Commands ----------
  if (/^(start|hi|hey|hello|yo|santa|merry)\b/.test(lower) && !normalizeCode(text)) {
    const ex = await currentEx();
    if (ex) {
      say(`Hi${user.name ? " " + user.name : ""}! You're in "${ex.name}"${summary(ex)}. ${ex.status === "drawn" ? "Text GIFTEE for your person, or ASK to send them an anonymous question." : `${ex.members.length} in so far.`} HELP shows everything.`);
      return out;
    }
    say("🎅 Ho ho ho, I'm Santa in the Chat. I run your Secret Santa by text: I draw names, keep them secret, pass along wishlists and let you ask your giftee questions anonymously.\nText NEW to start one, or JOIN and the code a friend sent you.");
    return out;
  }

  if (word === "help" || lower === "?" || lower === "commands") { say(HELP); return out; }

  if (word === "new") {
    user.step = "new_name"; user.draft = {}; await saveUser();
    if (rest) { msg = { ...msg, text: rest }; return handleInner(store, msg, ctx); }
    say("Let's set it up. What should we call it? (like \"Roommates\" or \"Office Elves\")");
    return out;
  }

  const code = normalizeCode(text);
  if (word === "join" || (code && /^[a-z]{3,5}[\s-]?\d{4}$/.test(lower))) {
    if (!code) { say("Send JOIN and the code, like JOIN ELF-4821."); return out; }
    const ex = await store.getExchange(code);
    if (!ex) { say(`I couldn't find ${code}. Double-check the code with whoever sent it?`); return out; }
    if (!user.name) {
      user.step = "join_name"; user.draft = { code: ex.code }; await saveUser();
      say(`Found "${ex.name}"${summary(ex)} 🎄 What name should your Secret Santa see?`);
      return out;
    }
    return finishJoin(ex);
  }

  const ex = await currentEx();
  const needEx = () => { say("You're not in a Secret Santa yet. Text NEW to start one, or JOIN and a code."); return out; };
  const isOrg = ex && ex.organizer === msg.from;
  const orgOnly = () => {
    const org = ex.members.find((m) => m.handle === ex.organizer);
    say(`Only the organizer${org ? ` (${org.name})` : ""} can do that.`);
    return out;
  };
  // Drawn, but this person had texted STOP before the draw, so they have no giftee.
  const notInDraw = () => { say(`You'd texted STOP before names were drawn for "${ex.name}", so you're not in this one. Text NEW to start your own.`); return out; };

  if (word === "wish" || word === "wishlist" || word === "wish+") {
    if (!ex) return needEx();
    const me = ex.members.find((m) => m.handle === msg.from);
    if (!rest) {
      say(me && me.wish ? `Your wishlist: ${me.wish}\nSend WISH and new ideas to replace it.` : "Send WISH and a few ideas, like WISH cozy socks, a mystery novel, anything matcha.");
      return out;
    }
    // "add X to my wishlist" adds to it. WISH replaces it.
    const wish = (word === "wish+" && me && me.wish ? `${me.wish}, ${rest}` : rest).slice(0, 300);
    const updated = await store.updateExchange(ex.code, (e) => {
      const m = e.members.find((x) => x.handle === msg.from);
      if (m) m.wish = wish;
    });
    say(`Saved your wishlist${named(updated, "to")} 📝 ${updated.status === "drawn" ? "Your Santa just got it." : "Your Santa gets it the moment names are drawn."}${mapped ? `\nYour wishlist: ${wish}` : ""}`);
    if (updated.status === "drawn") {
      const santa = Object.keys(updated.assign).find((g) => updated.assign[g] === msg.from);
      if (santa) tell(santa, `🎁 Your giftee ${memberName(updated, msg.from)} updated their wishlist: ${wish}`);
    }
    return out;
  }

  // Before WHO, so "who do I have" finds your giftee instead of the member list.
  if (word === "giftee") {
    if (!ex) return needEx();
    if (ex.status !== "drawn") { say("Names aren't drawn yet. I'll text you the moment they are."); return out; }
    if (!ex.assign[msg.from]) return notInDraw();
    say(assignmentText(ex, msg.from), { effect: { type: "bubble", name: "invisible" } });
    return out;
  }

  if (word === "who" || word === "status" || /^(who's|whos|who is) (in|joined)\b/.test(lower)) {
    if (!ex) return needEx();
    const names = ex.members.map((m) => m.name).join(", ");
    const lines = [`"${ex.name}"${summary(ex)}: ${ex.members.length} in (${names}).`];
    if (ex.status === "drawn") {
      const drawn = drawnMembers(ex);
      const b = drawn.filter((m) => (ex.bought || {})[m.handle]).length;
      lines.push(`Names are drawn. ${b} of ${drawn.length} have bought their gift.`);
    } else lines.push(ex.members.length >= 3 ? (isOrg ? "Text DRAW when everyone's in." : "Waiting on the organizer to draw.") : `Need ${3 - ex.members.length} more to draw.`);
    say(lines.join("\n"));
    return out;
  }

  if (word === "budget") {
    if (!ex) return needEx();
    if (!isOrg) return orgOnly();
    const b = /none|no limit/.test(lower) ? null : parseBudget(rest);
    if (!b && !/none|no limit/.test(lower)) { say("Send BUDGET and a number, like BUDGET 30."); return out; }
    await store.updateExchange(ex.code, (e) => { e.budget = b; });
    say(b ? `Budget${named(ex, "for")} set to $${b}.` : `No budget limit${named(ex, "for")}.`);
    return out;
  }

  if (word === "date") {
    if (!ex) return needEx();
    if (!isOrg) return orgOnly();
    const d = parseDate(rest, now);
    if (!d) { say("Send DATE and a day, like DATE Dec 24."); return out; }
    if (d.past) { say(`${d.label} has already passed. Send DATE and a day that's coming up, like DATE Dec 24.`); return out; }
    await store.updateExchange(ex.code, (e) => { e.date = d; });
    say(`Gift swap${named(ex, "for")} set for ${d.label}.`);
    return out;
  }

  if (word === "exclude" || word === "unexclude") {
    if (!ex) return needEx();
    if (!isOrg) return orgOnly();
    const parts = rest.split(/\s*(?:,|&|\band\b|\+)\s*/i).map((s) => s.trim()).filter(Boolean);
    const find = (n) => ex.members.find((m) => m.name.toLowerCase() === n.toLowerCase()) || ex.members.find((m) => m.name.toLowerCase().startsWith(n.toLowerCase()));
    const pairName = ([x, y]) => `${memberName(ex, x)} and ${memberName(ex, y)}`;
    const same = (p, x, y) => (p[0] === x && p[1] === y) || (p[0] === y && p[1] === x);
    const clearAll = word === "exclude" && /^(none|nobody|no one|clear|reset|all)$/i.test(rest);
    const bare = !parts.length || (word === "exclude" && parts.length !== 2 && !clearAll);
    if (bare) {
      const now = ex.exclusions.length ? `\nRight now: ${ex.exclusions.map(pairName).join("; ")}. EXCLUDE NONE clears them.` : "";
      say(word === "unexclude" ? `Send UNEXCLUDE and a name, like UNEXCLUDE Sam, and they can draw anyone again.${now}` : `Send EXCLUDE and two names, like EXCLUDE Sam and Alex. They won't draw each other.${now}`);
      return out;
    }
    if (ex.status === "drawn") { say("Names are already drawn, so exclusions won't change anything now."); return out; }
    if (clearAll) {
      if (!ex.exclusions.length) { say("There are no exclusions to clear. Anyone can draw anyone."); return out; }
      await store.updateExchange(ex.code, (e) => { e.exclusions = []; });
      say("Cleared all exclusions. Anyone can draw anyone now.");
      return out;
    }
    const a = find(parts[0]), b = parts[1] ? find(parts[1]) : null;
    if (!a || (parts[1] && !b) || a === b || parts.length > 2) { say(`I need ${word === "exclude" ? "two people who've" : "someone who's"} joined. In so far: ${ex.members.map((m) => m.name).join(", ")}.`); return out; }
    if (word === "unexclude") {
      const keep = ex.exclusions.filter((p) => (b ? !same(p, a.handle, b.handle) : !p.includes(a.handle)));
      if (keep.length === ex.exclusions.length) { say(`${b ? `${a.name} and ${b.name} weren't` : `${a.name} wasn't`} kept apart from anyone.`); return out; }
      await store.updateExchange(ex.code, (e) => { e.exclusions = keep; });
      say(b ? `Okay, ${a.name} and ${b.name} can draw each other again.` : `Okay, ${a.name} can draw anyone again.`);
      return out;
    }
    if (ex.exclusions.some((p) => same(p, a.handle, b.handle))) { say(`${a.name} and ${b.name} are already kept apart.`); return out; }
    // Try a draw with the new rule first, so an exclusion can never make DRAW impossible.
    const next = [...ex.exclusions, [a.handle, b.handle]];
    if (ex.members.length >= 3 && !drawNames(ex.members.map((m) => m.handle), next, rand)) {
      say(`I can't add that one: ${whyNoDraw(ex.members, next)} Get more people to join, or text EXCLUDE NONE to clear the others.`);
      return out;
    }
    await store.updateExchange(ex.code, (e) => { e.exclusions.push([a.handle, b.handle]); });
    say(`Got it: ${a.name} and ${b.name} won't draw each other${named(ex, "in")}.`);
    return out;
  }

  if (word === "draw") {
    if (!ex) return needEx();
    if (!isOrg) return orgOnly();
    if (ex.status === "drawn") { say("Names are already drawn. Text GIFTEE to see yours."); return out; }
    // Anyone who texted STOP sits this draw out: no reveal text, no giftee, nobody assigned to them.
    const left = [];
    for (const m of ex.members) if (m.handle !== msg.from && (await isStopped(store, m.handle))) left.push(m);
    const active = ex.members.filter((m) => !left.includes(m));
    const leftNames = listNames(left.map((m) => firstName(m.name)));
    if (active.length < 3) {
      const why = left.length ? `${ex.members.length} joined, but ${leftNames} texted STOP, so only ${active.length} can take part.` : `${ex.members.length} in so far.`;
      say(`I need at least 3 people to draw. ${why} Forward this:\n${inviteText(ex, ctx)}`);
      return out;
    }
    const map = drawNames(active.map((m) => m.handle), ex.exclusions, rand);
    if (!map) { say(`Those exclusions make a fair draw impossible right now: ${whyNoDraw(active, ex.exclusions)} Text EXCLUDE NONE to clear them, UNEXCLUDE and a name to free one person up, or get more people to join.`); return out; }
    const updated = await store.updateExchange(ex.code, (e) => {
      if (e.status !== "drawn") { e.assign = map; e.status = "drawn"; e.drawnAt = now.toISOString(); }
    });
    for (const m of drawnMembers(updated)) {
      tell(m.handle, assignmentText(updated, m.handle), { effect: { type: "bubble", name: "invisible" } });
      tell(m.handle, ASK_HINT);
    }
    const toGroup = !!updated.chatId && !(await chatMuted(store, updated.chatId));
    const leftOut = left.length ? `\nI left out ${leftNames} because ${left.length === 1 ? "they" : "they all"} texted STOP.` : "";
    say(`🎄 Names drawn for ${Object.keys(updated.assign).length} people${named(updated, "in")}! Everyone just got their person in a private text, hidden under invisible ink. I never show anyone the full list.${toGroup ? " I told the group chat too." : ""}${leftOut}`, { effect: { type: "screen", name: "fireworks" } });
    if (toGroup) out.push({ chatId: updated.chatId, text: GROUP_DRAWN, effect: { type: "screen", name: "celebration" } });
    return out;
  }

  if (word === "ask") {
    if (!ex) return needEx();
    if (ex.status !== "drawn") { say("Wait for the draw first, then ASK goes to your giftee."); return out; }
    if (!rest) { say("Send ASK and your question, like ASK what's your shoe size?"); return out; }
    if (!ex.assign[msg.from]) return notInDraw();
    return askGiftee(ex, rest);
  }

  if (word === "answer" || word === "reply") {
    if (!user.answerTo) { say("Nobody's asked you anything yet. When your Secret Santa does, I'll text you."); return out; }
    if (!rest) { say("Send ANSWER and your reply, like ANSWER size 9, and I love green."); return out; }
    const a = rest.slice(0, 280);
    const santa = user.answerTo.santa;
    if (await isStopped(store, santa)) { say("Sorry, your Santa has left this Secret Santa, so I can't pass that along."); return out; }
    tell(santa, `🎁 ${user.name || "Your giftee"} answered:\n"${a}"`);
    say("Passed along. Your secret's safe 🤫");
    return out;
  }

  // "got it" is often just "okay". It only marks a gift when there's one to mark.
  const justOkay = mapped && rest === "ack" && (!ex || ex.status !== "drawn" || !ex.assign[msg.from] || (ex.bought || {})[msg.from]);
  if ((word === "bought" || word === "done") && !justOkay) {
    if (!ex) return needEx();
    if (ex.status !== "drawn") { say("Names aren't drawn yet, so there's nothing to buy just yet."); return out; }
    if (!ex.assign[msg.from]) return notInDraw();
    const updated = await store.updateExchange(ex.code, (e) => { e.bought = e.bought || {}; e.bought[msg.from] = true; });
    const drawn = drawnMembers(updated);
    const b = drawn.filter((m) => updated.bought[m.handle]).length;
    say(`Nice 🎁 Marked as bought${named(updated, "in")}. ${b} of ${drawn.length} gifts are ready.${mapped ? "\nNot bought yet? Text NOT BOUGHT." : ""}${await feedbackNudge("bought")}`, { effect: { type: "screen", name: "confetti" } });
    return out;
  }

  if (word === "unbought") {
    if (!ex) return needEx();
    if (ex.status !== "drawn") { say("Names aren't drawn yet, so there's nothing to buy just yet."); return out; }
    if (!ex.assign[msg.from]) return notInDraw();
    await store.updateExchange(ex.code, (e) => { e.bought = e.bought || {}; delete e.bought[msg.from]; });
    say("Okay, marked as not bought yet. Text BOUGHT once it is.");
    return out;
  }

  if (word === "?santa") { say("That's the one secret I keep 🤫 You'll find out at the swap."); return out; }
  if (word === "?budget" || word === "?date") {
    if (!ex) return needEx();
    if (word === "?budget") say(ex.budget ? `The budget is $${ex.budget} a gift.` : `There's no budget set.${isOrg ? " Text BUDGET 30 to set one." : ""}`);
    else say(ex.date ? `The swap is ${ex.date.label}.` : `There's no swap date yet.${isOrg ? " Text DATE Dec 24 to set one." : ""}`);
    return out;
  }

  // "Can I add Grandma?" Santa never adds people: they join from their own phone, so Santa never needs their number.
  if (word === "add") {
    if (/^(me|myself|us)$/i.test(rest)) { say("Send JOIN and the code, like JOIN ELF-4821."); return out; }
    if (!ex) return needEx();
    if (ex.status === "drawn") { say(`Names are already drawn for "${ex.name}", so nobody new can join. Text NEW to start another one.`); return out; }
    const names = rest.split(/\s*(?:,|&|\band\b)\s*/i).map(cleanName).filter(Boolean);
    say(`I can't add people myself: ${listNames(names)} ${names.length > 1 ? "join" : "joins"} by texting me from their own phone. Forward them the next message.`);
    say(inviteText(ex, ctx));
    return out;
  }

  if (word === "remind") {
    if (!ex) return needEx();
    if (!isOrg) return orgOnly();
    if (ex.status !== "drawn") { say("Draw names first, then REMIND nudges anyone who hasn't bought yet."); return out; }
    const { pending, stopped, posted } = await remindAll(store, ex, out);
    const skipped = stopped ? ` ${stopped} more ${stopped === 1 ? "hasn't" : "haven't"} bought but texted STOP, so I left them out.` : "";
    const ask = await feedbackNudge("remind");
    if (pending) say(`Nudged ${pending} ${pending === 1 ? "person who hasn't" : "people who haven't"} bought yet${posted ? ", plus a gentle nudge in the group chat that names nobody" : ""}. I didn't say who reminded them.${skipped}${ask}`);
    else if (stopped) say(`Nobody to nudge.${skipped}${posted ? " I posted a gentle nudge in the group chat that names nobody." : ""}${ask}`);
    else say(`Everyone's bought their gift already 🎉${ask}`);
    return out;
  }

  if (justOkay || /^(thanks|thank you|thx|ty|ok|okay|cool|nice|great|lol|haha)\b/.test(lower)) { say("🎄 Anytime! HELP shows everything I can do."); return out; }

  // A question Santa can't answer, from someone with a giftee: offer to pass it on. Never sent without a YES.
  if (ex && ex.status === "drawn" && ex.assign[msg.from] && looksLikeQuestion(text)) {
    user.pendingAsk = { code: ex.code, q: text.slice(0, 280), at: now.toISOString() }; await saveUser();
    say(OFFER_ASK);
    return out;
  }

  // Unknown: guide to the most useful next step for where they are.
  if (!ex) { say("I run Secret Santa by text 🎅 Text NEW to start one, or JOIN and the code a friend sent you. HELP shows everything."); return out; }
  if (ex.status !== "drawn") {
    say(isOrg ? `"${ex.name}" has ${ex.members.length} in. Text WHO, DRAW when ready, or HELP.` : `You're in "${ex.name}". Text WISH and some ideas for your Santa, or HELP.`);
    return out;
  }
  say("Not sure what you meant. Try GIFTEE, ASK + a question, WISH + ideas, BOUGHT, or HELP.");
  return out;
}
