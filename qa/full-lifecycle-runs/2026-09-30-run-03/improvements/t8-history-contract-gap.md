# T-8 adjustment-history contract gap

**Classification:** Improvement / documentation gap  
**Run:** 03, Lane C0  
**Affected case:** QA-E02, 2026-07-04 T-1 derived +0.25 h correction

The T-8 page is titled `سجل التعديلات` and presents an explicit empty state, “لا تعديلات موثّقة لهذا السجل”. The run reopened it after the T-1 correction; no history table rendered. A guarded read-only query found zero `attendance_adjustment` rows for that record. The visible T-8 form supports from/to, reason, note, ceiling check, and actor.

`docs/screens.md` describes T-8 as “Adjustment/override entry” with those input fields. The PRD defines the `attendance_adjustment` row and says a `PUT /api/attendance/{id}` produces an adjustment record, but it does not state that T-8 must display a complete historical list or whether every T-1 manual entry must create a T-8 adjustment row. Therefore the empty state is not enough to assert a product defect. Clarify the contract and align the T-8 heading, empty-state semantics, and T-1/T-8 record lifecycle; retest after the clarification.

Evidence: [`../data/t1-t8-readback.json`](../data/t1-t8-readback.json), guarded read-only SQL output `../data/t8-adjustment-sql-readback.json`, and the T-8 UI screenshot in `../screenshots/C-T8-history-post-correction.png`.
