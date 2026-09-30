-- 1121 · carry daily-sheet path rejection into each worker's batch flag set (PD-653/655).

CREATE OR REPLACE VIEW approval_subject_flag AS
  SELECT ar.id AS attendance_record_id,
         ar.legal_entity_id,
         ar.person_id,
         ar.department_id,
         ar.entry_date,
         'out_of_roster' AS flag,
         'خارج الجدول' AS reason_ar
    FROM attendance_record ar
   WHERE ar.out_of_roster

  UNION ALL

  SELECT ar.id, ar.legal_entity_id, ar.person_id, ar.department_id, ar.entry_date,
         'unauthorised_overtime', 'عمل إضافي غير مصرَّح'
    FROM attendance_record ar
    JOIN day_classification dc
      ON dc.legal_entity_id = ar.legal_entity_id AND dc.attendance_record_id = ar.id
   WHERE dc.unauthorised_overtime_seconds > 0

  UNION ALL

  SELECT ar.id, ar.legal_entity_id, ar.person_id, ar.department_id, ar.entry_date,
         'over_16h', 'أكثر من 16 ساعة'
    FROM attendance_record ar
    JOIN person_day_classification pdc
      ON pdc.legal_entity_id = ar.legal_entity_id
     AND pdc.person_id = ar.person_id
     AND pdc.entry_date = ar.entry_date
   WHERE pdc.over_16h

  UNION ALL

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

  -- Only the currently pinned daily-sheet cycle contributes this flag. DISTINCT
  -- collapses multiple rejection actions in the same cycle; superseded-cycle
  -- and legacy per-record evidence remains in the append-only ledger but no
  -- longer acts as the current sheet's flag (PD-653/658).
  SELECT DISTINCT
         ar.id, ar.legal_entity_id, ar.person_id, ar.department_id, ar.entry_date,
         'prior_rejection', 'رفض سابق'
    FROM attendance_record ar
    JOIN daily_sheet ds
      ON ds.legal_entity_id = ar.legal_entity_id
     AND ds.department_id = ar.department_id
     AND ds.sheet_date = ar.entry_date
    JOIN LATERAL (
      SELECT instance.id
        FROM approval_instance instance
       WHERE instance.daily_sheet_id = ds.id
         AND instance.legal_entity_id = ds.legal_entity_id
         AND instance.state <> 'superseded'
       ORDER BY instance.cycle DESC
       LIMIT 1
    ) current_instance ON true
    JOIN approval_action aa
      ON aa.instance_id = current_instance.id
     AND aa.legal_entity_id = ds.legal_entity_id
     AND aa.decision = 'reject';

COMMENT ON VIEW approval_subject_flag IS
  'PD-653/655: actor-independent worker flags. A rejection of a daily_sheet instance marks each worker day in that sheet as prior_rejection.';

DO $$
DECLARE app text := current_setting('tajwal.app_role');
BEGIN
  EXECUTE format('GRANT SELECT ON approval_subject_flag TO %I', app);
END
$$;
