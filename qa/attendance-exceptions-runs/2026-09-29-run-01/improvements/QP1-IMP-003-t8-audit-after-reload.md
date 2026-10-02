# QP1-IMP-003 — Expose T-8 adjustment history after reload

The T-8 adjustment write showed an audit row for QP1-E01 on 8 July (12.5→13.5 hours, RC-13 reason and note), and guarded readback confirmed the saved adjustment and recomputed classification. After a fresh UI session and selecting the same person-day, the T-8 audit table returned zero visible rows (`data/QB44-T8-audit-read.json`). The page itself says the complete history will appear after a future `GET /attendance/{id}` interface (PD-145); it currently shows only the last successful write in the session.

Exact UI text: «السجل الكامل يظهر بعد إنشاء واجهة GET /attendance/{id} (PD-145) — ما يظهر هنا هو تتبّع آخر كتابة ناجحة في هذه الجلسة، بخطواته السابقة كاملةً.»

PD-145 in `docs/phases/DECISIONS.md` adds `GET /api/attendance/{id}` to phase-3 spec §4, while explicitly saying its response shape is still open and that the endpoint does not yet occur in `packages/contracts`. Phase-3 spec §4 repeats that the record-with-history response shape is open. This makes the missing fresh-session audit a known scope gap rather than a newly established defect.

Expose persisted adjustments on a later read and reload so an operator can review effective date, actor, reason, amount and cap after the originating session. Evidence: `data/QB10-QB11-T8-E01.json`, `data/QB44-T8-audit-read.json`, and `screenshots/QB10-T8-E01-result.png`.

## Resolution — QP-1 fix programme, 30 Sep 2026

**RESOLVED — verified through the UI.** Fix `f243557a` (BD-A29): T-8 reads persisted history from `GET /attendance/{id}`. Retest RT-T8 on `702aea5b`: after a fresh session E01 8 Jul shows 12.5 → 13.5 h, RC-13 «تصحيح إداري», effective date, actor, time; the refused over-ceiling attempt is absent (SQL: one adjustment).
