# Fast makefun-diff — Diff Two Texts Faster

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/cunong05/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/cunong05/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A fast drop-in replacement for [makefun-diff 1.0.0](https://make.fun/bounty/diff-speed-01-run-20261126), the reference diff for the make.fun bounty **"Diff two texts faster"**. `solve.js` exports `run(input)`, which returns the reference's patch output **byte-for-byte identical** for every input — verified against the vendored baseline on the practice set, on 12 freshly generated cases, and on 15 hand-built edge cases (empty texts, CRLF, missing final newlines, repeated lines, unicode, `\r`).

On the practice set (4 cases, ~20,000–40,000 lines each) it runs in ~0.5 s of CPU where the baseline needs ~1.9 s — about **3.7× faster** — by keeping the reference's exact Myers greedy rule and tie-break while removing its per-cell allocations:

- Lines are interned to small integers through one shared `Map`, so every comparison in the search is an integer compare; a low bit records whether a final line lacks its newline, so equal content with and without `\n` stays distinct.
- The Myers search stores its V history in one flat reused `Uint16Array` (32-bit fallback for very long inputs) instead of an object per cell, and reuses the buffer across cases.
- The search loop splits the two edge diagonals out of the interior loop, picks the deletion/insertion candidate with one max (deletion wins ties, exactly the reference rule), tests for completion only on the final diagonal, and unrolls the common-run ("snake") walk four lines at a time.
- The patch writer ports the reference's hunk rules (prefix/suffix trim, ≤3 lines of context, runs ≤6 kept lines apart share a hunk, `%` marker for a missing final newline) unchanged.

## How to run

```sh
node main.ts
```

`main.ts` (the harness driver, unchanged from the baseline) reads `/input/cases.json` — a JSON array of `{id, input}` — answers each case with `run()` from `solve.js`, and writes `/output/answers.json`. Outside a container, set `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` instead of `/input` and `/output`. Requires Node 22; no dependencies.

## Files

- `solve.js` — the fast diff (`run(input)` → patch string).
- `main.ts` — the harness driver (reads cases, writes answers).
- `package.json` — `{"type": "module"}`.
- `LICENSE` — MIT.

## License

MIT — see [LICENSE](LICENSE).
