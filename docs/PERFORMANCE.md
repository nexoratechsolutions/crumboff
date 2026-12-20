# Performance

Performance is a feature, but never at the expense of correctness, isolation,
or honesty. This document states the invariants and how optimizations are
judged. Measured numbers live in [BENCHMARKS.md](BENCHMARKS.md); history in
[PERFORMANCE_ROADMAP.md](PERFORMANCE_ROADMAP.md) and
[../ENGINEERING_LOG.md](../ENGINEERING_LOG.md).

## Invariants

1. **No idle polling**: no timers, intervals, alarms, polling, or permanent
   content scripts anywhere in `src/`. The background script is event-driven
   (install seeding, opt-in auto-clean tab listeners, settings change listener);
   Chrome MV3 stops the worker when idle and Firefox uses an event page.
2. **Lazy background work**: with no auto-clean rules, a background wake reads
   settings at most once (concurrent cold loads are deduped), caches settings
   for the worker lifetime, and never reads or writes tab-host state or queries
   tabs. Host tracking is persisted with `storage.session` only while rules
   exist, with a `storage.local` fallback on older engines.
3. **On-demand UI**: all user-facing work happens while the popup is open,
   driven by user action. Popup startup parses small modules and makes two API
   reads (cookie list, page inspect). No network, no WASM load.
4. **Bounded work and concurrency**: injected page operations are time-boxed
   (blocked IndexedDB deletes 3 s each, page operations have an overall
   deadline) so the UI cannot hang. Cookie removes use a bounded concurrency
   pool (16) and background auto-clean uses a smaller pool (8). Cache Storage
   and service-worker clears use bounded concurrency (8) instead of an
   unbounded `Promise.all`. No unbounded arrays or queues.
5. **Verified cleanup with minimal reads**: every cookie deletion is verified
   by re-reading. For every list size, verification is one shared read per
   affected `(domain, store)` group, with `partitionKey: {}` so partitioned
   survivors are caught; a silent survivor is reported as failed. Auto-clean
   adds one host-scoped verification read after removes. Page storage is
   re-inspected after clearing. A failed injection is not retried through a
   legacy fallback (one failed call, honestly reported).
6. **Minimal disk I/O and bounded memory**: only settings, last-cleanup and
   bounded history (max 50 metadata-only entries) persist in `storage.local`.
   Settings and history are cached per context to avoid repeated reads; equal
   settings patches make zero writes. Tab-host state lives in `storage.session`
   only while auto-clean rules exist and is written lazily/coalesced; it is
   cleared when rules are removed. No IndexedDB or external database is used
   for extension metadata. No unbounded cache grows across operations.
7. **Package budget**: each browser build stays under 200 KiB unpacked
   (enforced by `scripts/lint.mjs`); current builds are about 196 KiB with zero
   runtime dependencies.
8. **No speculative caching of site data**: cookie/storage counts are always
   re-read from the browser. Only user settings and cleanup metadata are
   remembered; history is metadata only, never cookie names or values.

## How optimizations are judged

Profile, reproduce with a benchmark, change one thing, rerun the test suites
plus the benchmark, and record before/after in BENCHMARKS.md and the roadmap.
An optimization that breaks correctness is reverted, not worked around.
Micro-optimizations below noise are not pursued; high-impact costs (hangs,
redundant API calls, unnecessary serialization, disk writes) are.

## Browser API choices

- Cookie listing uses one indexed `cookies.getAll` query (URL for origin mode,
  domain for domain mode) plus client-side scope filtering. Copy uses an exact
  `name` query so only one value is transferred.
- `browsingData` is rejected: it requires a broad extra permission and adds
  warning text, while the existing site-scoped APIs are narrower and verifiable.
- `downloads` and `clipboardWrite` are not requested: ZIP export uses an anchor
  download and Copy uses the async clipboard API with a local fallback.
- Firefox First-Party Isolation is handled with one bounded error-path retry
  using `firstPartyDomain: null`; the success path pays no extra call.
- Partitioned cookies always pass `partitionKey: {}` on reads and forward the
  cookie's `partitionKey` on removal. Firefox containers and private stores
  keep their `storeId`.

## JS vs Rust/WASM: the standing decision

Measured on identical workloads (20,000 domains): JS filtering 2.90 ms vs WASM
5.78 ms; JS registrable-domain suggestion 11.15 ms vs WASM 16.59 ms with
per-host crossings. Boundary costs dominate because per-item work is trivial
string comparison. Production filtering is JavaScript; the Rust crate and
bridge remain tested and can ship with `CRUMBOFF_SHIP_WASM=1` only if new
measurements reverse this. See BENCHMARKS.md for the full table.

## Limits of the measurements

Simulated call counts are exact; simulated timings are not browser timings.
Real idle/peak memory, idle CPU, disk bytes written and Firefox Android
device performance are not measured accurately in this environment. Firefox
Android remains device-unverified; see [BROWSER_COMPATIBILITY.md](BROWSER_COMPATIBILITY.md).
