SELECT json_build_object(
  'db', current_database(),
  'records', (
    SELECT COALESCE(json_agg(json_build_object(
      'employee', p.master_job_number,
      'date', ar.entry_date,
      'recordId', ar.id,
      'payableSeconds', ar.payable_seconds,
      'contract', ec.id,
      'contractFrom', ec.effective_from,
      'workPackage', COALESCE(ar.work_package_id, ec.work_package_id),
      'dayClass', dc.id,
      'dayClassActual', dc.actual_seconds,
      'sheet', ds.id,
      'sheetStatus', ds.status,
      'approvalPredicate', (
        SELECT json_agg(json_build_object(
          'attendanceRecordId', ad.attendance_record_id,
          'dailySheetId', ad.daily_sheet_id,
          'instanceState', ad.instance_state,
          'structuralReason', ad.structural_reason
        ))
        FROM attendance_day_approval ad WHERE ad.attendance_record_id = ar.id
      ),
      'approvalInstances', (
        SELECT COALESCE(json_agg(json_build_object(
          'id', ai.id, 'state', ai.state, 'station', ai.current_station_id,
          'fingerprintPresent', ai.approved_fingerprint IS NOT NULL
        ) ORDER BY ai.id), '[]'::json)
        FROM approval_instance ai WHERE ai.daily_sheet_id = ds.id
      )
    ) ORDER BY p.master_job_number), '[]'::json)
    FROM attendance_record ar
    JOIN person p ON p.id = ar.person_id
    JOIN employment_contract ec ON ec.id = ar.employment_contract_id
    LEFT JOIN day_classification dc ON dc.attendance_record_id = ar.id AND dc.employment_contract_id = ec.id
    LEFT JOIN daily_sheet ds ON ds.site_id = ar.site_id AND ds.department_id = ar.department_id AND ds.sheet_date = ar.entry_date
    WHERE p.master_job_number IN ('88161', '88162', '88163', '88164')
      AND ar.entry_date = DATE '2026-07-04'
  )
)::text;
