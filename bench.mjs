// Candidate approaches benchmarked in-session before choosing the shipped one.
// A: latin1 string + split(/[^a-z]+/) + Map + bounded top-10
// B: latin1 string manual scan + slice + Map + bounded top-10
// C: Buffer byte scan, pack <=10-letter words into a numeric Map key
//    (5 bits/letter + length), 1-2 letter words in a direct array,
//    longer words in a string Map; bounded top-10 over all three stores
// D: Buffer byte scan + custom open-addressing hash table over byte ranges

export function top10FromMap(map) {
  const top = []; // [word, count] kept sorted best-first, max 10
  for (const [w, c] of map) insertTop(top, w, c);
  return top;
}
export function insertTop(top, w, c) {
  if (top.length === 10) {
    const last = top[9];
    if (c < last[1] || (c === last[1] && w >= last[0])) return;
  }
  let i = top.length < 10 ? top.length : 9;
  while (i > 0) {
    const p = top[i - 1];
    if (p[1] > c || (p[1] === c && p[0] < w)) break;
    i--;
  }
  top.splice(i, 0, [w, c]);
  if (top.length > 10) top.length = 10;
}

export function candA(buf) {
  const s = buf.toString('latin1');
  const parts = s.split(/[^a-z]+/);
  const map = new Map();
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    if (w) map.set(w, (map.get(w) || 0) + 1);
  }
  return top10FromMap(map);
}

export function candB(buf) {
  const s = buf.toString('latin1');
  const map = new Map();
  const n = s.length;
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const code = i < n ? s.charCodeAt(i) : 32;
    if (code >= 97 && code <= 122) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      const w = s.slice(start, i);
      map.set(w, (map.get(w) || 0) + 1);
      start = -1;
    }
  }
  return top10FromMap(map);
}

export function candC(buf) {
  const small = new Int32Array(26 + 26 * 26); // 1 and 2 letter words
  const packed = new Map(); // numeric key -> count, words of 3..10 letters
  const long = new Map(); // string -> count, words over 10 letters
  const n = buf.length;
  let i = 0;
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const start = i;
    let key = 0;
    let len = 0;
    while (i < n && (b = buf[i]) >= 97 && b <= 122) {
      if (len < 10) key = key * 32 + (b - 96);
      len++;
      i++;
    }
    if (len === 1) small[buf[start] - 97]++;
    else if (len === 2) small[26 + (buf[start] - 97) * 26 + (buf[start + 1] - 97)]++;
    else if (len <= 10) {
      const k = key + len * 1125899906842624; // len in high bits (2^50)
      packed.set(k, (packed.get(k) || 0) + 1);
    } else {
      const w = buf.toString('latin1', start, i);
      long.set(w, (long.get(w) || 0) + 1);
    }
  }
  const top = [];
  for (let j = 0; j < 26; j++) if (small[j]) insertTop(top, String.fromCharCode(97 + j), small[j]);
  for (let j = 0; j < 676; j++) {
    const c = small[26 + j];
    if (c) insertTop(top, String.fromCharCode(97 + ((j / 26) | 0), 97 + (j % 26)), c);
  }
  for (const [k, c] of packed) {
    // cheap reject before decoding the word
    if (top.length === 10 && c < top[9][1]) continue;
    const len = Math.floor(k / 1125899906842624);
    let key = k - len * 1125899906842624;
    const chars = new Array(len);
    for (let j = len - 1; j >= 0; j--) { chars[j] = 96 + (key % 32); key = Math.floor(key / 32); }
    insertTop(top, String.fromCharCode(...chars), c);
  }
  for (const [w, c] of long) insertTop(top, w, c);
  return top;
}

