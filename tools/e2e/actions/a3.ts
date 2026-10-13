import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { byTestIdOrText, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type CreateWorkPackageInput = {
  clientName: string
  commercialContractLabel: string
  commercialContractValidFrom: string
  name: string
  validFrom: string
  validTo?: string
  poNumber?: string
  budget?: string
  status?: 'active' | 'completed' | 'suspended'
}

async function openCommercialContractPicker(page: ActionPage, clientName: string) {
  await byTestIdOrText(page, 'a3-create', 'button', 'حزمة عمل جديدة').click()
  const dialog = page.getByTestId('dialog-a3-create').or(page.getByRole('dialog', { name: 'حزمة عمل جديدة' })).first()
  await dialog.waitFor({ state: 'visible' })

  const client = dialog.getByTestId('a3-client').or(dialog.getByLabel('العميل')).first()
  const clientOptions = client.locator('option').filter({ hasText: clientName })
  await clientOptions.first().waitFor({ state: 'attached' })
  const clientCount = await clientOptions.count()
  if (clientCount !== 1) {
    throw new HarnessError(clientCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-3 client option for ${clientName}.`)
  }
  const clientId = await clientOptions.first().getAttribute('value')
  if (!clientId) throw new HarnessError('SELECTOR_NOT_FOUND', `A-3 client ${clientName} has no option value.`)
  const contractsResponse = page.waitForResponse(response =>
    response.request().method() === 'GET' && response.url().includes(`/clients/${clientId}/commercial-contracts`),
  { timeout: 8000 })
  await client.selectOption(clientId)
  const response = await contractsResponse
  const payload = await response.json().catch(() => null) as { rows?: Array<{ id?: string; contract_number?: string | null; valid_from?: string }> } | null

  const contract = dialog.getByTestId('a3-commercial-contract').or(dialog.getByLabel('العقد التجاري')).first()
  const expectedOptions = (payload?.rows ?? []).length
  if (expectedOptions) await contract.locator('option').nth(1).waitFor({ state: 'attached' })
  const options = await contract.locator('option').evaluateAll(nodes => nodes.map(node => (node.textContent ?? '').trim()).filter(Boolean))
  return { dialog, contract, contractOptions: options, contractRows: payload?.rows ?? [], responseStatus: response.status() }
}

export async function createWorkPackage(page: ActionPage, input: CreateWorkPackageInput, opts: ActionOptions = {}) {
  return onScreen(page, 'A-3', 'createWorkPackage', opts, async () => {
    const { dialog, contract, contractOptions, contractRows, responseStatus } = await openCommercialContractPicker(page, input.clientName)
    const matchingContracts = contractRows.filter((row) => row.id
      && row.valid_from === input.commercialContractValidFrom
      && (row.contract_number?.trim() || `${input.clientName} — من ${input.commercialContractValidFrom.split('-').reverse().join('/')}`) === input.commercialContractLabel)
    if (matchingContracts.length !== 1) {
      throw new HarnessError(
        matchingContracts.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND',
        `Could not identify one A-3 commercial contract ${input.commercialContractLabel} from ${input.commercialContractValidFrom}; contract GET status: ${responseStatus}; visible options: ${JSON.stringify(contractOptions)}`,
      )
    }
    const contractId = matchingContracts[0]!.id!
    const renderedCount = await contract.locator('option').evaluateAll((options, id) =>
      options.filter((option) => (option as HTMLOptionElement).value === id).length, contractId)
    if (renderedCount !== 1) throw new HarnessError(renderedCount ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', 'A-3 contract response id did not resolve to one rendered option.')
    await contract.selectOption(contractId)
    await dialog.getByTestId('a3-name').or(dialog.getByLabel('اسم حزمة العمل')).first().fill(input.name)
    if (input.poNumber) await dialog.getByTestId('a3-po-number').or(dialog.getByLabel('رقم أمر الشراء')).first().fill(input.poNumber)
    await dialog.getByTestId('a3-valid-from').or(dialog.getByLabel('تاريخ البداية')).first().fill(input.validFrom)
    if (input.validTo) await dialog.getByTestId('a3-valid-to').or(dialog.getByLabel('تاريخ النهاية')).first().fill(input.validTo)
    if (input.budget) await dialog.getByTestId('a3-budget').or(dialog.getByLabel('سقف الميزانية')).first().fill(input.budget)
    if (input.status) await dialog.getByTestId('a3-status').or(dialog.getByLabel('الحالة الابتدائية')).first().selectOption(input.status)

    const submit = dialog.getByTestId('a3-submit').or(dialog.getByRole('button', { name: 'حفظ الحزمة' })).first()
    return clickAndWaitForApi(submit, { page, method: 'POST', urlPattern: '/api/work-packages' })
  })
}

/** Opens A-3's client-scoped contract selector and reads the visible business labels without saving a package. */
export async function inspectCommercialContractPicker(page: ActionPage, input: { clientName: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-3', 'inspectCommercialContractPicker', opts, async () => {
    const { contractOptions, responseStatus } = await openCommercialContractPicker(page, input.clientName)
    return { clientName: input.clientName, responseStatus, contractOptions }
  })
}
