# Performance

Performance is a feature, but never at the expense of correctness,
isolation, or honesty. This document states the invariants and how
optimizations are judged. Measured numbers live in
[BENCHMARKS.md](BENCHMARKS.md); history in
[../ENGINEERING_LOG.md](../ENGINEERING_LOG.md).

## Invariants

1. **Zero idle cost**: no timers, intervals, alarms, polling, or
   permanent content scripts anywhere in `src/`. The background script
   (14 lines) only seeds settings on install; MV3 suspends it.
2. **On-demand only**: all work happens while the popup is open, driven
   by user action. Popup startup = parse small modules + two API calls
   (cookie list, page inspect). No network, no WASM load.
3. **No unbounded work**: injected page operations time out (IndexedDB
   deletes 3 s each, page ops 15 s overall) so the UI can never hang.
4. **Bulk where it matters**: cookie matching is O(n) string compares;
   no per-cookie extension API calls beyond the deletion itself, which
   is verified individually because correctness counts, not speed.
5. **Package budget**: each browser build must stay under 200 KiB
   unpacked (enforced by `scripts/lint.mjs`); current builds are
   about 78 KiB with zero runtime dependencies.
6. **No speculative caching**: only settings and last-cleanup metadata
   persist; counts are always re-read from the browser.

## How optimizations are judged

Profile, reproduce with a benchmark, change one thing, rerun the full
test suites plus the benchmark, and record before/after in
BENCHMARKS.md and the engineering log. An optimization that breaks a
test is reverted, not worked around. Micro-optimizations below noise
are not pursued; high-impact costs (hangs, redundant API calls,
unnecessary serialization) are.

## JS vs Rust/WASM: the standing decision

Measured on identical workloads (20,000 domains): JS filtering 2.1 ms
vs WASM 5.9 ms including encode/allocate/call/free; JS registrable
suggestion 9.5 ms vs WASM 16.5 ms with per-host crossings. Boundary
costs dominate because the per-item work is trivial string comparison.
Therefore production filtering is JavaScript; the Rust crate and bridge
remain tested and can ship with `CRUMBOFF_SHIP_WASM=1` only if new
measurements reverse this. See BENCHMARKS.md for the full table.
