# QP1-IMP-004 — Make earlier open accounting periods selectable in P-11

At 29 September, the P-11 screen requests accounting periods only from July through September 2026. The test department has an open June period in the DB, and a June P-2 audit can run, but P-11's pager has no June option. Therefore an operator cannot inspect June close readiness through this screen. The authenticated read-only close-blockers API works for the June period ID; it excludes the open non-blocking midnight choice as A-19 config directs.

Expose an earlier-month picker or an explicit archived/open-period search in P-11. This is recorded as a usability/scope improvement because no written requirement establishing a longer UI period range was found. Evidence: `data/QB55-baseline-P11-period-inventory.json`, `data/QB59-baseline-P11-network.json`, `data/QB60-baseline-readiness-API-evidence.json`.
