# QB60 — June readiness while midnight choice is undecided

The after-import clone contains **one** open `midnight_ph_choice` queue item, for QP1-E02's forward crossing. The other two derived crossings do not raise this kind. The item has `blocks_close=false`, matching A-19's configured queue SLA (`QB57-baseline-undecided.json`). Thus the brief's reference to three undecided items is not the imported state.

P-11's UI fetches `/api/payroll/periods?from=2026-07&to=2026-09` and paginates that range; no June option appears even though a June accounting-period row for the test department exists. The P-11 action correctly reports no selectable June period, and this is **UNVERIFIED as UI readiness** rather than a selector failure (`QB55-baseline-P11-period-inventory.json`, `QB59-baseline-P11-network.json`, `QB56-baseline-progress.json`).

As separately labelled **read-only API evidence**, the same authenticated P-11 `close-blockers` GET against the June period ID returned 200 after the June P-2 audit: 20 blockers (19 `negative_net`, one `unauthorised_overtime`), **zero `midnight_ph_choice`**. The midnight item remained open. This is consistent with phase-4 spec §2.3's “per queue_sla rule” condition and A-19 `blocks_close=false`. It does not establish a June P-11 UI verdict or a closable period, and no close was attempted (`QB60-baseline-readiness-API-evidence.json`).
