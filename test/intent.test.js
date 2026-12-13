import { test } from "node:test";
import assert from "node:assert/strict";
import { readIntent, editDistance } from "../lib/intent.js";

const as = (t) => { const r = readIntent(t); return r ? [r.word, r.rest, r.how] : null; };

test("edit distance counts a swap of neighbours as one edit", () => {
  assert.equal(editDistance("joni", "join"), 1);
  assert.equal(editDistance("draww", "draw"), 1);
  assert.equal(editDistance("gifte", "giftee"), 1);
  assert.equal(editDistance("budgte", "budget"), 1);
  assert.equal(editDistance("kitten", "sitting"), 3);
});

test("plain-English phrases map to commands", () => {
  for (const t of ["I bought it", "bought", "i've bought the gift", "Got the gift!", "I just ordered it", "gift is wrapped"]) assert.deepEqual(as(t), ["bought", "", "phrase"], t);
  assert.deepEqual(as("got it"), ["bought", "ack", "phrase"]);
  for (const t of ["not bought", "I haven't bought it yet"]) assert.deepEqual(as(t), ["unbought", "", "phrase"], t);
  for (const t of ["who am I buying for?", "Who do I have", "who's my person", "whos my person?", "who’s my giftee", "my giftee", "who am i getting a gift for"]) assert.deepEqual(as(t), ["giftee", "", "phrase"], t);
  assert.deepEqual(as("my wishlist is Fuzzy socks, a mystery novel"), ["wish", "Fuzzy socks, a mystery novel", "phrase"]);
  assert.deepEqual(as("I want a LEGO set"), ["wish", "a LEGO set", "phrase"]);
  assert.deepEqual(as("wishlist: books"), ["wish", "books", "phrase"]);
  assert.deepEqual(as("all I want for christmas is socks!"), ["wish", "socks", "phrase"]);
  assert.deepEqual(as("add matcha to my wishlist"), ["wish+", "matcha", "phrase"]);
  for (const t of ["I want to change the date", "i want in", "I'd like a new exchange", "I want you to draw"]) assert.equal(readIntent(t), null, t);
  assert.deepEqual(as("can I add grandma?"), ["add", "grandma", "phrase"]);
  assert.deepEqual(as("Add Sam"), ["add", "sam", "phrase"]);
  assert.deepEqual(as("who's my secret santa?"), ["?santa", "", "phrase"]);
  assert.deepEqual(as("what's the budget?"), ["?budget", "", "phrase"]);
  assert.deepEqual(as("when is the swap?"), ["?date", "", "phrase"]);
  assert.deepEqual(as("how does this work?"), ["help", "", "phrase"]);
});

test("typos of 4+ letter commands are read, but never real words or risky guesses", () => {
  assert.deepEqual(as("joni ELF-1234"), ["join", "ELF-1234", "typo"]);
  assert.deepEqual(as("draww"), ["draw", "", "typo"]);
  assert.deepEqual(as("gifte"), ["giftee", "", "typo"]);
  assert.deepEqual(as("wsih fuzzy socks"), ["wish", "fuzzy socks", "typo"]);
  assert.deepEqual(as("budgte 30"), ["budget", "30", "typo"]);
  assert.deepEqual(as("exlcude Sam and Alex"), ["exclude", "Sam and Alex", "typo"]);
  // A command that acts at once is only guessed when it's the whole message; JOIN needs a code.
  assert.equal(readIntent("draww now please"), null);
  assert.equal(readIntent("joni"), null);
  // Real words near commands, short words, and exact commands are left alone.
  for (const t of ["with my family", "Drew says hi", "drew", "include sam", "brought it", "answered her", "fish", "dat", "draw", "join ELF-1234"]) assert.equal(readIntent(t), null, t);
});
