import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type RegisteredPerson = { alias: string; personId: string; jobNumber: string; contractId: string }
type Snapshot = {
  database: string
  readBackAt: string
  counts: {
    people: number
    contractVersions: number
    cycleParticipants: number
    assignments: number
    badges: number
    advances: number
    advanceTotal: string
    completeMayInstallments: number
    ssEnrolledPeople: number
  }
  people: Array<{ alias: string; personId: string; masterJobNumber: string; hireDate: string; ssEnrolled: boolean }>
  contractVersions: Array<Record<string, unknown>>
  cycle: Record<string, unknown> | null
  cycleParticipants: Array<Record<string, unknown>>
  assignments: Array<Record<string, unknown>>
  rosterPatterns: Array<Record<string, unknown>>
  rosterSampleDailyClassAndHours: Record<string, Array<Record<string, unknown>>>
  badges: Array<Record<string, unknown>>
  advances: Array<Record<string, unknown>>
  advanceRequestWindows: Array<Record<string, unknown>>
  ssState: { enrolledCount: number; enrolledAliases: string[]; unenrolledCount: number }
}

const config = loadConfig()
assertGuardedDatabase(config)
const database = 'tajwal_qa_shut0405_202605'
const runDir = config.runDir
if (config.expectedDb !== database || config.apiPort !== 3650 || config.appPort !== 4823) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 world readback requires the guarded working database and API/app ports 3650/4823.')
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(path.join(runDir, file), 'utf8')) as T
const registered = readJson<{ database: string; peopleAndBaseContracts: RegisteredPerson[] }>('data/stage1b-registered-people-contracts.json')
const org = readJson<{ database: string; p9: { cycle: { id: string; period_start: string; period_end: string; advance_batch_id: string | null } } }>('system/org.json')
if (registered.database !== database || registered.peopleAndBaseContracts.length !== 41 || org.database !== database) {
  throw new HarnessError('CONFIGURATION', 'SHUT0405 world readback requires the 41 alias-safe mappings and saved org setup.')
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const personIds = registered.peopleAndBaseContracts.map((person) => quote(person.personId)).join(',')
const cycleId = quote(org.p9.cycle.id)
const readback = readonlyQuery(`
  SELECT json_build_object(
    'database', current_database(),
    'readBackAt', transaction_timestamp(),
    'counts', json_build_object(
      'people', (SELECT count(*) FROM person WHERE id IN (${personIds})),
      'contractVersions', (SELECT count(*) FROM employment_contract WHERE person_id IN (${personIds}) AND is_primary IS TRUE),
      'cycleParticipants', (SELECT count(*) FROM pay_cycle_participation WHERE pay_cycle_id=${cycleId} AND person_id IN (${personIds})),
      'assignments', (SELECT count(*) FROM pattern_assignment WHERE person_id IN (${personIds})),
      'badges', (SELECT count(*) FROM person_identifier WHERE person_id IN (${personIds}) AND kind='client_badge' AND value LIKE 'SHT-S%'),
      'advances', (SELECT count(*) FROM advance WHERE person_id IN (${personIds}) AND voucher_no LIKE 'QA-SHUT0405-ADV-%'),
      'advanceTotal', (SELECT coalesce(sum(requested_amount),0)::text FROM advance WHERE person_id IN (${personIds}) AND voucher_no LIKE 'QA-SHUT0405-ADV-%'),
      'completeMayInstallments', (SELECT count(*) FROM advance_installment ai JOIN advance a ON a.id=ai.advance_id
        WHERE a.person_id IN (${personIds}) AND a.voucher_no LIKE 'QA-SHUT0405-ADV-%' AND ai.due_period='2026-05'
          AND ai.amount=a.requested_amount AND ai.cancelled_at IS NULL),
      'ssEnrolledPeople', (SELECT count(*) FROM person WHERE id IN (${personIds}) AND ss_enrolled IS TRUE)
    ),
    'people', coalesce((
      SELECT json_agg(json_build_object(
        'alias', substring(p.name_ar FROM 'S[0-9]{3}$'), 'personId', p.id,
        'nameAr', p.name_ar, 'masterJobNumber', p.master_job_number,
        'legalEntityId', p.legal_entity_id, 'status', p.status,
        'hireDate', p.hire_date::text, 'primaryContractId', p.primary_contract_id,
        'ssEnrolled', p.ss_enrolled, 'ssEnrolledFrom', p.ss_enrolled_from::text
      ) ORDER BY p.master_job_number)
      FROM person p WHERE p.id IN (${personIds})
    ), '[]'::json),
    'contractVersions', coalesce((
      SELECT json_agg(json_build_object(
        'alias', substring(p.name_ar FROM 'S[0-9]{3}$'), 'personId', ec.person_id,
        'contract', to_jsonb(ec), 'jobTitle', to_jsonb(jt)
      ) ORDER BY p.master_job_number, ec.effective_from, ec.created_at)
      FROM employment_contract ec
      JOIN person p ON p.id=ec.person_id
      LEFT JOIN job_title jt ON jt.id=ec.job_title_id
      WHERE ec.person_id IN (${personIds}) AND ec.is_primary IS TRUE
    ), '[]'::json),
    'cycle', (SELECT to_jsonb(pc) FROM pay_cycle pc WHERE pc.id=${cycleId}),
    'cycleParticipants', coalesce((
      SELECT json_agg(json_build_object(
        'alias', substring(p.name_ar FROM 'S[0-9]{3}$'), 'personId', pp.person_id,
        'fields', to_jsonb(pp)
      ) ORDER BY p.master_job_number)
      FROM pay_cycle_participation pp JOIN person p ON p.id=pp.person_id
      WHERE pp.pay_cycle_id=${cycleId} AND pp.person_id IN (${personIds})
    ), '[]'::json),
    'assignments', coalesce((
      SELECT json_agg(json_build_object(
        'alias', substring(p.name_ar FROM 'S[0-9]{3}$'), 'personId', pa.person_id,
        'contractId', pa.employment_contract_id, 'fields', to_jsonb(pa),
        'pattern', to_jsonb(rp)
      ) ORDER BY p.master_job_number, pa.valid_from, pa.id)
      FROM pattern_assignment pa
      JOIN person p ON p.id=pa.person_id
      JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.person_id IN (${personIds})
    ), '[]'::json),
    'rosterPatterns', coalesce((
      SELECT json_agg(json_build_object(
        'pattern', to_jsonb(rp),
        'patternDays', coalesce((SELECT json_agg(to_jsonb(pd) ORDER BY pd.date, pd.day_kind, pd.seconds)
          FROM pattern_day pd WHERE pd.roster_pattern_id=rp.id), '[]'::json)
      ) ORDER BY rp.code, rp.id)
      FROM roster_pattern rp
      WHERE rp.id IN (SELECT DISTINCT pa.roster_pattern_id FROM pattern_assignment pa WHERE pa.person_id IN (${personIds}))
    ), '[]'::json),
    'rosterSampleDailyClassAndHours', coalesce((
      SELECT json_object_agg(samples.alias, samples.days)
      FROM (
        SELECT substring(p.name_ar FROM 'S[0-9]{3}$') AS alias,
          json_agg(json_build_object(
            'date', d.date::date::text,
            'dayClass', CASE WHEN pa.id IS NULL THEN 'unassigned' ELSE pd.day_kind END,
            'requiredHours', CASE WHEN pa.id IS NULL THEN 0 ELSE coalesce(pd.seconds,0)::numeric/3600 END,
            'assignmentId', pa.id,
            'assignmentContractId', pa.employment_contract_id,
            'assignmentValidFrom', pa.valid_from::text,
            'assignmentValidToExclusive', pa.valid_to::text
          ) ORDER BY d.date) AS days
        FROM person p
        CROSS JOIN generate_series(DATE '2026-04-13', DATE '2026-05-17', INTERVAL '1 day') d(date)
        LEFT JOIN pattern_assignment pa ON pa.person_id=p.id AND pa.valid_from<=d.date::date
          AND (pa.valid_to IS NULL OR d.date::date<pa.valid_to)
        LEFT JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id AND pd.date=d.date::date
        WHERE p.id IN (${personIds}) AND substring(p.name_ar FROM 'S[0-9]{3}$') IN ('S001','S014','S237')
        GROUP BY p.id, p.name_ar, p.master_job_number
      ) samples
    ), '{}'::json),
    'badges', coalesce((
      SELECT json_agg(json_build_object(
        'alias', substring(p.name_ar FROM 'S[0-9]{3}$'), 'personId', pi.person_id,
        'fields', to_jsonb(pi)
      ) ORDER BY p.master_job_number)
      FROM person_identifier pi JOIN person p ON p.id=pi.person_id
      WHERE pi.person_id IN (${personIds}) AND pi.kind='client_badge' AND pi.value LIKE 'SHT-S%'
    ), '[]'::json),
    'advances', coalesce((
      SELECT json_agg(json_build_object(
        'alias', substring(p.name_ar FROM 'S[0-9]{3}$'), 'personId', a.person_id,
        'fields', to_jsonb(a),
        'installments', coalesce((SELECT json_agg(to_jsonb(ai) ORDER BY ai.due_period, ai.sequence)
          FROM advance_installment ai WHERE ai.advance_id=a.id), '[]'::json),
        'recoveries', coalesce((SELECT json_agg(to_jsonb(ar) ORDER BY ar.opened_at, ar.id)
          FROM advance_recovery ar WHERE ar.advance_id=a.id), '[]'::json)
      ) ORDER BY p.master_job_number)
      FROM advance a JOIN person p ON p.id=a.person_id
      WHERE a.person_id IN (${personIds}) AND a.voucher_no LIKE 'QA-SHUT0405-ADV-%'
    ), '[]'::json),
    'advanceRequestWindows', coalesce((
      SELECT json_agg(to_jsonb(w) ORDER BY w.opens_at, w.id)
      FROM advance_request_window w
      WHERE w.id IN (SELECT DISTINCT a.request_window_id FROM advance a
        WHERE a.person_id IN (${personIds}) AND a.voucher_no LIKE 'QA-SHUT0405-ADV-%' AND a.request_window_id IS NOT NULL)
    ), '[]'::json),
    'ssState', json_build_object(
      'enrolledCount', (SELECT count(*) FROM person WHERE id IN (${personIds}) AND ss_enrolled IS TRUE),
      'enrolledAliases', coalesce((SELECT json_agg(substring(name_ar FROM 'S[0-9]{3}$') ORDER BY master_job_number)
        FROM person WHERE id IN (${personIds}) AND ss_enrolled IS TRUE), '[]'::json),
      'unenrolledCount', (SELECT count(*) FROM person WHERE id IN (${personIds}) AND ss_enrolled IS NOT TRUE),
      'stateField', 'person.ss_enrolled'
    )
  )::text
`, { name: 'shut0405-stage1b-world-final', config }).result.trim()

const snapshot = JSON.parse(readback) as Snapshot
const directCount = snapshot.cycleParticipants.filter((row) => (row.fields as { routing: string }).routing === 'direct').length
const onSalaryCount = snapshot.cycleParticipants.filter((row) => (row.fields as { routing: string }).routing === 'على_راتبه').length
if (snapshot.database !== database || snapshot.counts.people !== 41 || snapshot.people.length !== 41
  || snapshot.counts.contractVersions !== 47 || snapshot.contractVersions.length !== 47
  || snapshot.counts.cycleParticipants !== 41 || directCount !== 38 || onSalaryCount !== 3
  || snapshot.counts.assignments < 52 || snapshot.counts.badges !== 41
  || snapshot.counts.advances !== 30 || Number(snapshot.counts.advanceTotal) !== 3540
  || snapshot.counts.completeMayInstallments !== 30 || snapshot.counts.ssEnrolledPeople !== 0
  || Object.keys(snapshot.rosterSampleDailyClassAndHours).length !== 3
  || ['S001', 'S014', 'S237'].some((alias) => snapshot.rosterSampleDailyClassAndHours[alias]?.length !== 35
    || snapshot.rosterSampleDailyClassAndHours[alias]?.some((row) => row.dayClass === 'work' && Number(row.requiredHours) !== 12))
  || snapshot.ssState.enrolledCount !== 0 || snapshot.ssState.unenrolledCount !== 41
  || snapshot.cycle?.id !== org.p9.cycle.id || snapshot.cycle?.advance_batch_id !== null
  || org.p9.cycle.period_start !== '2026-04-13' || org.p9.cycle.period_end !== '2026-05-17') {
  throw new HarnessError('DATABASE', `SHUT0405 final world readback differs from stage expectations: ${JSON.stringify({
    database: snapshot.database, counts: snapshot.counts, directCount, onSalaryCount, ssState: snapshot.ssState,
    cycleId: snapshot.cycle?.id, advanceBatchId: snapshot.cycle?.advance_batch_id,
  })}.`)
}
if (snapshot.cycleParticipants.some((row) => {
  const fields = row.fields as { work_package_id: string | null; rate_source_document_key: string | null; left_at: string | null }
  return fields.work_package_id !== null || fields.rate_source_document_key !== null || fields.left_at !== null
})) {
  throw new HarnessError('DATABASE', 'SHUT0405 P-9 participant readback has a package, source object, or leave date unexpectedly set.')
}

const world = {
  ...snapshot,
  stage1aSetupReadback: readJson<Record<string, unknown>>('system/org.json'),
  stage1bEvidence: {
    p9PopulationAndSourceKeyRefusals: readJson<Record<string, unknown>>('data/stage1b-p9-population.json'),
    rosterSegmentReadback: readJson<Record<string, unknown>>('data/stage1b-roster-readback.json'),
    rosterSampleUiReadback: readJson<Record<string, unknown>>('data/stage1b-r5-ui-readback.json'),
    twinUiReadback: readJson<Record<string, unknown>>('data/stage1b-twin-readback.json'),
    badgeReadback: readJson<Record<string, unknown>>('data/stage1b-badges.json'),
    advanceReadback: readJson<Record<string, unknown>>('data/stage1b-advances.json'),
  },
}
const output = path.join(runDir, 'system/world.json')
mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
writeFileSync(output, `${JSON.stringify(world, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS SHUT0405 final world readback ${JSON.stringify({ database, counts: snapshot.counts, directCount, onSalaryCount, ssEnrolled: snapshot.ssState.enrolledCount, output })}\n`)