export function candD(buf) {
  // Open addressing; entries store offset/len/count in parallel arrays.
  let cap = 1 << 16;
  let mask = cap - 1;
  let offs = new Int32Array(cap).fill(-1);
  let lens = new Int32Array(cap);
  let counts = new Int32Array(cap);
  let size = 0;
  const n = buf.length;
  let i = 0;
  const grow = () => {
    const oOff = offs, oLen = lens, oCnt = counts;
    cap <<= 1; mask = cap - 1;
    offs = new Int32Array(cap).fill(-1); lens = new Int32Array(cap); counts = new Int32Array(cap);
    for (let j = 0; j < oOff.length; j++) {
      if (oOff[j] < 0) continue;
      let h = 2166136261;
      for (let k = 0; k < oLen[j]; k++) { h ^= buf[oOff[j] + k]; h = Math.imul(h, 16777619); }
      let slot = h & mask;
      while (offs[slot] >= 0) slot = (slot + 1) & mask;
      offs[slot] = oOff[j]; lens[slot] = oLen[j]; counts[slot] = oCnt[j];
    }
  };
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const start = i;
    let h = 2166136261;
    while (i < n && (b = buf[i]) >= 97 && b <= 122) {
      h ^= b; h = Math.imul(h, 16777619); i++;
    }
    const len = i - start;
    let slot = h & mask;
    for (;;) {
      const o = offs[slot];
      if (o < 0) {
        offs[slot] = start; lens[slot] = len; counts[slot] = 1;
        if (++size * 2 > cap) grow();
        break;
      }
      if (lens[slot] === len) {
        let same = true;
        for (let k = 0; k < len; k++) if (buf[o + k] !== buf[start + k]) { same = false; break; }
        if (same) { counts[slot]++; break; }
      }
      slot = (slot + 1) & mask;
    }
  }
  const top = [];
  for (let j = 0; j < cap; j++) {
    if (offs[j] < 0) continue;
    if (top.length === 10 && counts[j] < top[9][1]) continue;
    insertTop(top, buf.toString('latin1', offs[j], offs[j] + lens[j]), counts[j]);
  }
  return top;
}

// ---- data generation: shapes mirroring the described hidden tests ----
function rng(seed) { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296; }
function word(rand, min, max) {
  const len = min + ((rand() * (max - min + 1)) | 0);
  let w = '';
  for (let i = 0; i < len; i++) w += String.fromCharCode(97 + ((rand() * 26) | 0));
  return w;
}
export function genProse() { // ~1.5MB, 20k distinct, zipf-ish
  const rand = rng(42); const vocab = [];
  for (let i = 0; i < 20000; i++) vocab.push(word(rand, 2, 11));
  const out = [];
  for (let i = 0; i < 220000; i++) {
    const idx = Math.min(19999, (20000 * Math.pow(rand(), 3)) | 0);
    out.push(vocab[idx]);
  }
  return Buffer.from(out.join(' ') + '\n');
}
export function genManyDistinct() { // ~0.8MB, 88k distinct of 91k words
  const rand = rng(7); const seen = new Set(); const out = [];
  while (out.length < 88000) { const w = word(rand, 5, 10); if (!seen.has(w)) { seen.add(w); out.push(w); } }
  for (let i = 0; i < 3050; i++) out.push(out[(rand() * 88000) | 0]);
  return Buffer.from(out.join(' ') + '\n');
}
export function genSmallVocab() { // ~1.4MB, 7 distinct short words
  const rand = rng(3); const vocab = ['a', 'be', 'cat', 'do', 'egg', 'fox', 'go'];
  const out = [];
  for (let i = 0; i < 430000; i++) out.push(vocab[Math.min(6, (7 * Math.pow(rand(), 2)) | 0)]);
  return Buffer.from(out.join(' ') + '\n');
}
export function genLongWords() { // ~3.9MB, 45k words avg ~86 letters, shared prefixes
  const rand = rng(9); const bases = [];
  for (let i = 0; i < 40; i++) bases.push(word(rand, 600, 2999));
  const out = [];
  for (let i = 0; i < 45000; i++) {
    const base = bases[(rand() * bases.length) | 0];
    const cut = 20 + ((rand() * 140) | 0);
    out.push(base.slice(0, cut) + String.fromCharCode(97 + ((rand() * 26) | 0)));
  }
  // a few truly long tied words
  for (let i = 0; i < 30; i++) out.push(bases[0].slice(0, 2999) + 'a', bases[0].slice(0, 2999) + 'b');
  return Buffer.from(out.join(' ') + '\n');
}

