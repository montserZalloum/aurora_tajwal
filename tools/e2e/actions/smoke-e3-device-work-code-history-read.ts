import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loginAs } from '../auth.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { e3 } from './index.js'

type World = { persons: Array<{ alias: string; id: string; jobNumber: string }> }
type Fixture = {
  contractId: string
  newCode: string
  previousCode: string | null
  reason: string
  hasActor: boolean
}

const quote = (value: string) => `'${value.replaceAll("'", "''")}'`

export async function runE3DeviceWorkCodeHistoryReadSmoke(): Promise<void> {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gfvc_code' || config.apiPort !== 3743 || config.appPort !== 4943) {
    throw new HarnessError('CONFIGURATION', 'E-3 work-code history read requires the guarded gfvc Cementra world on ports 3743/4943.')
  }
  const world = JSON.parse(readFileSync(path.join(config.runDir, 'system/world.json'), 'utf8')) as World
  const person = world.persons.find((item) => item.alias === 'C01')
  if (!person) throw new HarnessError('CONFIGURATION', 'E-3 history read needs the C01 alias from this QA world.')

  const raw = readonlyQuery(`
    SELECT json_build_object(
      'contractId',ec.id,
      'newCode',ae.after->>'device_work_code',
      'previousCode',ae.before->>'device_work_code',
      'reason',regexp_replace(ae.reason,'^تصحيح رمز العمل على الجهاز:\\s*',''),
      'hasActor',ae.actor_id IS NOT NULL
    )::text
      FROM employment_contract ec
      JOIN person p ON p.id=ec.person_id
      JOIN LATERAL (
        SELECT event.before,event.after,event.reason,event.actor_id
          FROM audit_event event
         WHERE event.entity_type='employment_contract' AND event.entity_id=ec.id
           AND event.reason LIKE 'تصحيح رمز العمل على الجهاز:%'
         ORDER BY event.at DESC,event.id DESC
         LIMIT 1
      ) ae ON true
     WHERE p.id=${quote(person.id)} AND ae.after->>'device_work_code'=ec.device_work_code
     ORDER BY ec.is_primary DESC,ec.id
     LIMIT 1
  `, { name: 'g62-e3-history-read-smoke-fixture', config }).result.trim()
  if (!raw) throw new HarnessError('CONFIGURATION', 'E-3 history read smoke could not find a persisted C01 device-work-code correction.')
  const fixture = JSON.parse(raw) as Fixture
  if (!fixture.hasActor) throw new HarnessError('DATABASE', 'E-3 history smoke fixture has no persisted audit actor.')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-133' })
  let result: Record<string, unknown>
  try {
    const page = await loginAs(context, 'U-133', config)
    const history = await e3.readDeviceWorkCodeHistory(page, {
      person: person.jobNumber,
      personId: person.id,
      contract: fixture.contractId,
      asOf: '2026-07-03',
    }, { config, evidence: 'full', evidenceKey: 'g62-e3-c01-closed-month-history' }) as {
      recordCount: number
      records: Array<{ previousCode: string | null; newCode: string | null; actorVisible: boolean; reason: string }>
      empty: boolean
    }
    const matching = history.records.find((entry) => entry.newCode === fixture.newCode && entry.reason === fixture.reason)
    if (!matching || matching.previousCode !== fixture.previousCode || !matching.actorVisible || history.empty) {
      throw new HarnessError('DATABASE', 'E-3 history UI read did not match the persisted old/new code, reason, and actor evidence.')
    }
    result = {
      database: config.expectedDb,
      actor: 'U-133 / HR',
      alias: person.alias,
      action: 'e3.readDeviceWorkCodeHistory',
      recordCount: history.recordCount,
      oldCodeVisible: matching.previousCode === fixture.previousCode,
      newCodeVisible: matching.newCode === fixture.newCode,
      reasonVisible: matching.reason === fixture.reason,
      actorVisible: matching.actorVisible,
      readOnly: true,
      trace: 'traces/g62-e3-c01-closed-month-history.zip',
    }
  } finally {
    await closeContext(context)
    await browser.close()
  }

  const outputPath = path.join(config.runDir, 'data/g62-e3-history-read-smoke.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`PASS e3-device-work-code-history-read ${JSON.stringify(result)}\n`)
}
