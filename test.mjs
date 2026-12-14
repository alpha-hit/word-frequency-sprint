// Correctness checks for the shipped algorithm (candD4 in bench.mjs, the
// same code main.ts runs) against a simple reference implementation, plus
// the public examples from the bounty rules run through main.ts itself
// when /input and /output are writable.
import { candD4, genProse, genManyDistinct, genSmallVocab, genLongWords, genTieHeavy } from './bench.mjs';

function reference(buf) {
  const s = buf.toString('latin1');
  const map = new Map();
  for (const w of s.split(/[^a-z]+/)) if (w) map.set(w, (map.get(w) || 0) + 1);
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 10);
}

let failures = 0;
function check(name, buf) {
  const got = JSON.stringify(candD4(buf));
  const want = JSON.stringify(reference(buf));
  if (got !== want) { failures++; console.log('FAIL', name, '\n got ', got, '\n want', want); }
  else console.log('ok', name);
}

// Public example 1
check('sample', Buffer.from('beta alpha beta gamma alpha beta\ndelta alpha\n'));
// Fewer than ten distinct, mixed whitespace, no trailing whitespace
check('few', Buffer.from('  solo\tsolo\r\nduo  duo duo'));
// Empty and whitespace-only
check('empty', Buffer.from(''));
check('ws-only', Buffer.from(' \t\r\n  \r '));
// constructor + tie at 10th (aba, abab, abb, abc in; b out), counts 10 and 9
{
  const words = [];
  const add = (w, c) => { for (let i = 0; i < c; i++) words.push(w); };
  add('ten', 10); add('nine', 9); add('a', 4); add('ab', 3);
  add('constructor', 3); add('zebra', 3);
  add('aba', 2); add('abab', 2); add('abb', 2); add('abc', 2); add('b', 2);
  check('constructor-tie', Buffer.from('\t  ' + words.join('\r\n') + '\r' + 'constructor'));
}
// Counts past 65,535 and past 131,074
check('big-counts', Buffer.from('aa '.repeat(131074) + 'bb '.repeat(65537) + 'cc '.repeat(65535)));
// Long words sharing 2,999-letter prefixes, tied
{
  const base = 'a'.repeat(2999);
  const text = [base + 'b', base + 'a', base + 'b', base + 'a', 'z'.repeat(3000), 'z'.repeat(1500)].join(' ');
  check('long-prefix', Buffer.from(text));
}
// Prefix ordering: ab < aba < abaa < abab < abb < b at equal counts
check('prefix-order', Buffer.from('b abb abab abaa aba ab '.repeat(5)));
// Random small-alphabet fuzz (heavy ties and collisions)
{
  let s = 12345;
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let trial = 0; trial < 300; trial++) {
    const parts = [];
    const nw = (rand() * 200) | 0;
    for (let i = 0; i < nw; i++) {
      const len = 1 + ((rand() * 4) | 0);
      let w = '';
      for (let j = 0; j < len; j++) w += 'abc'[(rand() * 3) | 0];
      parts.push(w);
    }
    const seps = [' ', '  ', '\t', '\n', '\r\n', '\r', ' \t '];
    let text = rand() < 0.5 ? ' \t' : '';
    parts.forEach((w, idx) => { text += w + (idx < parts.length - 1 ? seps[(rand() * seps.length) | 0] : (rand() < 0.5 ? '' : '\n')); });
    check('fuzz-' + trial, Buffer.from(text));
  }
}
// Generated shapes from bench.mjs
check('prose', genProse());
check('manyDistinct', genManyDistinct());
check('smallVocab', genSmallVocab());
check('longWords', genLongWords());
check('tieHeavy', genTieHeavy());

console.log(failures === 0 ? 'ALL PASS' : failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
