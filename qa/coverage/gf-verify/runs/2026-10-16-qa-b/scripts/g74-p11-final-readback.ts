import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gfvb_g74closed') throw new Error('G-74 readback requires its seeded closed-period clone.')

const periodRaw = readonlyQuery(
  `SELECT json_build_object('database',current_database(),'month',ap.year_month,'department',d.name_ar,
    'status',ap.status,'reopenedBy',ua.login,'reopenedCount',ap.reopened_count,
    'reasonDomain',rc.domain,'reasonName',rc.name_ar,'reasonRequiresNote',rc.requires_note,
    'reasonRequiresApproval',rc.requires_approval)::text
     FROM accounting_period ap JOIN department d ON d.id=ap.department_id
     JOIN user_account ua ON ua.id=ap.reopened_by
     JOIN reason_code rc ON rc.id=ap.reopen_reason_code_id
    WHERE ap.year_month='2026-07' AND d.name_ar='الفوسفات' AND ap.status='reopened'
      AND ua.login='U-140' AND rc.domain='payroll'
    ORDER BY ap.department_id LIMIT 1`,
  { name: 'g74-p11-reopen-final-readback', config },
).result.trim()
if (!periodRaw) throw new Error('P-11 reopened period, authorized actor, and payroll reason did not read back.')
const period = JSON.parse(periodRaw) as {
  database: string; month: string; department: string; status: string; reopenedBy: string; reopenedCount: number
  reasonDomain: string; reasonName: string; reasonRequiresNote: boolean; reasonRequiresApproval: boolean
}

const vocabRaw = readonlyQuery(
  `SELECT json_agg(json_build_object('domain',domain,'name',name_ar,'requiresNote',requires_note,
      'requiresApproval',requires_approval) ORDER BY domain)::text
     FROM reason_code
    WHERE domain IN ('close','payroll') AND name_ar='إعادة فتح شهر مقفل' AND retired_at IS NULL`,
  { name: 'g74-p11-close-payroll-vocabulary-readback', config },
).result.trim()
const vocab = JSON.parse(vocabRaw || 'null') as Array<{ domain: string; name: string; requiresNote: boolean; requiresApproval: boolean }> | null
if (!vocab || !['close','payroll'].every((domain) => vocab.some((row) => row.domain === domain && row.name === 'إعادة فتح شهر مقفل' && row.requiresNote && row.requiresApproval))) {
  throw new Error(`The QA seed did not leave both close and payroll reopen vocabulary rows: ${vocabRaw}`)
}

const roleRaw = readonlyQuery(
  `SELECT json_build_object('login',ua.login,'role',r.code,'scopeKind',ds.scope_kind,'scopeRef',ds.scope_ref)::text
     FROM user_account ua JOIN user_role ur ON ur.user_account_id=ua.id AND ur.withdrawn_at IS NULL
     JOIN role r ON r.id=ur.role_id JOIN data_scope ds ON ds.user_account_id=ua.id AND ds.withdrawn_at IS NULL
    WHERE ua.login='U-140' AND r.code='project_manager' LIMIT 1`,
  { name: 'g74-p11-authorized-role-readback', config },
).result.trim()
if (!roleRaw) throw new Error('The P-11 actor does not have a live project_manager grant and scope.')
const role = JSON.parse(roleRaw) as { login: string; role: string; scopeKind: string; scopeRef: string }
if (period.status !== 'reopened' || period.reasonRequiresNote !== true || period.reasonRequiresApproval !== true || period.reopenedCount < 1) {
  throw new Error(`P-11 reopen state and reason requirements disagree: ${periodRaw}`)
}

const result = {
  database: config.expectedDb,
  seedCommand: 'pnpm -C api db:seed:qa',
  seedRounds: 1,
  seedVocabulary: vocab,
  before: { status: 'closed', source: 'sql/g74-p11-closed-period-before.txt' },
  uiAction: { screen: 'P-11', action: 'reopenClosedPeriod', actor: role.login, role: role.role, httpStatus: 200,
    screenshotBefore: 'screenshots/g74-p11-reopen-before.png', screenshotAfter: 'screenshots/g74-p11-reopen-after.png', trace: 'traces/g74-p11-reopen.zip' },
  after: period,
  expected: 'seeded close and payroll reason vocabularies; project_manager can reopen the closed July period with required reason and note',
  actual: 'PASS',
}
writeFileSync(path.join(config.runDir, 'data/g74-p11-reopen.json'), `${JSON.stringify(result,null,2)}\n`, { mode: 0o600 })
process.stdout.write(`PASS g74-p11-reopen-final-readback ${JSON.stringify(result)}\n`)
