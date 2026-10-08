# R04-H-007 — lane-metrics input directory was not initialized

- Class: harness/setup.
- Impact: the first optional metrics invocation exited 1 before producing a row; no application or business data was affected.
- Cause: the requested new lane path metrics/lane-r04-metrics-r04f did not yet contain the events.jsonl file expected by lane-metrics.mjs.
- Recovery: created the lane folder with an empty events.jsonl, matching the prior R04 interactive-run input. No synthetic events were added. Re-running the same required command produced the Delta 7 JSON metrics row.
- Evidence: tools/e2e/bench/lane-metrics.mjs:1-4,48-49; metrics/lane-r04-metrics-r04f/events.jsonl (empty); metrics/lane-r04-metrics-r04f.json; REPORT.md Delta 7 benchmark row.
