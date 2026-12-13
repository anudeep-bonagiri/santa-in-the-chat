// Plain-English phrases and command typos, read with fixed rules. No AI model, nothing random.
// readIntent returns { word, rest, how } for the brain to run as that command, or null.
// how is "phrase" or "typo", so the brain can say what it did instead of guessing silently.

// Edit distance where swapping two neighbouring letters counts as one edit ("joni" is one away from "join").
export function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

// Exact command words. A typo is only guessed for a word that isn't one of these.
export const COMMANDS = new Set([
  "start", "hi", "hey", "hello", "help", "commands", "new", "join", "wish", "wishlist", "giftee", "who", "status",
  "budget", "date", "exclude", "unexclude", "draw", "ask", "answer", "reply", "bought", "done", "remind", "feedback",
  "stop", "cancel", "group", "signup", "yes", "no",
]);

// Commands a typo can map to. "alone": only when the whole text is that one word, because the command acts
// right away (a DRAW can't be undone). "code": only with a join code in the text. "any": arguments allowed.
const TYPO_TARGETS = {
  join: "code", wish: "any", wishlist: "any", giftee: "alone", bought: "alone", draw: "alone", remind: "alone",
  budget: "any", exclude: "any", unexclude: "any", answer: "any", help: "alone", start: "alone", feedback: "any",
};
// Real words that sit one or two letters from a command. Never read as typos.
const NOT_TYPOS = new Set([
  "with", "wise", "wash", "wisp", "fish", "dish", "wished", "john", "joan", "coin", "drew", "brew", "crew", "grew",
  "dram", "drag", "dray", "brought", "sought", "fought", "nought", "ought", "bough", "include", "included", "budge",
  "answered", "answers", "rewind", "remand", "gifted",
]);

function typo(word) {
  if (word.length < 4 || COMMANDS.has(word) || NOT_TYPOS.has(word) || !/^[a-z]+$/.test(word)) return null;
  let best = null, bestD = Infinity, tie = false;
  for (const cmd of Object.keys(TYPO_TARGETS)) {
    const d = editDistance(word, cmd);
    if (d > (cmd.length >= 6 ? 2 : 1)) continue;
    const canon = cmd === "wishlist" ? "wish" : cmd;
    if (d < bestD) { best = canon; bestD = d; tie = false; } else if (d === bestD && canon !== best) tie = true;
  }
  return best && !tie ? best : null;
}

