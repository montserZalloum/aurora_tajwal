import type { Locator } from 'playwright-core'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { choose, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type ChainStationDraft = {
  role: string
  kind: 'preparer' | 'supervisor' | 'custom' | 'hr' | 'payroll_intake' | 'client_rep'
  required: boolean
  mode: 'single' | 'dual' | 'rotating'
  sla: number | null
}

export type StationChange = Partial<Pick<ChainStationDraft, 'required' | 'mode' | 'sla'>>

function dateLabel(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) throw new HarnessError('CONFIGURATION', `Invalid date ${iso}; expected YYYY-MM-DD.`)
  return `${match[3]}/${match[2]}/${match[1]}`
}

async function selectClient(page: ActionPage, client: string): Promise<void> {
  await choose(page.getByTestId('a14-client'), client)
  await page.waitForLoadState('networkidle')
}

async function selectVersion(page: ActionPage, validFrom?: string): Promise<void> {
  const versions = page.getByTestId('a14-version')
  const count = await versions.count()
  if (!count) throw new HarnessError('SELECTOR_NOT_FOUND', 'The selected client has no approval-chain version to edit.')
  if (!validFrom) return
  const label = `سارية من ${dateLabel(validFrom)}`
  const version = versions.filter({ hasText: label })
  const matches = await version.count()
  if (matches !== 1) throw new HarnessError(matches ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one approval-chain version from ${validFrom}.`)
  await version.click()
  await page.getByTestId('a14-detail').waitFor({ state: 'visible' })
}

async function editStationFields(row: Locator, station: ChainStationDraft, requiredEditable: boolean): Promise<void> {
  if (station.kind !== 'preparer') await row.getByTestId('a14-kind').selectOption(station.kind)
  await choose(row.getByTestId('a14-role'), station.role)
  if (requiredEditable) {
    const required = row.getByTestId('a14-required')
    if (await required.count()) await required.selectOption(station.required ? 'required' : 'skippable')
  } else if (!station.required) {
    throw new HarnessError('CONFIGURATION', 'The first and last A-14 stations are fixed as required.')
  }
  await row.getByTestId('a14-mode').selectOption(station.mode)
  const sla = row.getByTestId('a14-sla')
  if (station.sla === null) await sla.fill('')
  else await sla.fill(String(station.sla))
}

async function applyChange(row: Locator, change: StationChange): Promise<void> {
  if (change.required !== undefined) {
    const required = row.getByTestId('a14-required')
    if (!await required.count()) throw new HarnessError('SELECTOR_NOT_FOUND', 'The selected station has no editable required setting.')
    if (!await required.isEnabled()) throw new HarnessError('CONFIGURATION', 'The selected station required setting is fixed on A-14.')
    await required.selectOption(change.required ? 'required' : 'skippable')
  }
  if (change.mode !== undefined) await row.getByTestId('a14-mode').selectOption(change.mode)
  if (change.sla !== undefined) await row.getByTestId('a14-sla').fill(change.sla === null ? '' : String(change.sla))
}

async function stationRow(container: Locator, role: string): Promise<Locator> {
  const rows = container.getByTestId('a14-station')
  const matches: Locator[] = []
  for (let index = 0; index < await rows.count(); index += 1) {
    const row = rows.nth(index)
    const label = await row.getByTestId('a14-role').locator('input[role="combobox"]').inputValue()
    if (label === role) matches.push(row)
  }
  if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one chain station for role ${role}.`)
  return matches[0]!
}

export async function openClientChain(page: ActionPage, client: string, opts: ActionOptions = {}) {
  return onScreen(page, 'A-14', 'openClientChain', opts, async () => {
    await selectClient(page, client)
    const versions = await page.getByTestId('a14-version').evaluateAll((rows) => rows.map((row) => ({ key: row.getAttribute('data-row-key') ?? '', text: (row as HTMLElement).innerText.trim() })))
    const detail = page.getByTestId('a14-detail')
    return { client, versions, selected: await detail.count() ? (await detail.innerText()).trim() : '' }
  })
}