// E: open-addressing table keyed by packed integer for <=10-letter words
// (base-32 digits 1..26; value range alone determines length, exact in a
// double), byte-range compare for longer words. Presized from input length.
export function candE(buf) {
  let cap = 1024;
  while (cap < buf.length / 4 && cap < (1 << 20)) cap <<= 1;
  let mask = cap - 1;
  let keys = new Float64Array(cap); // 0 empty; >0 packed word; <0 -(offset+1) long word
  let lens = new Int32Array(cap);
  let counts = new Int32Array(cap);
  let size = 0;
  const n = buf.length;
  let i = 0;
  const grow = () => {
    const oK = keys, oL = lens, oC = counts;
    cap <<= 1; mask = cap - 1;
    keys = new Float64Array(cap); lens = new Int32Array(cap); counts = new Int32Array(cap);
    for (let j = 0; j < oK.length; j++) {
      const k = oK[j];
      if (k === 0) continue;
      let h;
      if (k > 0) h = Math.imul((k % 4294967296) ^ Math.floor(k / 4294967296), 2654435761);
      else { h = 2166136261; const o = -k - 1; for (let t = 0; t < oL[j]; t++) { h ^= buf[o + t]; h = Math.imul(h, 16777619); } }
      let slot = h & mask;
      while (keys[slot] !== 0) slot = (slot + 1) & mask;
      keys[slot] = k; lens[slot] = oL[j]; counts[slot] = oC[j];
    }
  };
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const start = i;
    let key = 0;
    let len = 0;
    while (i < n && (b = buf[i]) >= 97 && b <= 122) {
      if (len < 10) key = key * 32 + (b - 96);
      len++; i++;
    }
    if (len <= 10) {
      let slot = Math.imul((key % 4294967296) ^ Math.floor(key / 4294967296), 2654435761) & mask;
      for (;;) {
        const k = keys[slot];
        if (k === key) { counts[slot]++; break; }
        if (k === 0) {
          keys[slot] = key; lens[slot] = len; counts[slot] = 1;
          if (++size * 2 > cap) grow();
          break;
        }
        slot = (slot + 1) & mask;
      }
    } else {
      let h = 2166136261;
      for (let t = start; t < i; t++) { h ^= buf[t]; h = Math.imul(h, 16777619); }
      let slot = h & mask;
      for (;;) {
        const k = keys[slot];
        if (k === 0) {
          keys[slot] = -(start + 1); lens[slot] = len; counts[slot] = 1;
          if (++size * 2 > cap) grow();
          break;
        }
        if (k < 0 && lens[slot] === len) {
          const o = -k - 1;
          let same = true;
          for (let t = 0; t < len; t++) if (buf[o + t] !== buf[start + t]) { same = false; break; }
          if (same) { counts[slot]++; break; }
        }
        slot = (slot + 1) & mask;
      }
    }
  }
  const top = [];
  for (let j = 0; j < cap; j++) {
    const k = keys[j];
    if (k === 0) continue;
    const c = counts[j];
    if (top.length === 10 && c < top[9][1]) continue;
    let w;
    if (k > 0) {
      const len = lens[j];
      const chars = new Array(len);
      let key = k;
      for (let t = len - 1; t >= 0; t--) { chars[t] = 96 + (key % 32); key = Math.floor(key / 32); }
      w = String.fromCharCode(...chars);
    } else {
      w = buf.toString('latin1', -k - 1, -k - 1 + lens[j]);
    }
    insertTop(top, w, c);
  }
  return top;
}

// D2: candD presized from input length, stored hashes to skip byte compares
export function candD2(buf) {
  let cap = 1024;
  while (cap < buf.length / 4 && cap < (1 << 20)) cap <<= 1;
  let mask = cap - 1;
  let offs = new Int32Array(cap).fill(-1);
  let lens = new Int32Array(cap);
  let counts = new Int32Array(cap);
  let hashes = new Int32Array(cap);
  let size = 0;
  const n = buf.length;
  let i = 0;
  const grow = () => {
    const oO = offs, oL = lens, oC = counts, oH = hashes;
    cap <<= 1; mask = cap - 1;
    offs = new Int32Array(cap).fill(-1); lens = new Int32Array(cap);
    counts = new Int32Array(cap); hashes = new Int32Array(cap);
    for (let j = 0; j < oO.length; j++) {
      if (oO[j] < 0) continue;
      let slot = oH[j] & mask;
      while (offs[slot] >= 0) slot = (slot + 1) & mask;
      offs[slot] = oO[j]; lens[slot] = oL[j]; counts[slot] = oC[j]; hashes[slot] = oH[j];
    }
  };
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const start = i;
    let h = 2166136261;
    while (i < n && (b = buf[i]) >= 97 && b <= 122) {
      h ^= b; h = Math.imul(h, 16777619); i++;
    }
    const len = i - start;
    let slot = h & mask;
    for (;;) {
      const o = offs[slot];
      if (o < 0) {
        offs[slot] = start; lens[slot] = len; counts[slot] = 1; hashes[slot] = h;
        if (++size * 2 > cap) grow();
        break;
      }
      if (hashes[slot] === h && lens[slot] === len) {
        let same = true;
        for (let k = 0; k < len; k++) if (buf[o + k] !== buf[start + k]) { same = false; break; }
        if (same) { counts[slot]++; break; }
      }
      slot = (slot + 1) & mask;
    }
  }
  const top = [];
  for (let j = 0; j < cap; j++) {
    if (offs[j] < 0) continue;
    if (top.length === 10 && counts[j] < top[9][1]) continue;
    insertTop(top, buf.toString('latin1', offs[j], offs[j] + lens[j]), counts[j]);
  }
  return top;
}
export function genTieHeavy() { // 38.4k distinct, each 3 times
  const rand = rng(11); const seen = new Set(); const vocab = [];
  while (vocab.length < 38400) { const w = word(rand, 3, 12); if (!seen.has(w)) { seen.add(w); vocab.push(w); } }
  const out = [];
  for (let r = 0; r < 3; r++) for (const w of vocab) out.push(w);
  return Buffer.from(out.join('\n') + '\n');
}

