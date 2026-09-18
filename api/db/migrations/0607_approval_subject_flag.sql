-- 0607 · approval_subject_flag — the actor-independent batch flags (spec §2.5), PD-457
--
-- One row per (attendance_record, flag): out_of_roster, unauthorised_overtime,
-- over_16h, open_queue_item, prior_rejection. §2.5's sixth flag, edited_since_last_view,
-- is deliberately NOT here — PD-457: "a SQL view cannot know who is looking"; it is
-- computed by the batch/queue SERVICE against the caller's own latest
-- station_view_receipt, and is ANDed in there, not selected from this view.
--
-- Each branch is UNION ALL, not UNION: the five flags are independent facts about one
-- record and a record legitimately carries more than one at once (spec §2.5's shutdown
-- fixture flags a day for several reasons simultaneously) — the view's grain is
-- (record, flag), never (record).

CREATE VIEW approval_subject_flag AS
  -- out_of_roster: attendance_record's own flag (v1.1 FR-ATT-6, 0301).
  SELECT ar.id             AS attendance_record_id,
         ar.legal_entity_id,
         ar.person_id,
         ar.department_id,
         ar.entry_date,
         'out_of_roster'   AS flag,
         'خارج الجدول'      AS reason_ar
    FROM attendance_record ar
   WHERE ar.out_of_roster

  UNION ALL

  -- unauthorised_overtime: day_classification (0400), one row per record (UNIQUE).
  SELECT ar.id, ar.legal_entity_id, ar.person_id, ar.department_id, ar.entry_date,
         'unauthorised_overtime', 'عمل إضافي غير مصرَّح'
    FROM attendance_record ar
    JOIN day_classification dc
      ON dc.legal_entity_id = ar.legal_entity_id AND dc.attendance_record_id = ar.id
   WHERE dc.unauthorised_overtime_seconds > 0

  UNION ALL

  -- over_16h: person_day_classification (0401) is per (person, entry_date), across
  -- every contract that person holds that day — deliberately, §2.9's own reasoning.
  SELECT ar.id, ar.legal_entity_id, ar.person_id, ar.department_id, ar.entry_date,
         'over_16h', 'أكثر من 16 ساعة'
    FROM attendance_record ar
    JOIN person_day_classification pdc
      ON pdc.legal_entity_id = ar.legal_entity_id
     AND pdc.person_id = ar.person_id
     AND pdc.entry_date = ar.entry_date
   WHERE pdc.over_16h

  UNION ALL

  -- open_queue_item: review_queue_item (0302). subject_ref is JSONB with a shape per
  -- kind (packages/contracts/src/attendance/queue.ts's SubjectRefByQueueKind) — there
  -- is no single column to join on. Matched by whichever of the three key shapes that
  -- reach an attendance_record actually appear: a direct attendance_record_id
  -- (stale_reference_disagreement, midnight_ph_choice, cycle_window_breach), a
  -- (person_id, entry_date) pair (over_16h_person_day, over_24h_person_day,
  -- attribution_ambiguous, cross_statement_duplicate, negative_rest_gap), or an
  -- (employment_contract_id, entry_date) pair (unauthorised_overtime). Kinds keyed by
  -- period rather than entry_date (roster_mismatch, roster_exceeds_nominal) or by
  -- punch/device (unpaired_punch, orphan_out, …) name no single record and are outside
  -- this flag by construction — an item like that is not "about" one attendance_record.
  SELECT DISTINCT
         ar.id, ar.legal_entity_id, ar.person_id, ar.department_id, ar.entry_date,
         'open_queue_item', 'بند تحت التحقق'
    FROM attendance_record ar
    JOIN review_queue_item rqi
      ON rqi.legal_entity_id = ar.legal_entity_id
     AND rqi.status <> 'resolved'
     AND (
       (rqi.subject_ref ? 'attendance_record_id'
        AND rqi.subject_ref ->> 'attendance_record_id' = ar.id)
       OR (rqi.subject_ref ? 'person_id' AND rqi.subject_ref ? 'entry_date'
           AND rqi.subject_ref ->> 'person_id' = ar.person_id
           AND (rqi.subject_ref ->> 'entry_date')::date = ar.entry_date)
       OR (rqi.subject_ref ? 'employment_contract_id' AND rqi.subject_ref ? 'entry_date'
           AND rqi.subject_ref ->> 'employment_contract_id' = ar.employment_contract_id
           AND (rqi.subject_ref ->> 'entry_date')::date = ar.entry_date)
     )

  UNION ALL

  -- prior_rejection: approval_action (0601) is append-only evidence; any 'reject'
  -- decision ever recorded against this record is a permanent flag on it.
  SELECT DISTINCT
         ar.id, ar.legal_entity_id, ar.person_id, ar.department_id, ar.entry_date,
         'prior_rejection', 'رفض سابق'
    FROM attendance_record ar
    JOIN approval_action aa
      ON aa.legal_entity_id = ar.legal_entity_id
     AND aa.subject_kind = 'attendance_record'
     AND aa.subject_ref = ar.id
     AND aa.decision = 'reject';

COMMENT ON VIEW approval_subject_flag IS
  'Spec §2.5, PD-457. The FIVE actor-independent flags of the batch-approval exclusion '
  'set — out_of_roster, unauthorised_overtime, over_16h, open_queue_item, '
  'prior_rejection — one row per (attendance_record, flag). The sixth flag §2.5 names, '
  'edited_since_last_view, is deliberately absent: PD-457 — "a SQL view cannot know '
  'who is looking" — it is an audit_event on the record after THIS ACTOR''s latest '
  'station_view_receipt for the scope, computed by the batch/queue service and ANDed '
  'into its own exclusion set, never by this view.';

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('GRANT SELECT ON approval_subject_flag TO %I', app);
END
$$;
