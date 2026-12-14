// Fastest Top-10 Word Frequency Sprint in Node.
//
// Contract (from the bounty rules): read the only file in /input
// (/input/<id>.in), ASCII lowercase words a-z separated by whitespace
// (spaces, tabs, LFs, CRs in any runs, possibly at either end or absent),
// write the 10 most frequent words to /output/<id>.out, one per line as
// "<word> <count>", count descending then word lexicographically ascending
// (byte order; a word that begins another comes first). Fewer than 10
// distinct words: write all of them. Words can be 3,000 letters sharing
// 2,999-letter prefixes; counts can pass 65,535; "constructor" occurs;
// distinct words can collide under common 32-bit hashes, so a hash alone
// never decides identity -- the word bytes are always compared.
//
// Approach chosen by benchmarking candidates in bench.mjs on generated
// inputs shaped like the described tests (prose 1.55MiB/20k distinct,
// many-distinct 0.74MiB/88k distinct, small-vocab 1.19MiB/7 distinct,
// long-words 3.99MiB, tie-heavy 0.94MiB/38.4k distinct all tied).
// Best-of-7 ms, totals across the five shapes:
//   A latin1 split(/[^a-z]+/) + Map ............ ~196 ms (regex+allocs)
//   B latin1 manual scan + slice + Map ......... ~155 ms (string allocs)
//   C packed numeric Map keys + small array .... slower than D, and a
//      length-in-high-bits packing loses integer precision past 2^53
//   D custom open-addressing hash over bytes ... ~76 ms
//   E packed-integer key table ................. ~92 ms (float key math)
//   D3 D + occupied list + byte-compare top-10 . ~53 ms
//   D4 D3 without a stored-hash array .......... ~50 ms  <-- shipped
// Presizing the table near inputBytes/4 beat /6, /8, /12 and /16 in a
// sweep (the 88k-distinct shape punishes growth rehashing most).
//
// The shipped design: one pass over the raw Buffer, FNV-1a hash computed
// while scanning each word, open addressing with linear probing, entries
// stored as (offset, length, count) in parallel Int32Arrays -- no string
// is allocated for any word occurrence, and identity is decided by
// comparing the actual bytes, so hash collisions and "constructor" are
// harmless and counts are full 32-bit. An occupied-slot list lets the
// selection pass visit only real entries, and the bounded top-10 compares
// candidate words as bytes in the input buffer, decoding only the final
// ten words to build the output.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const inputName = readdirSync('/input')[0];
const buf = readFileSync('/input/' + inputName);
const n = buf.length;

// Table presized from input size: distinct words cannot exceed roughly
// one per few bytes, and avoiding growth rehashes matters more than the
// (cheap, typed-array) zeroing of a larger table.
let cap = 1024;
while (cap < n / 4 && cap < (1 << 19)) cap <<= 1;
let mask = cap - 1;
let offs = new Int32Array(cap).fill(-1); // word offset in buf, -1 = empty
let lens = new Int32Array(cap); // word length
let counts = new Int32Array(cap); // occurrence count (passes 65,535)
let used = new Int32Array(1024); // occupied slots, for selection
let size = 0;

function grow() {
  const oOff = offs, oLen = lens, oCnt = counts;
  cap <<= 1;
  mask = cap - 1;
  offs = new Int32Array(cap).fill(-1);
  lens = new Int32Array(cap);
  counts = new Int32Array(cap);
  for (let u = 0; u < size; u++) {
    const j = used[u];
    let h = 2166136261;
    const o = oOff[j];
    for (let t = 0; t < oLen[j]; t++) {
      h ^= buf[o + t];
      h = Math.imul(h, 16777619);
    }
    let slot = h & mask;
    while (offs[slot] >= 0) slot = (slot + 1) & mask;
    offs[slot] = o;
    lens[slot] = oLen[j];
    counts[slot] = oCnt[j];
    used[u] = slot;
  }
}

let i = 0;
while (i < n) {
  let b = buf[i];
  if (b < 97 || b > 122) { i++; continue; } // whitespace between words
  const start = i;
  let h = 2166136261; // FNV-1a offset basis
  while (i < n && (b = buf[i]) >= 97 && b <= 122) {
    h ^= b;
    h = Math.imul(h, 16777619); // FNV prime
    i++;
  }
  const len = i - start;
  let slot = h & mask;
  for (;;) {
    const o = offs[slot];
    if (o < 0) {
      offs[slot] = start;
      lens[slot] = len;
      counts[slot] = 1;
      if (size === used.length) {
        const nu = new Int32Array(used.length * 2);
        nu.set(used);
        used = nu;
      }
      used[size++] = slot;
      if (size * 10 > cap * 7) grow();
      break;
    }
    if (lens[slot] === len) {
      // Same length: identity is the bytes themselves, never the hash,
      // so colliding words (and 3,000-letter shared prefixes) stay apart.
      let same = true;
      for (let k = 0; k < len; k++) {
        if (buf[o + k] !== buf[start + k]) { same = false; break; }
      }
      if (same) { counts[slot]++; break; }
    }
    slot = (slot + 1) & mask;
  }
}

// Bounded top-10 over occupied slots only, best first. Ordering: count
// descending, then word bytes ascending (shorter prefix word first).
function wordCmp(s1, s2) {
  const o1 = offs[s1], o2 = offs[s2];
  const l = Math.min(lens[s1], lens[s2]);
  for (let k = 0; k < l; k++) {
    const d = buf[o1 + k] - buf[o2 + k];
    if (d !== 0) return d;
  }
  return lens[s1] - lens[s2];
}

const top = [];
for (let u = 0; u < size; u++) {
  const slot = used[u];
  const c = counts[slot];
  if (top.length === 10) {
    const last = top[9];
    // Reject by count first; on a tie at 10th, only a lexicographically
    // smaller word displaces the current 10th.
    if (c < counts[last] || (c === counts[last] && wordCmp(slot, last) >= 0)) continue;
  }
  let pos = top.length < 10 ? top.length : 9;
  while (pos > 0) {
    const p = top[pos - 1];
    if (counts[p] > c || (counts[p] === c && wordCmp(p, slot) < 0)) break;
    pos--;
  }
  // Shift weaker entries down by hand (at most 9 moves, no allocation).
  const newLen = top.length < 10 ? top.length + 1 : 10;
  for (let j = newLen - 1; j > pos; j--) top[j] = top[j - 1];
  top[pos] = slot;
  top.length = newLen;
}

let out = '';
for (const s of top) {
  out += buf.toString('latin1', offs[s], offs[s] + lens[s]) + ' ' + counts[s] + '\n';
}
writeFileSync('/output/' + inputName.replace(/\.in$/, '.out'), out);
