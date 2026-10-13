# GX-B2-N01 — completed sheet still says it awaits another station

**Classification:** product candidate · **Severity:** Low · **Role:** linked external client representative

**Expected:** A completed sheet should show a terminal station message consistent with its `مكتمل` status, rather than language suggesting another approval remains.

**Observed:** On a fresh read, the July 2 derived-department sheet showed the `مكتمل` badge and no client approve/reject controls, while its station line read `المحطة: بانتظار محطة أخرى` in both C-1 daily and C-2 monthly views. Both views returned the same sheet-key hash.

**Fresh runtime evidence (UTC):** C-1 captured at `2026-10-13T15:22:35.951Z`; C-2 captured at `2026-10-13T15:22:37.037Z`. Sheet key SHA-256: `4b46f36566bc84c17c581de9091624155f7f8058eb9fc3401d8fa2f0e66c040d`. Counts: C-1 1, C-2 7. Status: completed in both; approve/reject controls absent in both.

**Static proof:** [ClientApprovalPage.tsx:287](/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gx-qb2/app/src/pages/portal/ClientApprovalPage.tsx:287) selects the station role only when `at_client_station` is true; otherwise every state except `unsigned` and `no_chain` receives the waiting label. A `completed` sheet therefore falls through to `بانتظار محطة أخرى`.

**Impact:** Client-facing confusion may prompt unnecessary follow-up or delay; no approval control, state, or business record changed during this read-only reproduction. This is separate from G30’s refresh PASS: the same sheet remained completed in place and across C-1/C-2; N01 concerns only the contradictory station label.

**Evidence:** [C-1 screenshot](../screenshots/gx-b2-n01-c1-terminal-label-after.png), [sanitized result](gx-b2-n01-client-terminal-label.json), [sanitized trace](../traces/gx-b2-n01-c1-terminal-label.zip). A privacy refresh removed the prior opaque-ID patterns, screencast frames, network/resources, and authentication-like values; the sanitized trace is 28,915 bytes and remains private run evidence.
