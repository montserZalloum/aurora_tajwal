import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { authStatePath, loginAs } from '../auth.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { a14 } from './index.js'

const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const CURRENT_CHAIN_VALID_FROM = '2026-07-05'
const PROBE_VALID_FROM = '2027-01-01'
const OWNER = 'U-140'

type ChainSnapshot = { count: number; digest: string | null }

function activeChainSnapshot(config: ReturnType<typeof loadConfig>): ChainSnapshot {
  const raw = readonlyQuery(`
    SELECT json_build_object('count', count(*)::int, 'digest', min(chain_digest))::text
    FROM (
      SELECT md5(jsonb_build_object(
        'validFrom', to_char(ac.valid_from, 'YYYY-MM-DD'),
        'stations', (
          SELECT json_agg(jsonb_build_object(
            'code', r.code,
            'kind', st.station_kind,
            'required', st.required,
            'mode', CASE WHEN st.allows_dual THEN 'dual' WHEN st.rotating THEN 'rotating' ELSE 'single' END,
            'sla', st.turnaround_sla_hours,
            'sequence', st.sequence
          ) ORDER BY st.sequence)
          FROM approval_station st JOIN role r ON r.id = st.role_id
          WHERE st.chain_id = ac.id
        )
      )::text) AS chain_digest
      FROM approval_chain ac JOIN client c ON c.id = ac.scope_ref
      WHERE ac.scope_kind = 'client' AND c.name_ar = '${CLIENT}'
        AND ac.valid_from = DATE '${CURRENT_CHAIN_VALID_FROM}'
        AND ac.valid_from <= CURRENT_DATE
        AND (ac.valid_to IS NULL OR ac.valid_to > CURRENT_DATE)
    ) active_chain
  `, { name: 'a14-missing-reason-current-chain', config }).result.trim()
  return JSON.parse(raw) as ChainSnapshot
}

/** Focused A-14 refusal smoke: current Phosphate chain, disabled Save, reasonless 422, and unchanged chain. */
export async function runA14MissingReasonSmoke(): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== 'tajwal_qa_gx_b2') {
    throw new HarnessError('CONFIGURATION', 'The focused A-14 refusal smoke requires tajwal_qa_gx_b2.')
  }
  const before = activeChainSnapshot(config)
  if (before.count !== 1 || !before.digest) {
    throw new HarnessError('CONFIGURATION', 'The current Phosphate approval-chain fixture is absent or ambiguous.')
  }

  const health = await fetch(`${config.appUrl}/api/health`)
  if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) {
    throw new HarnessError('CONFIGURATION', 'The QA app proxy is not connected to the configured API.')
  }

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: OWNER })
  try {
    const page = await loginAs(context, OWNER, config)
    const refusal = await a14.probeForkWithoutReason(page, {
      client: CLIENT,
      sourceValidFrom: CURRENT_CHAIN_VALID_FROM,
      valid_from: PROBE_VALID_FROM,
    }, { config, evidence: 'shot', evidenceKey: 'a14-missing-reason' })

    if (!refusal.uiSaveDisabled || refusal.directStatus !== 422 || refusal.directCode !== 'ValidationFailed'
      || !refusal.directField.includes('reason')) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-14 did not block Save and refuse the reasonless API request with a reason-validation 422.')
    }
    if (refusal.dialogScreenshot !== 'screenshots/a14-missing-reason-dialog.png'
      || !existsSync(path.join(config.runDir, refusal.dialogScreenshot))) {
      throw new HarnessError('EVIDENCE', 'A-14 did not retain the dialog-only missing-reason checkpoint.')
    }

    const after = activeChainSnapshot(config)
    if (after.count !== before.count || after.digest !== before.digest) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'The refused A-14 request changed the current Phosphate chain.')
    }

    const evidence = {
      case: 'a14-missing-reason',
      database: config.expectedDb,
      actor: 'U-140/project-manager-owner',
      sourceValidFrom: CURRENT_CHAIN_VALID_FROM,
      uiSaveDisabled: refusal.uiSaveDisabled,
      directStatus: refusal.directStatus,
      directCode: refusal.directCode,
      reasonField: refusal.directField,
      dialogScreenshot: refusal.dialogScreenshot,
      activeChainCountBefore: before.count,
      activeChainDigestBefore: before.digest,
      activeChainCountAfter: after.count,
      activeChainDigestAfter: after.digest,
      unchanged: true,
    }
    const outputPath = path.join(config.runDir, 'data/a14-missing-reason-smoke.json')
    mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
    writeFileSync(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS a14-missing-reason ${JSON.stringify(evidence)}\n`)
  } finally {
    await closeContext(context).catch(() => undefined)
    try { unlinkSync(authStatePath(OWNER, config)) } catch { /* no auth state was written */ }
    await browser.close()
  }
}
