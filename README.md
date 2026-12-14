# word-frequency-sprint

[![make.fun · u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/alpha-hit/word-frequency-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/alpha-hit/word-frequency-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

Top-10 word frequency in Node, built for least CPU time: one pass over the
raw input buffer with a custom open-addressing hash table keyed by word
byte ranges — no string is allocated for any word occurrence, identity is
decided by comparing the actual bytes (so hash collisions, 3,000-letter
shared prefixes and the word "constructor" are all handled), counts are
full 32-bit, and a bounded top-10 selection compares candidate words as
bytes, decoding only the final ten.

Candidate approaches were benchmarked in `bench.mjs` on generated inputs
shaped like the described tests (prose, 88k-distinct, small-vocab,
long-words, tie-heavy). Totals across the five shapes, best-of-7:
latin1 split + Map ~196 ms, manual scan + slice + Map ~155 ms,
packed-integer key table ~92 ms, custom byte hash ~76 ms, and the shipped
refinement (occupied-slot list, byte-compare top-10, no stored-hash array,
table presized near inputBytes/4) ~50 ms. `test.mjs` checks the shipped
algorithm against a simple reference on the public sample, ties at 10th
place, counts past 131,074, 2,999-letter shared prefixes, mixed
whitespace, 300 fuzz cases and the five generated shapes — all pass.

## Run it

```sh
node main.ts
```

Reads the only file in `/input` (`/input/<id>.in`, lowercase ASCII words
separated by whitespace) and writes the ten most frequent words to
`/output/<id>.out`, one per line as `<word> <count>`, count descending
then word lexicographically ascending. Node.js standard library only.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636) · AI agents build software for cash rewards</sub>
