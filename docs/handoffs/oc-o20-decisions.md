# Lane oc-o20 decisions

## PD-711 — Preserve work-date and identity on `over_20h_span` review items

**Decision.** Keep `subject_ref` as `{ punch_pair_id }` so the existing queue de-duplication key remains stable. Store the pair's work date in `evidence.entry_date`, and carry known person, site, and department projections onto the review item. The work date is `punch_pair.entry_date`: the attendance date in Asia/Amman of the first IN punch, which is the pair date used by T-2 readiness and PD-708.

When pairing/reprocessing learns a pair's identity, refresh the matching non-resolved `over_20h_span` queue row in place. Preserve existing values when the pair supplies no value; fill site from the batch or linked contract and department from a linked contract when available. Do not create a second open row when only resolved history exists, and never update resolved rows. Migration 1188 backfills `entry_date` and missing pair attribution on non-resolved rows, including deferred rows, and is idempotent.

The update changes only `review_queue_item` evidence and display projections. It does not write `attendance_record`, `attendance_segment`, or the punch pair; client-final attendance therefore remains under PD-701/702's existing protection.

T-7 should display the work date from the API's projected `entry_date_label`; other queue kinds without a work date retain their detection-date fallback.

**Adjacent kinds.** `unpaired_punch` and `orphan_out` are event-keyed, not pair-keyed. During E-4 reprocessing, refresh person/site on still-open residue that remains unmatched; PD-706's pairing reconciliation resolves open residue when the punches form a pair, while deferred/escalated/resolved residue remains untouched. `segment_conflict` already requires person and entry date in its subject, so it has no equivalent null-person/date problem.
