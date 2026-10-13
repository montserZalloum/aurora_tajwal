import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import { HarnessError, ProductError } from '../errors.js'
import { addComponent, approveAdjustment, cancelAdjustment, editComponent } from './p7.js'
import { readPayslip } from './p4.js'

function moneyUnits(value: string): bigint | null {
  const normalized = value.replaceAll(',', '').replaceAll('−', '-').replace(/[^\d.-]/g, '')
  const match = normalized.match(/-?\d+(?:\.\d{1,4})?/)
  if (!match) return null
  const negative = match[0].startsWith('-')
  const [whole = '0', fractional = ''] = match[0].replace(/^-/, '').split('.')
  const units = BigInt(whole) * 10000n + BigInt(`${fractional}0000`.slice(0, 4))
  return negative ? -units : units
}

/** Opt-in smoke scoped to the id returned by this run; it never searches for or cancels pre-existing adjustments. */
export async function runP7EditAdjustmentSmoke() {
  const config = loadConfig()
  const required = (name: string) => {
    const value = process.env[name]?.trim()
    if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the P-7 edit adjustment smoke.`)
    return value
  }
  const alias = required('TAJWAL_E2E_P7_ALIAS')
  const personSearch = required('TAJWAL_E2E_P7_PERSON')
  const categoryLabel = required('TAJWAL_E2E_P7_CATEGORY')
  const targetPeriod = required('TAJWAL_E2E_P7_TARGET_PERIOD')
  const makerLogin = required('TAJWAL_E2E_P7_MAKER')
  const checkerLogin = required('TAJWAL_E2E_P7_CHECKER')
  if (!/^E\d{2}$/.test(alias)) throw new HarnessError('CONFIGURATION', 'TAJWAL_E2E_P7_ALIAS must be a cohort alias such as E20.')
  if (makerLogin === checkerLogin) throw new HarnessError('CONFIGURATION', 'Use different maker and checker logins.')

  const browser = await launchBrowser(config)
  const maker = await createContext(browser, { config, userId: makerLogin })
  const checker = await createContext(browser, { config, userId: checkerLogin })
  let createdId = ''
  let cancelled = false
  let cleanupFailure: { errorClass: string; message: string } | undefined
  try {
    const makerPage = await loginAs(maker, makerLogin, config)
    const checkerPage = await loginAs(checker, checkerLogin, config)
    const before = await readPayslip(makerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    const suffix = Date.now().toString(36)
    const created = await addComponent(makerPage, {
      personSearch, categoryLabel, sign: -1, amount: '0.0100', targetPeriod,
      reason: `DERIVED P-7 edit smoke ${suffix} create`,
    }, { config })
    createdId = created.id
    const pending = await readPayslip(makerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    if (moneyUnits(before.net) === null || moneyUnits(pending.net) !== moneyUnits(before.net)) throw new Error('Pending P-7 smoke adjustment changed P-4 net.')

    await approveAdjustment(checkerPage, { id: createdId, reason: `DERIVED P-7 edit smoke ${suffix} first approval` }, { config })
    const firstApproved = await readPayslip(checkerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    const firstLine = firstApproved.lines.find((line) => line.id === createdId)
    if (!firstLine || moneyUnits(firstApproved.net) !== moneyUnits(before.net)! - 100n) throw new Error('P-4 did not show the first approved -0.0100 adjustment.')

    await editComponent(makerPage, {
      id: createdId, personSearch, filterPeriod: targetPeriod, categoryLabel, sign: -1, amount: '0.0200', targetPeriod,
      reason: `DERIVED P-7 edit smoke ${suffix} edit`,
    }, { config })
    const editedPending = await readPayslip(makerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    if (moneyUnits(editedPending.net) !== moneyUnits(firstApproved.net) || editedPending.lines.find((line) => line.id === createdId)?.amount !== firstLine.amount) {
      throw new Error('Editing an approved P-7 adjustment changed its prior effect before re-approval.')
    }

    await approveAdjustment(checkerPage, { id: createdId, reason: `DERIVED P-7 edit smoke ${suffix} re-approval` }, { config })
    const reapproved = await readPayslip(checkerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    const editedLine = reapproved.lines.find((line) => line.id === createdId)
    if (!editedLine || moneyUnits(reapproved.net) !== moneyUnits(before.net)! - 200n || !editedLine.amount.includes('0.02')) {
      throw new Error('P-4 did not show the re-approved -0.0200 adjustment and exact net change.')
    }

    await cancelAdjustment(checkerPage, { id: createdId, reason: `DERIVED P-7 edit smoke ${suffix} cancel` }, { config })
    cancelled = true
    const final = await readPayslip(checkerPage, { person: personSearch, month: targetPeriod }, { config, evidence: 'none' })
    if (moneyUnits(final.net) !== moneyUnits(before.net)) throw new Error('Cancelling the P-7 smoke adjustment did not restore the initial net.')

    const auditRaw = readonlyQuery(`SELECT json_build_object(
      'actions', array_agg(action ORDER BY at,id),
      'events', count(*),
      'every_event_has_actor', bool_and(actor_id IS NOT NULL),
      'every_event_has_after', bool_and(after IS NOT NULL),
      'every_event_has_reason', bool_and(length(trim(reason)) >= 3),
      'distinct_actors', count(DISTINCT actor_id)
    )::text FROM audit_event WHERE entity_type='payslip_line' AND entity_id='${createdId}'`, { name: 'p7-edit-smoke-audit', config }).result.trim()
    const audit = JSON.parse(auditRaw) as { actions: string[]; events: number; every_event_has_actor: boolean; every_event_has_after: boolean; every_event_has_reason: boolean; distinct_actors: number }
    const result = {
      alias,
      statuses: { create: created.status, firstApproval: 'approved', edit: 'pending', reapproval: 'approved', cancel: 'cancelled' },
      amounts: { firstApproved: '-0.0100', editedAndApproved: '-0.0200' },
      netChecks: { pendingUnchanged: true, editEffectRetainedUntilApproval: true, reapprovalDelta: '-0.0100', cancellationRestored: true },
      audit,
    }
    if (audit.events !== 5 || !audit.every_event_has_actor || !audit.every_event_has_after || !audit.every_event_has_reason || audit.distinct_actors < 2) {
      throw new Error('P-7 smoke audit did not contain all five actor/reasoned lifecycle events from distinct actors.')
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
    writeFileSync(path.join(config.runDir, 'data', 'gx-b1-p7-edit-adjustment-smoke.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS p7-edit-adjustment ${JSON.stringify(result)}\n`)
  } finally {
    if (createdId && !cancelled) {
      try {
        await cancelAdjustment(await loginAs(checker, checkerLogin, config), { id: createdId, reason: 'DERIVED P-7 edit smoke cleanup by returned id' }, { config })
        cancelled = true
      } catch (error) {
        const errorClass = error instanceof HarnessError
          ? `harness:${error.kind}`
          : error instanceof ProductError
            ? `product:${error.kind}`
            : error instanceof Error
              ? `error:${error.name}`
              : 'unknown'
        cleanupFailure = {
          errorClass,
          message: 'Could not cancel the smoke-owned adjustment by its returned id; inspect P-4 and P-7 before freeze.',
        }
      }
    }
    if (cleanupFailure) {
      mkdirSync(path.join(config.runDir, 'data'), { recursive: true })
      const cleanup = {
        alias,
        cleanupAttempted: true,
        cleanupFailed: true,
        ...cleanupFailure,
      }
      writeFileSync(path.join(config.runDir, 'data', 'gx-b1-p7-edit-adjustment-cleanup-gap.json'), `${JSON.stringify(cleanup, null, 2)}\n`, { mode: 0o600 })
      process.stderr.write(`CLEANUP-FAILED p7-edit-adjustment ${JSON.stringify(cleanup)}\n`)
    }
    await closeContext(maker)
    await closeContext(checker)
    await browser.close()
  }
}

if (process.argv[1]?.endsWith('/smoke-p7-edit-adjustment.ts')) await runP7EditAdjustmentSmoke()
