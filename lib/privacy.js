import crypto from "node:crypto";

// Santa's own Linq number is public on the website, so the mirror keeps it. Read per call so tests can set it.
function ownNumber() {
  const d = String(process.env.LINQ_NUMBER || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

// Join codes are one of these words plus 4 digits. lib/brain.js builds codes from this same list.
export const CODE_WORDS = ["ELF", "SNOW", "HOLLY", "COCOA", "MINT", "STAR", "BELL", "PINE"];
// A sign-up for "Santa in your group chat". public/group.html opens Messages with the body GROUP.
export const SIGNUP_RE = /^(?:group|group sign ?up|sign ?up)[.!]*$/i;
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
    t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`, "giu"), "[name]");
  }
  if (opts.quoted) t = t.replace(/"([^"\n]{1,40})"/g, (m, inner) => (/^\[[a-z]+\]$/.test(inner) ? m : `"[group]"`));
  return t;
}

// ---------- Public live mirror ----------
// The mirror is an allowlist. Inbound texts show only a known command word plus a placeholder.
// Outbound replies are matched to Santa's own templates and rebuilt from fixed wording, so names,
// exchange names, wishlists, questions, answers, codes and anything else a person typed never appear.
// Both functions are idempotent: they run at write time and again at read time on stored rows.

const IN_CMDS = {
  start: "", hi: "", hey: "", hello: "", yo: "", santa: "", merry: "", help: "", commands: "",
  new: "[group]", join: "[code]", wish: "[wishlist]", wishlist: "[wishlist]", giftee: "", who: "", whos: "", status: "",
  budget: "[amount]", date: "[date]", exclude: "[names]", unexclude: "[names]", draw: "", ask: "[question]", answer: "[reply]", reply: "[reply]",
  bought: "", done: "", remind: "", feedback: "[note]", yes: "", yeah: "", yep: "", sure: "", no: "", nope: "", nah: "", add: "[name]", stop: "", unsubscribe: "", stopall: "", quit: "", cancel: "",
  thanks: "", thx: "", ty: "", ok: "", okay: "", cool: "", nice: "", great: "", lol: "", haha: "", in: "",
  none: "", skip: "", later: "", tbd: "",
};

export function mirrorIn(text) {
  const t = String(text || "").replace(/[‘’]/g, "'").trim();
  if (/^\[[a-z]+\]$/.test(t)) return t;
  if (/^[a-z]{3,5}[\s-]?\d{4}$/i.test(t)) return "[code]";
  if (t === "?") return "?";
  if (SIGNUP_RE.test(t)) return "GROUP";
  const m = t.match(/^([\p{L}']+)([\s\S]*)$/u);
  if (!m) return "[reply]";
  const w = m[1].toLowerCase().replace(/'/g, "");
  if (!Object.prototype.hasOwnProperty.call(IN_CMDS, w)) return "[reply]";
  const more = /[\p{L}\p{N}]/u.test(m[2]) || /\[[a-z]+\]/.test(m[2]);
  return more ? `${w.toUpperCase()} ${IN_CMDS[w] || "[text]"}` : w.toUpperCase();
}

const DATE_RE = /(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat) (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}/;
const num = (t, re) => { const m = t.match(re); return m ? m[1] : "[n]"; };
const nameList = (n) => (/^\d+$/.test(n) && +n > 0 && +n <= 30 ? Array(+n).fill("[name]").join(", ") : "[names]");
const tapLink = (t) => { const m = t.match(/ or tap (https?:\/\/[A-Za-z0-9.-]+(?::\d+)?)\/j\//); return m ? ` or tap ${m[1]}/j/[code]` : ""; };
const JOIN_HOW = (t) => `text JOIN [code]${tapLink(t)}`;

// [pattern on the start of Santa's reply, fixed text or a function that returns only fixed text, counts and placeholders]
const OUT_RULES = [
  [/^Here's what I can do:/, "Here's what I can do: NEW, JOIN, WISH, ASK, ANSWER, GIFTEE, BOUGHT, WHO, FEEDBACK. Organizer only: DRAW, REMIND, BUDGET, DATE, EXCLUDE."],
  [/^What should Santa do better\?/, "What should Santa do better? Reply with your note."],
  [/^Thanks! Your note went straight to the team\./, "Thanks! Your note went straight to the team."],
  [/^Okay, no note sent\./, "Okay, no note sent. Text FEEDBACK anytime."],
  [/^Okay, cancelled\./, "Okay, cancelled. Text NEW anytime to start one, or HELP to see everything."],
  [/^What should we call it\?/, "What should we call it? Something like \"Roommates\" or \"Office Elves\"."],
  [/^Love it\. What's the budget per gift\?/, "Love it. What's the budget per gift? (like 30, or NONE)"],
  [/^Just a number works/, "Just a number works, like 25. Or NONE for no limit."],
  [/^When do you swap gifts\?/, "When do you swap gifts? (like Dec 24, 12/20, or Christmas Eve)"],
  [/^I didn't catch the date\./, "I didn't catch the date. Try Dec 24 or 12/24. Or SKIP for now."],
  [/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2} has already passed\. When do you swap gifts\?/, (t) => t.split("\n")[0].slice(0, 90)],
  [/^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2} has already passed\. Send DATE/, (t) => t.split("\n")[0].slice(0, 90)],
  [/^Last one: what's your name\?/, "Last one: what's your name? That's what your Santa will see."],
  [/^What name should people see\?/, "What name should people see? Just a first name is perfect."],
  [/^What name should your Secret Santa see\?/, "What name should your Secret Santa see? A first name is perfect."],
  [/^Hmm, I lost track of that exchange\./, "Hmm, I lost track of that exchange. Text JOIN and the code again?"],
  [/^🎄 "[\s\S]*" is ready/, "🎄 \"[group]\" is ready. You're in as [name].\nForward the next message to your group. Text WHO to see who's joined, and DRAW once 3 or more are in."],
  [/^Join our Secret Santa /, (t) => `Join our Secret Santa "[group]". Text JOIN [code]${tapLink(t)}`],
  [/^You're already in "/, (t) => `You're already in "[group]" as [name]. ${/Text GIFTEE to see who you have\.$/.test(t) ? "Text GIFTEE to see who you have." : "Sit tight until the draw."}`],
  [/^Names for "/, "Names for \"[group]\" were already drawn, so I can't add you to this one. Ask the organizer to start a new one with NEW."],
  [/^🎁 You're in "/, (t) => { const n = num(t, /with (\d+) (?:person|people) so far/); return `🎁 You're in "[group]" with ${n} ${n === "1" ? "person" : "people"} so far.\nTell your Santa what you'd like: text WISH and a few ideas, like WISH fuzzy socks, a mystery novel`; }],
  [/^Hi\b[\s\S]*?! You're in "/, "Hi [name]! You're in \"[group]\". HELP shows everything."],
  [/^🎅 Ho ho ho, I'm Santa in the Chat\./, "🎅 Ho ho ho, I'm Santa in the Chat. I run your Secret Santa by text: I draw names, keep them secret, pass along wishlists and let you ask your giftee questions anonymously.\nText NEW to start one, or JOIN and the code a friend sent you."],
  [/^Let's set it up\./, "Let's set it up. What should we call it? (like \"Roommates\" or \"Office Elves\")"],
  [/^Send JOIN and the code/, "Send JOIN and the code, like JOIN [code]."],
  [/^I couldn't find /, "I couldn't find [code]. Double-check the code with whoever sent it?"],
  [/^Found "/, "Found \"[group]\" 🎄 What name should your Secret Santa see?"],
  [/^You're not in a Secret Santa yet\./, "You're not in a Secret Santa yet. Text NEW to start one, or JOIN and a code."],
  [/^Only the organizer/, (t) => (/can send nudges\.$/.test(t) ? "Only the organizer can send nudges." : "Only the organizer can do that.")],
  [/^Your wishlist: /, "Your wishlist: [wishlist]\nSend WISH and new ideas to replace it."],
  [/^Send WISH and a few ideas/, "Send WISH and a few ideas, like WISH cozy socks, a mystery novel, anything matcha."],
  [/^Saved your wishlist(?: to [^\n]*?)? 📝/, (t) => `Saved your wishlist${/^Saved your wishlist to /.test(t) ? " to [group]" : ""} 📝 ${/^[^\n]*? 📝 Your Santa just got it\./.test(t) ? "Your Santa just got it." : "Your Santa gets it the moment names are drawn."}`],
  [/^🎁 [\s\S]*? answered:\n"/, "🎁 [name] answered:\n\"[answer]\""],
  [/^🎁 Your giftee /, "🎁 Your giftee [name] updated their wishlist: [wishlist]"],
  [/^Names aren't drawn yet\. I'll text you/, "Names aren't drawn yet. I'll text you the moment they are."],
  [/^🤫 [\s\S]*?: you're Secret Santa for /, (t) => `🤫 [group]: you're Secret Santa for [name].\n${/\nTheir wishlist: /.test(t) ? "Their wishlist: [wishlist]" : "No wishlist yet. I'll text you the moment they add one."}`],
  [/^"[\s\S]*?" has \d+ in\. Text WHO/, (t) => `"[group]" has ${num(t, / has (\d+) in\. Text WHO, DRAW when ready, or HELP\.$/)} in. Text WHO, DRAW when ready, or HELP.`],
  [/^"[\s\S]*?": \d+ in \(/, (t) => { const n = num(t, /": (\d+) in \(/); return `"[group]": ${n} in (${nameList(n)}).`; }],
  [/^Send BUDGET and a number/, "Send BUDGET and a number, like BUDGET 30."],
  [/^Budget set to \$\d{1,5}\.$/, (t) => t],
  [/^Budget for [\s\S]+ set to \$\d{1,5}\.$/, (t) => `Budget for [group] set to $${num(t, / set to \$(\d{1,5})\.$/)}.`],
  [/^No budget limit\.$/, "No budget limit."],
  [/^No budget limit for [\s\S]+\.$/, "No budget limit for [group]."],
  [/^Send DATE and a day/, "Send DATE and a day, like DATE Dec 24."],
  [new RegExp(`^Gift swap set for ${DATE_RE.source}\\.$`), (t) => t],
  [new RegExp(`^Gift swap for [\\s\\S]+ set for ${DATE_RE.source}\\.$`), (t) => `Gift swap for [group] set for ${t.match(DATE_RE)[0]}.`],
  [/^Send EXCLUDE and two names/, "Send EXCLUDE and two names, like EXCLUDE Sam and Alex. They won't draw each other."],
  [/^I need two people who've joined\./, "I need two people who've joined. In so far: [names]."],
  [/^I need someone who's joined\./, "I need someone who's joined. In so far: [names]."],
  [/^Send UNEXCLUDE and a name/, "Send UNEXCLUDE and a name, like UNEXCLUDE Sam, and they can draw anyone again."],
  [/^I can't add that one:/, "I can't add that one: no fair draw would be left. Get more people to join, or text EXCLUDE NONE to clear the others."],
  [/^There are no exclusions to clear\./, "There are no exclusions to clear. Anyone can draw anyone."],
  [/^Cleared all exclusions\./, "Cleared all exclusions. Anyone can draw anyone now."],
  [/^Okay, [\s\S]+? can draw anyone again\.$/, "Okay, [name] can draw anyone again."],
  [/^Okay, [\s\S]+? can draw each other again\.$/, "Okay, [name] and [name] can draw each other again."],
  [/^Names are already drawn, so exclusions/, "Names are already drawn, so exclusions won't change anything now."],
  [/^Got it: /, "Got it: [name] and [name] won't draw each other."],
  [/^Names are already drawn\. Text GIFTEE/, "Names are already drawn. Text GIFTEE to see yours."],
  [/^I need at least 3 people to draw\./, (t) => `I need at least 3 people to draw. ${/ texted STOP, so only /.test(t) ? `[names] texted STOP, so only ${num(t, /so only (\d+) can take part/)} can take part.` : `${num(t, /to draw\. (\d+) in so far/)} in so far.`} Forward this:\nJoin our Secret Santa "[group]". Text JOIN [code]${tapLink(t)}`],
  [/^Those exclusions make a fair draw impossible/, "Those exclusions make a fair draw impossible right now. Text EXCLUDE NONE to clear them, UNEXCLUDE and a name to free one person up, or get more people to join."],
  [/^Want to know their size or favorite color\?/, "Want to know their size or favorite color? Text ASK and your question. I'll ask them without saying it's you."],
  [/^🎄 Names drawn for \d+ people[^\n!]*!/, (t) => `🎄 Names drawn for ${num(t, /^🎄 Names drawn for (\d+) people/)} people${/^🎄 Names drawn for \d+ people in /.test(t) ? " in [group]" : ""}! Everyone just got their person in a private text, hidden under invisible ink. I never show anyone the full list.`],
  [/^Wait for the draw first/, "Wait for the draw first, then ASK goes to your giftee."],
  [/^Send ASK and your question/, "Send ASK and your question, like ASK what's your shoe size?"],
  [/^🎅 Your Secret Santa in /, "🎅 Your Secret Santa in \"[group]\" asks:\n\"[question]\"\nText ANSWER and your reply. I'll pass it back without telling you who asked."],
  [/^Sent to [\s\S]*? anonymously\./, "Sent to [name] anonymously. I'll text you their answer."],
  [/^Nobody's asked you anything yet\./, "Nobody's asked you anything yet. When your Secret Santa does, I'll text you."],
  [/^Send ANSWER and your reply/, "Send ANSWER and your reply, like ANSWER size 9, and I love green."],
  [/^Passed along\. Your secret's safe/, "Passed along. Your secret's safe 🤫"],
  [/^Names aren't drawn yet, so there's nothing to buy/, "Names aren't drawn yet, so there's nothing to buy just yet."],
  [/^Nice 🎁 Marked as bought[^\n]*?\. \d+ of \d+ gifts/, (t) => `Nice 🎁 Marked as bought${/^Nice 🎁 Marked as bought in /.test(t) ? " in [group]" : ""}. ${num(t, / (\d+) of \d+ gifts/)} of ${num(t, / \d+ of (\d+) gifts/)} gifts are ready.`],
  [/^Draw names first, then REMIND/, "Draw names first, then REMIND nudges anyone who hasn't bought yet."],
  [/^Nudged \d+ /, (t) => `Nudged ${num(t, /^Nudged (\d+) /)} who haven't bought yet. I didn't say who reminded them.${/ texted STOP, so I left them out\./.test(t) ? ` ${num(t, / (\d+) more /)} more texted STOP, so I left them out.` : ""}`],
  [/^Nobody to nudge\./, (t) => `Nobody to nudge. ${num(t, / (\d+) more /)} more texted STOP, so I left them out.`],
  [/^You'd texted STOP before names were drawn/, "You'd texted STOP before names were drawn for \"[group]\", so you're not in this one. Text NEW to start your own."],
  [/^Sorry, [\s\S]*? has left this Secret Santa, so I can't pass your question along\.$/, "Sorry, [name] has left this Secret Santa, so I can't pass your question along."],
  [/^Sorry, your Santa has left this Secret Santa/, "Sorry, your Santa has left this Secret Santa, so I can't pass that along."],
  [/^Everyone's bought their gift already/, "Everyone's bought their gift already 🎉"],
  [/^🎄 Anytime! HELP/, "🎄 Anytime! HELP shows everything I can do."],
  [/^🎄 Anytime!$/, "🎄 Anytime!"],
  [/^I run Secret Santa by text/, "I run Secret Santa by text 🎅 Text NEW to start one, or JOIN and the code a friend sent you. HELP shows everything."],
  [/^You're in "[\s\S]*?"\. Text WISH/, "You're in \"[group]\". Text WISH and some ideas for your Santa, or HELP."],
  [/^Not sure what you meant\./, "Not sure what you meant. Try GIFTEE, ASK + a question, WISH + ideas, BOUGHT, or HELP."],
  [/^Okay, I won't text you again\./, "Okay, I won't text you again. Text START anytime to come back."],
  [/^Want me to ask your giftee that, without your name\? Reply YES\.$/, (t) => t],
  [/^Okay, I won't send it\./, "Okay, I won't send it. Text ASK and a question anytime."],
  [/^Hmm, I can't send that one anymore\./, "Hmm, I can't send that one anymore. Text ASK and your question to try again."],
  [/^Okay, marked as not bought yet\./, "Okay, marked as not bought yet. Text BOUGHT once it is."],
  [/^That's the one secret I keep/, "That's the one secret I keep 🤫 You'll find out at the swap."],
  [/^The budget is \$\d{1,5} a gift\.$/, (t) => t],
  [/^There's no budget set\./, "There's no budget set."],
  [new RegExp(`^The swap is ${DATE_RE.source}\\.$`), (t) => t],
  [/^There's no swap date yet\./, "There's no swap date yet."],
  [/^I can't add people myself:/, "I can't add people myself: [name] joins by texting me from their own phone. Forward them the next message."],
  [/^Names are already drawn for "/, "Names are already drawn for \"[group]\", so nobody new can join. Text NEW to start another one."],
  [/^You're signed up for Santa in your group chat, 99 cents per group\./, "You're signed up for Santa in your group chat, 99 cents per group. Nothing is charged now, and I'll text you before anything costs money. Group chats are free while we test: add me to a group and say \"start a secret santa\"."],
  [/^You're already signed up\./, "You're already signed up."],
  [/^🎅 Text me GROUP in a private chat/, "🎅 Text me GROUP in a private chat and I'll sign you up for Santa in your group chat."],
  // Group chat posts
  [/^🎅 In here I keep it simple/, "🎅 In here I keep it simple: say \"start a secret santa\", \"in\" or \"who's in\". Everything secret happens in a private text with me."],
  [/^Okay, I'll stay quiet in this group\./, "Okay, I'll stay quiet in this group. Private texts with me still work. Say START here to bring me back."],
  [/^🎄 Names are drawn! Check your private texts/, "🎄 Names are drawn! Check your private texts from me. Swipe to reveal who you got 🤫"],
  [/^🎄 Names are already drawn\. Check your private texts/, "🎄 Names are already drawn. Check your private texts from me 🤫"],
  [/^Thanks! Text me FEEDBACK in a private chat/, "Thanks! Text me FEEDBACK in a private chat, not the group, and I'll pass your note to the team."],
  [/^🎅 Secret Santa is already on here/, (t) => `🎅 Secret Santa is already on here. Join in a private text so nobody sees who you get: ${JOIN_HOW(t)}`],
  [/^🎅 Secret Santa is on!/, (t) => `🎅 Secret Santa is on! Join in a private text so nobody sees who you get: ${JOIN_HOW(t)}\nThe organizer: join too, then text me DRAW once everyone's in.`],
  [/^Names are already drawn for this one/, "Names are already drawn for this one, so I can't add anyone new. Sorry! 🎄"],
  [/^You're already in! 🎄/, "You're already in! 🎄 Watch your private texts for the draw."],
  [/^🎁 Join in a private text/, (t) => `🎁 Join in a private text so nobody sees who you get: ${JOIN_HOW(t)}`],
  [/^🎄 Nobody's in yet\./, (t) => `🎄 Nobody's in yet. Be the first: ${JOIN_HOW(t)}`],
  [/^🎄 Names are drawn for \d+: /, (t) => { const n = num(t, /drawn for (\d+): /); return `🎄 Names are drawn for ${n}: ${nameList(n)}.`; }],
  [/^🎄 \d+ in so far: /, (t) => { const n = num(t, /^🎄 (\d+) in so far: /); return `🎄 ${n} in so far: ${nameList(n)}.`; }],
  [/^🤫 I only draw names in private/, "🤫 I only draw names in private so nothing leaks. The organizer can text me DRAW in a private chat."],
  [/^Nudges start after the draw/, "Nudges start after the draw 🎄"],
  [/^🔔 Gentle nudge from the North Pole/, "🔔 Gentle nudge from the North Pole: \"[group]\" is coming up. Bought your gift? Text me BOUGHT. Forgot who you have? Text me GIFTEE."],
  [/^🔔 Friendly nudge from the North Pole/, "🔔 Friendly nudge from the North Pole: \"[group]\" is coming up and your gift isn't marked bought yet. Text BOUGHT once it is, or GIFTEE to see who you have."],
  [/^🤫 Let's keep that private\. Text me (?:GIFTEE|WISH|WISHLIST|ASK|ANSWER|REPLY|BOUGHT|DONE|BUDGET|DATE|EXCLUDE) in a private chat instead\.$/, (t) => t],
  [/^🤫 Let's keep that private\./, "🤫 Let's keep that private. Text me in a private chat instead."],
  // Replies that start with a name. Late so they never shadow a reply above.
  [/^[\s\S]+ weren't kept apart from anyone\.$/, "[name] and [name] weren't kept apart from anyone."],
  [/^[\s\S]+ wasn't kept apart from anyone\.$/, "[name] wasn't kept apart from anyone."],
  [/^[\s\S]+ are already kept apart\.$/, "[name] and [name] are already kept apart."],
  // Organizer-only join notice. Late so it never shadows a reply above.
  [/^[\s\S]+ joined "[\s\S]*"\. \d+ in so far\./, (t) => `[name] joined "[group]". ${num(t, /"\. (\d+) in so far\./)} in so far.`],
];

// Santa's reply for the public mirror: rebuilt from fixed wording, or "[reply]" if it isn't a known template.
export function mirrorOut(text) {
  const t = String(text || "").trim();
  for (const [re, out] of OUT_RULES) if (re.test(t)) return typeof out === "function" ? out(t) : out;
  return "[reply]";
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

// Rate-limit id for a client IP: HMAC-SHA256 with MS_INGEST_KEY, 16 hex. The raw IP is never stored.
// A plain SHA-256 of an IP can be reversed by trying every IPv4 address, so without the key this uses
// a random key per process: limits then count per instance, but still never by a recoverable IP.
const ipFallbackKey = crypto.randomBytes(32);
export function hashIp(ip) {
  const key = (process.env.MS_INGEST_KEY || "").trim() || ipFallbackKey;
  return crypto.createHmac("sha256", key).update(String(ip || "")).digest("hex").slice(0, 16);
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
