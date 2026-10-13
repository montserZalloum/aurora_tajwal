import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { e2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'G-29 E-2 owner-question read requires tajwal_qa_gx_b2.')
const org = JSON.parse(readFileSync(path.join(config.runDir, 'data/scopeux-qa-org.json'), 'utf8')) as { departmentId: string }
const alias = 'E18'
const targetDepartmentId = org.departmentId.replace(/'/g, "''")
const targetPersonIds = executePsql(config, `BEGIN READ ONLY;
SELECT p.id
FROM person p
JOIN employment_contract ec ON ec.person_id=p.id
CROSS JOIN department d
WHERE p.name_ar LIKE '%${alias}%'
  AND d.id='${targetDepartmentId}'
  AND ec.legal_entity_id=d.legal_entity_id
  AND ec.department_id<>d.id
  AND ec.effective_from<=DATE '2026-07-07'
  AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-07-07')
LIMIT 2;
ROLLBACK;`, { applicationName: 'scopeux-g29-e2-owner-question-person-lookup-readonly' })
  .split(/\r?\n/).filter(Boolean)
if (targetPersonIds.length !== 1 || !/^[A-Za-z0-9_-]+$/.test(targetPersonIds[0]!)) {
  throw new HarnessError('DATABASE', 'The read-only alias lookup did not resolve exactly one synthetic person reference.')
}
const relationRows = executePsql(config, `BEGIN READ ONLY;
SELECT
  count(DISTINCT p.id),
  count(DISTINCT ec.id) FILTER (WHERE ec.legal_entity_id=d.legal_entity_id),
  count(DISTINCT ec.id) FILTER (WHERE ec.legal_entity_id=d.legal_entity_id AND ec.department_id<>d.id)
FROM person p
JOIN employment_contract ec ON ec.person_id=p.id
CROSS JOIN department d
WHERE p.name_ar LIKE '%${alias}%'
  AND d.id='${targetDepartmentId}'
  AND ec.effective_from<=DATE '2026-07-07'
  AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-07-07');
ROLLBACK;`, { applicationName: 'scopeux-g29-e2-owner-question-readonly' })
  .split(/\r?\n/).filter(Boolean).map((line) => line.split('\t'))
const [sourcePersonCountRaw, sameEntityContractCountRaw, otherDepartmentContractCountRaw] = relationRows[0] ?? []
const sameEntityDifferentDepartment = Number(sourcePersonCountRaw) === 1
  && Number(sameEntityContractCountRaw) > 0 && Number(otherDepartmentContractCountRaw) > 0

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-B2-HR-SUPERVISOR' })
try {
  const page = await loginAs(context, 'QA-B2-HR-SUPERVISOR', config)
  const auth = await page.evaluate(async (departmentId) => {
    const response = await fetch('/api/auth/me', { credentials: 'include' })
    const body = await response.json().catch(() => ({})) as {
      roles?: unknown; permissions?: unknown; scopes?: Array<{ kind?: string; ref?: string }>
    }
    const roles = Array.isArray(body.roles) ? body.roles.filter((value): value is string => typeof value === 'string') : []
    const permissions = Array.isArray(body.permissions) ? body.permissions.filter((value): value is string => typeof value === 'string') : []
    const scopes = Array.isArray(body.scopes) ? body.scopes : []
    return {
      httpStatus: response.status,
      hrRole: roles.includes('hr'),
      siteSupervisorRole: roles.includes('site_supervisor'),
      personReadPermission: permissions.includes('identity.person.read'),
      scopeCount: scopes.length,
      exactTargetDepartmentScope: scopes.some((scope) => scope.kind === 'department' && scope.ref === departmentId),
      legalEntityScope: scopes.some((scope) => scope.kind === 'legal_entity'),
    }
  }, org.departmentId)

  let e2Read: Record<string, unknown>
  try {
    const read = await e2.readPersonFile(page, { person: alias, personId: targetPersonIds[0] }, { config })
    e2Read = {
      action: 'readPersonFile',
      personDetailStatus: read.personDetailStatus,
      profileVisible: read.profileVisible,
      safeSectionCount: read.sectionCount,
      disposition: read.personDetailStatus === 200 && read.profileVisible ? 'visible-read'
        : read.personDetailStatus !== null ? `http-${read.personDetailStatus}` : 'screen-without-detail-status',
    }
  } catch (error) {
    e2Read = {
      disposition: error instanceof ProductError ? `product-response-${error.status ?? 'unknown'}`
        : error instanceof HarnessError ? `harness-${error.kind}`
          : error instanceof Error ? `uncertain-${error.name}` : 'uncertain-unknown',
    }
  }

  const result = {
    case: 'G-29 same-entity other-department E-2 owner-question read',
    database: config.expectedDb,
    actor: auth,
    target: { alias, sameEntityDifferentDepartment, personCount: Number(sourcePersonCountRaw), sameEntityContractCount: Number(sameEntityContractCountRaw), otherDepartmentContractCount: Number(otherDepartmentContractCountRaw) },
    e2: e2Read,
    interpretation: 'owner question: direct E-2 lookup of a known synthetic same-entity other-department person using a private alias-to-person reference; HTTP/action outcome is evidence for this read only and does not prove an outside-entity boundary',
    privacy: { rawPersonIds: false, nationalIds: false, personNames: false, profileValues: false, scopeReferences: false },
  }
  const output = path.join(config.runDir, 'data/scopeux-g29-hr-composite-e2-owner-question.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`HR composite direct E-2 owner-question read: ${String((e2Read as any).disposition)}; target same-entity other department=${sameEntityDifferentDepartment}.\n`)
} finally {
  await closeContext(context).catch(() => undefined)
  try { unlinkSync(authStatePath('QA-B2-HR-SUPERVISOR', config)) } catch { /* no saved session */ }
  await browser.close()
}