const GIFT = "(?:it|them|the gift|their gift|my gift|the present|a gift|a present|something|everything)";
const BOUGHT_RE = [
  new RegExp(`^(?:(?:i|we)(?:'ve| have)?\\s+)?(?:just\\s+|already\\s+|finally\\s+)?(?:bought|purchased)(?:\\s+${GIFT})?(?:\\s+already)?$`),
  new RegExp(`^(?:(?:i|we)(?:'ve| have)?\\s+)?(?:just\\s+|already\\s+|finally\\s+)?(?:got|ordered|picked up|found|wrapped)\\s+${GIFT}(?:\\s+already)?$`),
  /^(?:gift|present)(?:'s| is| was)?\s+(?:bought|done|wrapped)$/,
];
const UNBOUGHT_RE = /^(?:not bought|unbought|un-bought|undo bought|haven'?t bought(?: it)?(?: yet)?|i haven'?t bought(?: it)?(?: yet)?)$/;
const GIFTEE_RE = /^(?:so\s+|wait\s+|remind me\s+|hey\s+)?(?:who(?:'s| is|s)\s+my\s+(?:person|giftee|match|pick|draw|secret santa person|secret santa giftee)|who\s+(?:am i|do i|did i)\s+(?:buying|shopping|getting|get|have|got|draw|drew|pick|picked|gifting)(?:\s+(?:a gift|a present|something|gifts?))?(?:\s+for)?|my\s+(?:person|giftee))$/;
const SECRET_RE = /\b(?:who(?:'s| is|s)? my (?:secret )?santa|who (?:has|got|drew|picked) me|who(?:'s| is) (?:buying|shopping) (?:for )?me)\b/;
const HOW_RE = /^(?:how does (?:this|it|santa) work|how do(?:es)? (?:i|we) (?:use|play) (?:this|it)|what can you do|what do i do now|what do i do|what now)$/;
const BUDGET_Q_RE = /\b(?:what(?:'s| is) the budget|how much (?:should|can|do|are) (?:i|we) (?:spend|supposed to spend)|(?:is there a|any) (?:budget|spending limit|price limit)|spending limit|price limit)\b/;
const DATE_Q_RE = /\b(?:when(?:'s| is) the (?:swap|exchange|party|gift swap)|what(?:'s| is) the (?:date|swap date)|when do we (?:swap|exchange|open)|swap date)\b/;
const NOT_A_WISH = /^(?:to|you|in|out|it|that|this|santa|names?|the names|a new|a different|help|more|less|my giftee|a refund)\b/;

// text: the message as typed, outer quotes already trimmed.
export function readIntent(text) {
  const t = String(text || "").replace(/[‘’]/g, "'").trim();
  const q = t.toLowerCase().replace(/[\s?!.]+$/, "").replace(/\s+/g, " ");
  const phrase = (word, rest = "") => ({ word, rest, how: "phrase" });

  if (q === "got it") return phrase("bought", "ack");
  if (BOUGHT_RE.some((re) => re.test(q))) return phrase("bought");
  if (UNBOUGHT_RE.test(q)) return phrase("unbought");
  if (GIFTEE_RE.test(q)) return phrase("giftee");
  if (SECRET_RE.test(q)) return phrase("?santa");
  if (HOW_RE.test(q)) return phrase("help");
  if (BUDGET_Q_RE.test(q)) return phrase("?budget");
  if (DATE_Q_RE.test(q)) return phrase("?date");

  // Wishlists, keeping the person's own capitals.
  let m = t.match(/^(?:my\s+)?wish\s?list\s*(?:is|:|=|-)\s*(\S[\s\S]*)$/i) || t.match(/^(?:all\s+)?i\s+(?:really\s+)?want(?:\s+for christmas)?(?:\s+is)?\s+(\S[\s\S]*)$/i)
    || t.match(/^i(?:'d| would)\s+(?:really\s+)?(?:like|love)\s+(\S[\s\S]*)$/i) || t.match(/^for christmas,?\s+i\s+(?:want|would like|'d like)\s+(\S[\s\S]*)$/i);
  if (m && !NOT_A_WISH.test(m[1].toLowerCase())) return phrase("wish", m[1].replace(/[.!]+$/, "").trim());
  m = t.match(/^add\s+(\S[\s\S]*?)\s+to\s+(?:my\s+)?wish\s?list[.!]*$/i);
  if (m) return phrase("wish+", m[1].trim());

  // "can I add grandma", "add Sam": people join from their own phone.
  m = q.match(/^(?:(?:can|could|may|how (?:do|can|should)) (?:i|we|you) |please |pls )?(?:add|invite) (?:my )?([\p{L}' -]{1,30}?)(?: (?:to|into) (?:the|our|this|my) (?:exchange|group|secret santa|list|one))?(?: please)?$/u);
  if (m && m[1].trim().split(/\s+/).length <= 3) return phrase("add", m[1].trim());

  // Command typos: the first word, 4 or more letters, one or two edits from a command.
  const words = q.split(" ");
  const fix = typo(words[0]);
  if (!fix) return null;
  const kind = TYPO_TARGETS[fix];
  const rest = t.slice(t.split(/\s+/)[0].length).trim();
  if (kind === "alone" && words.length > 1) return null;
  if (kind === "code" && !/\b[a-z]{3,5}[\s-]?\d{4}\b/i.test(rest)) return null;
  return { word: fix, rest, how: "typo" };
}
