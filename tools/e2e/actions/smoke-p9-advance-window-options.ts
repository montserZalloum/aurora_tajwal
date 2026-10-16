import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { assertGuardedDatabase, loadConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import { p9 } from './index.js'

export async function runP9AdvanceWindowOptionsSmoke() {
  const config = loadConfig()
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gfvc_adv' || config.apiPort !== 3743 || config.appPort !== 4943) {
    throw new HarnessError('CONFIGURATION', 'The P-9 advance-window smoke requires the lane C Shutdown clone and ports.')
  }
  const actor = 'QA-SHUT0405-PAYROLL'
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: actor })
  try {
    const page = await loginAs(context, actor, config)
    const overlapping = await p9.inspectAdvanceWindowOptions(page, {
      periodStart: '2026-10-15', periodEnd: '2026-10-17',
    }, { config, evidence: 'shot', evidenceKey: 'g88-p9-overlapping-window-picker' })
    const nonoverlapping = await p9.inspectAdvanceWindowOptions(page, {
      periodStart: '2026-04-13', periodEnd: '2026-05-17',
    }, { config, evidence: 'shot', evidenceKey: 'g88-p9-nonoverlapping-window-picker' })
    const sql = JSON.parse(readonlyQuery(`
      WITH cycle AS (SELECT legal_entity_id FROM pay_cycle WHERE kind='free_date' ORDER BY created_at LIMIT 1)
      SELECT json_build_object(
        'cycleEntityWindowCount', (SELECT count(*) FROM advance_request_window w, cycle c WHERE w.legal_entity_id=c.legal_entity_id),
        'overlapCount', (SELECT count(*) FROM advance_request_window w, cycle c
          WHERE w.legal_entity_id=c.legal_entity_id
            AND w.opens_at < TIMESTAMPTZ '2026-10-18 00:00:00+03'
            AND w.closes_at > TIMESTAMPTZ '2026-10-15 00:00:00+03'),
        'nonoverlapCount', (SELECT count(*) FROM advance_request_window w, cycle c
          WHERE w.legal_entity_id=c.legal_entity_id
            AND w.opens_at < TIMESTAMPTZ '2026-05-18 00:00:00+03'
            AND w.closes_at > TIMESTAMPTZ '2026-04-13 00:00:00+03')
      )::text
    `, { name: 'g88-p9-window-picker-sql-readback', config }).result.trim()) as {
      cycleEntityWindowCount: number; overlapCount: number; nonoverlapCount: number
    }
    const windowChoices = overlapping.options.map((option) => option.label)
    if (overlapping.controlTag !== 'SELECT' || overlapping.options.length !== sql.overlapCount
      || nonoverlapping.options.length !== sql.nonoverlapCount
      || sql.overlapCount !== 1 || sql.nonoverlapCount !== 0) {
      throw new Error(`P-9 window choices differ from same-entity date overlap SQL: ${JSON.stringify({ controlTag: overlapping.controlTag, visibleOverlapCount: overlapping.options.length, visibleNonoverlapCount: nonoverlapping.options.length, sql })}`)
    }
    const output = {
      database: config.expectedDb,
      actor,
      dates: { overlap: ['2026-10-15', '2026-10-17'], nonoverlap: ['2026-04-13', '2026-05-17'] },
      pickerControl: overlapping.controlTag,
      overlappingWindowLabels: windowChoices,
      nonoverlappingWindowLabels: nonoverlapping.options.map((option) => option.label),
      sqlReadback: sql,
      result: 'PASS',
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data/g88-p9-window-picker.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS p9.inspectAdvanceWindowOptions ${JSON.stringify({ pickerControl: overlapping.controlTag, overlappingChoices: overlapping.options.length, nonoverlappingChoices: nonoverlapping.options.length })}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