// D3: D2 + occupied-slot list (selection scans entries, not capacity),
// cap ~ n/8, grow at 70% load, top-10 by slot index with byte compares
// (no string is decoded until the final ten).
export function candD3(buf) {
  let cap = 1024;
  while (cap < buf.length / 8 && cap < (1 << 19)) cap <<= 1;
  let mask = cap - 1;
  let offs = new Int32Array(cap).fill(-1);
  let lens = new Int32Array(cap);
  let counts = new Int32Array(cap);
  let hashes = new Int32Array(cap);
  let used = new Int32Array(1024);
  let size = 0;
  const n = buf.length;
  let i = 0;
  const grow = () => {
    const oO = offs, oL = lens, oC = counts, oH = hashes;
    cap <<= 1; mask = cap - 1;
    offs = new Int32Array(cap).fill(-1); lens = new Int32Array(cap);
    counts = new Int32Array(cap); hashes = new Int32Array(cap);
    for (let u = 0; u < size; u++) {
      const j = used[u];
      let slot = oH[j] & mask;
      while (offs[slot] >= 0) slot = (slot + 1) & mask;
      offs[slot] = oO[j]; lens[slot] = oL[j]; counts[slot] = oC[j]; hashes[slot] = oH[j];
      used[u] = slot;
    }
  };
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const start = i;
    let h = 2166136261;
    while (i < n && (b = buf[i]) >= 97 && b <= 122) {
      h ^= b; h = Math.imul(h, 16777619); i++;
    }
    const len = i - start;
    let slot = h & mask;
    for (;;) {
      const o = offs[slot];
      if (o < 0) {
        offs[slot] = start; lens[slot] = len; counts[slot] = 1; hashes[slot] = h;
        if (size === used.length) { const nu = new Int32Array(used.length * 2); nu.set(used); used = nu; }
        used[size++] = slot;
        if (size * 10 > cap * 7) grow();
        break;
      }
      if (hashes[slot] === h && lens[slot] === len) {
        let same = true;
        for (let k = 0; k < len; k++) if (buf[o + k] !== buf[start + k]) { same = false; break; }
        if (same) { counts[slot]++; break; }
      }
      slot = (slot + 1) & mask;
    }
  }
  // top-10 slots, best first; compare count desc then word bytes asc
  const top = [];
  const wordCmp = (s1, s2) => {
    const o1 = offs[s1], o2 = offs[s2];
    const l = Math.min(lens[s1], lens[s2]);
    for (let k = 0; k < l; k++) {
      const d = buf[o1 + k] - buf[o2 + k];
      if (d !== 0) return d;
    }
    return lens[s1] - lens[s2];
  };
  for (let u = 0; u < size; u++) {
    const slot = used[u];
    const c = counts[slot];
    if (top.length === 10) {
      const last = top[9];
      if (c < counts[last] || (c === counts[last] && wordCmp(slot, last) >= 0)) continue;
    }
    let pos = top.length < 10 ? top.length : 9;
    while (pos > 0) {
      const p = top[pos - 1];
      if (counts[p] > c || (counts[p] === c && wordCmp(p, slot) < 0)) break;
      pos--;
    }
    top.splice(pos, 0, slot);
    if (top.length > 10) top.length = 10;
  }
  return top.map((s) => [buf.toString('latin1', offs[s], offs[s] + lens[s]), counts[s]]);
}