export async function createChainVersion(
  page: ActionPage,
  input: { client: string; valid_from: string; stations: ChainStationDraft[]; name?: string },
  opts: ActionOptions = {},
) {
  return onScreen(page, 'A-14', 'createChainVersion', opts, async () => {
    if (input.stations.length < 2) throw new HarnessError('CONFIGURATION', 'An approval chain needs at least two stations.')
    if (input.stations[0]?.kind !== 'preparer') throw new HarnessError('CONFIGURATION', 'The first approval-chain station must be the preparer.')
    await selectClient(page, input.client)
    await page.getByTestId('a14-create').click()
    const dialog = page.getByTestId('dialog-a14-chain')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a14-valid-from').fill(input.valid_from)
    await dialog.getByTestId('a14-name').fill(input.name ?? `سلسلة ${input.client}`)
    while (await dialog.getByTestId('a14-station').count() < input.stations.length) await dialog.getByTestId('a14-add').click()
    const rows = dialog.getByTestId('a14-station')
    for (let index = 0; index < input.stations.length; index += 1) {
      await editStationFields(rows.nth(index), input.stations[index]!, index > 0 && index < input.stations.length - 1)
    }
    return clickAndWaitForApi(dialog.getByTestId('a14-save'), {
      page,
      method: 'POST',
      urlPattern: /\/api\/approval-chains(?:\?|$)/,
    })
  })
}

export async function editStationInPlace(
  page: ActionPage,
  input: { client: string; station: string; change: StationChange & { role?: string } },
  opts: ActionOptions = {},
) {
  return onScreen(page, 'A-14', 'editStationInPlace', opts, async () => {
    await selectClient(page, input.client)
    await selectVersion(page)
    await page.getByTestId('a14-edit-live').click()
    const dialog = page.getByTestId('dialog-a14-chain')
    await dialog.waitFor({ state: 'visible' })
    const row = await stationRow(dialog, input.station)
    if (input.change.role) await choose(row.getByTestId('a14-role'), input.change.role)
    await applyChange(row, input.change)
    return clickAndWaitForApi(row.getByTestId('a14-save-station'), {
      page,
      method: 'PUT',
      urlPattern: /\/api\/approval-chains\/[^/]+\/stations\/[^/?]+(?:\?|$)/,
    })
  })
}

export async function forkWithChange(
  page: ActionPage,
  input: { client: string; station: string; valid_from: string; reason: string; change: StationChange; sourceValidFrom?: string },
  opts: ActionOptions = {},
) {
  return onScreen(page, 'A-14', 'forkWithChange', opts, async () => {
    if (input.reason.trim().length < 3 || input.reason.trim().length > 1000) throw new HarnessError('CONFIGURATION', 'A chain version requires a reason of 3–1000 characters.')
    await selectClient(page, input.client)
    await selectVersion(page, input.sourceValidFrom)
    await page.getByTestId('a14-fork').click()
    const dialog = page.getByTestId('dialog-a14-chain')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a14-valid-from').fill(input.valid_from)
    const reason = dialog.getByTestId('a14-reason')
    await (await reason.count() ? reason : dialog.getByRole('textbox', { name: 'سبب إنشاء الإصدار الجديد', exact: true })).fill(input.reason)
    await applyChange(await stationRow(dialog, input.station), input.change)
    return clickAndWaitForApi(dialog.getByTestId('a14-save'), {
      page,
      method: 'PUT',
      urlPattern: /\/api\/approval-chains\/[^/?]+(?:\?|$)/,
    })
  })
}

export async function readClientsWithoutChain(page: ActionPage, _input: object = {}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-14', 'readClientsWithoutChain', opts, async () => {
    await page.waitForLoadState('networkidle')
    const rows = await page.getByTestId('a14-coverage-row').evaluateAll((items) => items.map((row) => {
      const group = row.closest('[data-testid="a14-coverage-group"]')
      const client = group?.querySelector('h3')?.textContent?.trim() ?? ''
      return {
        key: row.getAttribute('data-row-key') ?? '',
        client,
        text: [client, (row as HTMLElement).innerText].filter(Boolean).join(' — ').replace(/\s+/g, ' ').trim(),
      }
    }))
    return { rows, count: rows.length }
  })
}
