import path from 'node:path'
import { clickAndWaitForApi } from '../act.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { businessRow, onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

const fixture = path.join(loadConfig().worktree, 'tools/e2e/fixtures')
type Draft = { id: string; person_id?: string; status?: string }
async function upload(page: ActionPage, kind: string, file: string, created = false): Promise<Draft | undefined> {
  const request = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === (created ? '/api/onboarding' : new URL(response.url()).pathname.endsWith('/documents') ? new URL(response.url()).pathname : ''), { timeout: 30_000 })
  await page.getByTestId(`e7-document-${kind}`).setInputFiles(file)
  const response = await request
  const body = await response.json().catch(() => ({})) as Draft
  if (!response.ok()) throw new ProductError('API_NON_2XX', `Document upload failed with HTTP ${response.status()}.`, { status: response.status(), payload: body })
  return created ? body : undefined
}
export async function createDraft(page: ActionPage, input: { alias: string; nameAr?: string; site: string; hireDate: string; idDocument?: string; photo?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-7', 'createDraft', opts, async () => {
    if (!await page.getByTestId('e7-draft-name').isVisible().catch(() => false)) await page.getByTestId('e7-create').click()
    await page.getByTestId('e7-draft-name').fill(input.nameAr ?? `موظف اختبار ${input.alias}`)
    await page.getByTestId('e7-hire-date').fill(input.hireDate)
    await page.getByTestId('e7-site').selectOption({ label: input.site })
    const draft = await upload(page, 'id_passport', input.idDocument ?? path.join(fixture, 'id.png'), true)
    if (!draft?.id) throw new HarnessError('AUTOMATION', 'Onboarding create response has no draft id.')
    await upload(page, 'photo', input.photo ?? path.join(fixture, 'photo.png'))
    return { ...draft, alias: input.alias }
  })
}
async function enterDraft(page: ActionPage, input: { draftId?: string; alias?: string }) {
  if (input.draftId) {
    await page.goto(new URL(`/employee/field-onboarding?draft=${encodeURIComponent(input.draftId)}`, page.url()).toString())
  } else if (input.alias) {
    const row = await businessRow(page, 'e7-row', input.alias)
    await row.click()
  } else throw new HarnessError('CONFIGURATION', 'draftId or alias is required.')
}
export async function submit(page: ActionPage, input: { draftId?: string; alias?: string; nameAr?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-7', 'submitOnboarding', opts, async () => {
    await enterDraft(page, input)
    const activeDraftId = input.draftId ?? new URL(page.url()).searchParams.get('draft') ?? ''
    await page.getByTestId('e7-resume').waitFor({ state: 'visible' })
    await page.getByTestId('e7-resume').click()
    await page.getByTestId('e7-submit').click()
    await page.getByText('مساعدة OCR — قراءة تُعرض ولا تُقرِّر', { exact: true }).waitFor({ state: 'visible' })
    const nameRow = page.locator('[data-testid="e7-row"][data-row-key="name_ar"]')
    const displayName = input.nameAr
      ?? (input.alias ? `موظف اختبار ${input.alias}` : await page.getByTestId('e7-draft-name').inputValue().catch(() => ''))
    if (!displayName.trim()) throw new HarnessError('CONFIGURATION', 'E-7 submit needs the fictional alias so OCR identity can be reviewed safely.')
    const correctOcrField = async (field: string, value: string) => {
      const row = page.locator(`[data-testid="e7-row"][data-row-key="${field}"]`)
      if (!await row.count()) return false
      const edit = row.getByTestId('e7-edit-ocr')
      await edit.click()
      await row.getByTestId(`e7-ocr-${field}`).fill(value)
      await edit.click()
      return true
    }
    if (await nameRow.count()) {
      if (!await correctOcrField('name_ar', displayName)) {
        throw new HarnessError('SELECTOR_NOT_FOUND', 'E-7 OCR name field is not available; refusing to submit an unreviewed identity.')
      }
      // The selected cohort has no sourced national ID, birth date, or nationality.
      await correctOcrField('national_id', '')
      await correctOcrField('birth_date', '')
      await correctOcrField('nationality', '')
      const correctionResponse = page.waitForResponse((response) => {
        const url = new URL(response.url())
        return response.request().method() === 'PUT' && url.pathname.endsWith(`/onboarding/${activeDraftId}`)
      }, { timeout: 30_000 })
      await page.getByTestId('e7-submit').click()
      const corrected = await correctionResponse
      const correctedDraft = await corrected.json().catch(() => ({})) as { person_name_ar?: string | null }
      if (!corrected.ok()) throw new ProductError('API_NON_2XX', `E-7 OCR correction failed with HTTP ${corrected.status()}.`, { status: corrected.status() })
      if (correctedDraft.person_name_ar !== displayName) {
        throw new ProductError('UI_FEEDBACK_MISMATCH', 'E-7 OCR correction did not persist the reviewed fictional alias; submission stopped.')
      }
    } else {
      const emptyOcr = page.getByText('لا توجد قراءة بعد — صوّر الهوية أولاً ليقرأها الخادم.', { exact: true })
      await emptyOcr.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 15_000 })
      // The draft name already came from the reviewed QA form; no identity facts are invented.
      await page.getByTestId('e7-submit').click()
      await page.getByText('هذا سجل مسودة («draft person»)', { exact: false }).waitFor({ state: 'visible' })
      await page.getByText(displayName, { exact: true }).first().waitFor({ state: 'visible' })
      const site = page.getByTestId('e7-site')
      await site.waitFor({ state: 'visible' })
      if (!await site.inputValue()) throw new HarnessError('CONFIGURATION', 'E-7 no-OCR draft has no selected site; refusing to submit an unscoped identity.')
    }
    await page.getByText('هذا سجل مسودة («draft person»)', { exact: false }).waitFor({ state: 'visible' })
    const siteResponse = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return response.request().method() === 'PUT' && url.pathname.endsWith(`/onboarding/${activeDraftId}`)
    }, { timeout: 30_000 })
    await page.getByTestId('e7-submit').click()
    const siteUpdate = await siteResponse
    if (!siteUpdate.ok()) throw new ProductError('API_NON_2XX', `E-7 site update failed with HTTP ${siteUpdate.status()}.`, { status: siteUpdate.status() })
    await page.getByText('يُرسَل سجل المسودة كما هو', { exact: false }).waitFor({ state: 'visible' })
    return clickAndWaitForApi(page.getByTestId('e7-submit'), { page, method: 'POST', urlPattern: '/submit' })
  })
}
export async function approve(page: ActionPage, input: { draftId?: string; alias?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-7', 'approveOnboarding', opts, async () => {
    await enterDraft(page, input)
    await page.getByTestId('e7-approve').first().waitFor({ state: 'visible' })
    return clickAndWaitForApi(page.getByTestId('e7-approve').first(), { page, method: 'POST', urlPattern: '/approve' })
  })
}
export async function reject(page: ActionPage, input: { draftId?: string; alias?: string; reason: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-7', 'rejectOnboarding', opts, async () => {
    await enterDraft(page, input)
    await page.getByTestId('e7-reject').first().click()
    const dialog = page.getByTestId('dialog-reject-onboarding')
    await dialog.getByTestId('e7-reject-reason').fill(input.reason)
    return clickAndWaitForApi(dialog.getByTestId('e7-confirm-reject'), { page, method: 'POST', urlPattern: '/reject' })
  })
}
export async function resubmit(page: ActionPage, input: { draftId: string; alias?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'E-7', 'resubmitOnboarding', opts, async () => {
    await enterDraft(page, input)
    await page.getByTestId('e7-resubmit').waitFor({ state: 'visible' })
    await page.getByTestId('e7-resubmit').click()
    for (let step = 1; step < 4; step++) await page.getByTestId('e7-resubmit').or(page.getByTestId('e7-submit')).first().click()
    return clickAndWaitForApi(page.getByTestId('e7-resubmit'), { page, method: 'POST', urlPattern: '/submit' })
  })
}