// D4: like D3 but no stored-hash array; D2 + occupied-slot list (selection scans entries, not capacity),
// cap ~ n/8, grow at 70% load, top-10 by slot index with byte compares
// (no string is decoded until the final ten).
export function candD4(buf) {
  let cap = 1024;
  while (cap < buf.length / 8 && cap < (1 << 19)) cap <<= 1; // divisor swept below
  let mask = cap - 1;
  let offs = new Int32Array(cap).fill(-1);
  let lens = new Int32Array(cap);
  let counts = new Int32Array(cap);
  let used = new Int32Array(1024);
  let size = 0;
  const n = buf.length;
  let i = 0;
  const grow = () => {
    const oO = offs, oL = lens, oC = counts;
    cap <<= 1; mask = cap - 1;
    offs = new Int32Array(cap).fill(-1); lens = new Int32Array(cap);
    counts = new Int32Array(cap);
    for (let u = 0; u < size; u++) {
      const j = used[u];
      let hh = 2166136261; for (let t = 0; t < oL[j]; t++) { hh ^= buf[oO[j] + t]; hh = Math.imul(hh, 16777619); }
      let slot = hh & mask;
      while (offs[slot] >= 0) slot = (slot + 1) & mask;
      offs[slot] = oO[j]; lens[slot] = oL[j]; counts[slot] = oC[j];
      used[u] = slot;
    }
  };
  while (i < n) {
    let b = buf[i];
    if (b < 97 || b > 122) { i++; continue; }
    const start = i;
    let h = 2166136261;
    while (i < n && (b = buf[i]) >= 97 && b <= 122) {
      h ^= b; h = Math.imul(h, 16777619); i++;
    }
    const len = i - start;
    let slot = h & mask;
    for (;;) {
      const o = offs[slot];
      if (o < 0) {
        offs[slot] = start; lens[slot] = len; counts[slot] = 1;
        if (size === used.length) { const nu = new Int32Array(used.length * 2); nu.set(used); used = nu; }
        used[size++] = slot;
        if (size * 10 > cap * 7) grow();
        break;
      }
      if (lens[slot] === len) {
        let same = true;
        for (let k = 0; k < len; k++) if (buf[o + k] !== buf[start + k]) { same = false; break; }
        if (same) { counts[slot]++; break; }
      }
      slot = (slot + 1) & mask;
    }
  }
  // top-10 slots, best first; compare count desc then word bytes asc
  const top = [];
  const wordCmp = (s1, s2) => {
    const o1 = offs[s1], o2 = offs[s2];
    const l = Math.min(lens[s1], lens[s2]);
    for (let k = 0; k < l; k++) {
      const d = buf[o1 + k] - buf[o2 + k];
      if (d !== 0) return d;
    }
    return lens[s1] - lens[s2];
  };
  for (let u = 0; u < size; u++) {
    const slot = used[u];
    const c = counts[slot];
    if (top.length === 10) {
      const last = top[9];
      if (c < counts[last] || (c === counts[last] && wordCmp(slot, last) >= 0)) continue;
    }
    let pos = top.length < 10 ? top.length : 9;
    while (pos > 0) {
      const p = top[pos - 1];
      if (counts[p] > c || (counts[p] === c && wordCmp(p, slot) < 0)) break;
      pos--;
    }
    top.splice(pos, 0, slot);
    if (top.length > 10) top.length = 10;
  }
  return top.map((s) => [buf.toString('latin1', offs[s], offs[s] + lens[s]), counts[s]]);
}


if (import.meta.url === `file://${process.argv[1]}`) {
  const sets = [['prose', genProse()], ['manyDistinct', genManyDistinct()],
    ['smallVocab', genSmallVocab()], ['longWords', genLongWords()], ['tieHeavy', genTieHeavy()]];
  const cands = [['A split+Map', candA], ['B scan+slice+Map', candB], ['D customHash', candD], ['D2 presized+hash', candD2], ['E packedKeyTable', candE], ['D3 occupied+byteTop', candD3], ['D4 noHashArray', candD4]];
  for (const [name, buf] of sets) {
    console.log(`\n${name}: ${(buf.length / 1048576).toFixed(2)} MiB`);
    let ref = null;
    for (const [cname, fn] of cands) {
      const got = JSON.stringify(fn(buf));
      if (ref === null) ref = got;
      const ok = got === ref ? 'ok ' : 'MISMATCH';
      let best = Infinity;
      for (let r = 0; r < 7; r++) {
        const t0 = process.hrtime.bigint();
        fn(buf);
        best = Math.min(best, Number(process.hrtime.bigint() - t0) / 1e6);
      }
      console.log(`  ${ok} ${cname}: ${best.toFixed(2)} ms`);
    }
  }
}
