# Phase 1 / 2 — external export audit triage (2026-12-04)

Source: user-provided Gemini report on the 2026-11-30 500-row netted export. Spreadsheet statistics are reported, not independently reproduced. The source code confirms the following limitations.

- Classification: known scheduled/charter designators precede training registration heuristics; FLE is Flair Airlines per FAA JO 7340.2 company designator directory (https://www.faa.gov/air_traffic/publications/atpubs/cnt_html/chap3_section_3.html). Regression tests cover the two reported callsigns. Future work: type compatibility, conflicting evidence, provenance and context fit without automatic exoneration.
- Export: lifetime list is limited to newest 500 aircraft and newest 100 encounters per aircraft. UI already warns of aircraft truncation; export itself does not. Add authenticated bounded cursor pagination, date/scope selection and explicit completeness metadata for both aircraft and encounters. Avoid unbounded queries; test stable timestamp ties and user isolation.
- Privacy: exports include precise watch centers. Provide a default-safe shared export with center coordinates redacted (including nested JSON and any derived location fields), explicit opt-in for exact locations, and verify original historical records are untouched.
- Sampling: measure actual provider freshness, sweep success and observation gaps first; compare 10/15/30-second scenarios against actual usage and quotas. No cadence change until cost/coverage evidence supports it. Distinguish observed minimum distance from any explicitly labeled derived geometric estimate; never synthesize observations or infer missing crossings as fact.
- Metadata: report null values as unknown; only enrich with sourced exact identities, and distinguish no fit assessment from inconsistent fit. Validate whether airport/training discounts mask otherwise unusual behavior.
- UI: verify overlap, close-icon contrast, pagination text, metrics spacing, and sign-in/modal drawer behavior at mobile sizes before targeted fixes.

No production changes, retention reductions, new dependencies, or collector shutdowns are authorized by this triage.
