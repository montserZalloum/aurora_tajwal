import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { e3 } from './index.js'

type Fixture = {
  contractId: string
  person: string
  personId: string
  previousCode: string | null
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`

export async function runE3CorrectDeviceWorkCodeSmoke(): Promise<void> {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gf_wcode' || config.apiPort !== 3733 || config.appPort !== 4933) {
    throw new HarnessError('CONFIGURATION', 'E-3 device work-code correction requires tajwal_qa_gf_wcode on ports 3733/4933.')
  }

  const fixtureRaw = readonlyQuery(`
    SELECT json_build_object(
      'contractId', ec.id,
      'person', p.master_job_number,
      'personId', p.id,
      'previousCode', ec.device_work_code
    )::text
      FROM employment_contract ec
      JOIN person p ON p.id = ec.person_id
     WHERE ec.effective_from <= CURRENT_DATE
       AND (ec.effective_to IS NULL OR ec.effective_to > CURRENT_DATE)
       AND p.master_job_number IS NOT NULL
     ORDER BY (ec.device_work_code IS NULL) DESC, p.master_job_number, ec.id
     LIMIT 1
  `, { name: 'g62-e3-device-work-code-correction-fixture', config }).result.trim()
  if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'E-3 correction smoke needs one active contract with a searchable employee job number.')
  const fixture = JSON.parse(fixtureRaw) as Fixture

  const nextCode = `GF-WCODE-${Date.now()}`
  const reason = 'تصحيح تجريبي موثق لرمز العمل على الجهاز'
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-133' })
  let result: Record<string, unknown>
  try {
    const page = await loginAs(context, 'U-133', config)
    const correction = await e3.correctDeviceWorkCode(page, {
      person: fixture.person,
      personId: fixture.personId,
      contract: fixture.contractId,
      deviceWorkCode: nextCode,
      reason,
      asOf: new Date().toISOString().slice(0, 10),
    }, { config })
    if (correction.status < 200 || correction.status >= 300) {
      throw new ProductError('API_NON_2XX', `E-3 correction smoke returned HTTP ${correction.status}.`, { status: correction.status })
    }

    const savedRaw = readonlyQuery(`
      SELECT json_build_object('deviceWorkCode', device_work_code)::text
        FROM employment_contract WHERE id=${quote(fixture.contractId)}
    `, { name: 'g62-e3-device-work-code-correction-readback', config }).result.trim()
    const saved = savedRaw ? JSON.parse(savedRaw) as { deviceWorkCode: string | null } : null
    if (saved?.deviceWorkCode !== nextCode) {
      throw new HarnessError('DATABASE', 'E-3 correction smoke read-back did not match the submitted device work code.')
    }

    const row = page.locator(`[data-row-key="${fixture.contractId}"]`)
    const historyButton = row.getByTestId('e3-device-work-code-history')
    await historyButton.click()
    const history = page.getByTestId('dialog-device-work-code-history')
    await history.waitFor({ state: 'visible' })
    await history.getByText(nextCode, { exact: true }).waitFor({ state: 'visible' })
    await history.getByText(reason, { exact: true }).waitFor({ state: 'visible' })

    const auditRaw = readonlyQuery(`
      SELECT json_build_object(
        'previousCode', before->>'device_work_code',
        'newCode', after->>'device_work_code',
        'reason', reason
      )::text
        FROM audit_event
       WHERE entity_type='employment_contract' AND entity_id=${quote(fixture.contractId)}
         AND reason=${quote(`تصحيح رمز العمل على الجهاز: ${reason}`)}
       ORDER BY at DESC LIMIT 1
    `, { name: 'g62-e3-device-work-code-correction-audit-readback', config }).result.trim()
    if (!auditRaw) throw new HarnessError('DATABASE', 'E-3 correction smoke did not find the new audit event.')
    const audit = JSON.parse(auditRaw) as { previousCode: string | null; newCode: string | null; reason: string }
    if (audit.previousCode !== fixture.previousCode || audit.newCode !== nextCode) {
      throw new HarnessError('DATABASE', 'E-3 correction audit read-back differs from the submitted correction.')
    }

    result = {
      database: config.expectedDb,
      actor: 'U-133 / HR',
      action: 'e3.correctDeviceWorkCode',
      status: correction.status,
      previousCode: audit.previousCode,
      newCode: audit.newCode,
      reason: audit.reason,
      historyVisible: true,
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }

  const outputPath = path.join(config.runDir, 'data/e3-correct-device-work-code-smoke.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS e3-correct-device-work-code ${JSON.stringify({ database: config.expectedDb, action: 'e3.correctDeviceWorkCode', historyVisible: true })}\n`)
}
