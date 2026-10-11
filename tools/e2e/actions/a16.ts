import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type TagReadinessKind = 'ready_medical' | 'ready_safety' | 'ready_equipment'
export type TagAppliesTo = 'person' | 'contract' | 'department' | 'record'

export type TagDraft = {
  name: string
  appliesTo: TagAppliesTo
  description?: string
  readinessKind?: TagReadinessKind
}

async function fillTagForm(page: ActionPage, input: TagDraft) {
  await page.getByTestId('a16-add-tag').click()
  const dialog = page.getByTestId('dialog-a16-create-tag')
    .or(page.getByRole('dialog').filter({ hasText: 'تاغ جديد' }).last()).first()
  await dialog.waitFor({ state: 'visible' })
  await dialog.getByTestId('a16-tag-name').or(dialog.getByLabel('اسم التاغ', { exact: true })).first().fill(input.name)
  await dialog.getByTestId('a16-tag-applies-to').or(dialog.getByLabel('ينطبق على', { exact: true })).first().selectOption(input.appliesTo)
  if (input.readinessKind) {
    const kind = dialog.getByTestId('a16-create-system-kind').or(dialog.getByLabel('نوع الجاهزية عند الإنشاء', { exact: true })).first()
    await kind.selectOption(input.readinessKind)
  }
  if (input.description) await dialog.getByTestId('a16-tag-description').fill(input.description)
  return dialog
}

export async function readTags(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-16', 'readTags', opts, async () => {
    await page.getByTestId('a16-add-tag').waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createTag(page: ActionPage, input: TagDraft, opts: ActionOptions = {}) {
  return onScreen(page, 'A-16', 'createTag', opts, async () => {
    const dialog = await fillTagForm(page, input)
    const result = await clickAndWaitForApi(
      dialog.getByTestId('a16-save-tag').or(dialog.getByRole('button', { name: 'إنشاء التاغ', exact: true })).first(),
      { page, method: 'POST', urlPattern: '/api/tags' },
    )
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}

/** Expected refusal probe: submits a second tag with the same readiness kind through A-16. */
export async function probeDuplicateReadinessKind(page: ActionPage, input: TagDraft, opts: ActionOptions = {}) {
  if (!input.readinessKind || input.appliesTo !== 'contract') {
    throw new HarnessError('CONFIGURATION', 'A-16 duplicate-readiness probe requires a contract tag and a readiness kind.')
  }
  return onScreen(page, 'A-16', 'probeDuplicateReadinessKind', opts, async () => {
    const dialog = await fillTagForm(page, input)
    const responsePromise = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/tags')
    await dialog.getByTestId('a16-save-tag').or(dialog.getByRole('button', { name: 'إنشاء التاغ', exact: true })).first().click()
    const response = await responsePromise
    const payload = await response.json().catch(() => null)
    const message = (await dialog.innerText()).trim()
    return { status: response.status(), payload, message }
  })
}

export async function addTagMembership(page: ActionPage, input: {
  tag: string; subjectKind: TagAppliesTo; subjectRef: string; validFrom: string; reason: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-16', 'addTagMembership', opts, async () => {
    const rows = page.getByTestId('a16-row').filter({ hasText: input.tag })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one A-16 tag row for ${input.tag}.`)
    const appliesLabel: Record<TagAppliesTo, string> = { person: 'موظف', contract: 'عقد', department: 'قسم', record: 'سجل' }
    if (!(await rows.first().innerText()).includes(appliesLabel[input.subjectKind])) {
      throw new HarnessError('CONFIGURATION', `A-16 tag ${input.tag} does not apply to ${appliesLabel[input.subjectKind]}.`)
    }
    await rows.first().click()
    await page.getByRole('button', { name: 'إضافة عضوية', exact: true }).click()
    const dialog = page.getByTestId('dialog-a16-membership').or(page.getByRole('dialog').filter({ hasText: `إضافة عضوية — ${input.tag}` }).last()).first()
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('a16-membership-ref').or(dialog.getByLabel('المرجع', { exact: true })).first().fill(input.subjectRef)
    await dialog.getByTestId('a16-membership-from').or(dialog.getByLabel('من تاريخ', { exact: true })).first().fill(input.validFrom)
    await dialog.getByTestId('a16-membership-reason').or(dialog.getByLabel('السبب', { exact: true })).first().fill(input.reason)
    const tagRow = await rows.first().getAttribute('data-row-key')
    if (!tagRow) throw new HarnessError('SELECTOR_NOT_FOUND', `A-16 tag row has no key for ${input.tag}.`)
    const result = await clickAndWaitForApi(dialog.getByTestId('a16-save-membership'), {
      page, method: 'POST', urlPattern: new RegExp(`/api/tags/${tagRow}/members$`),
    })
    await dialog.waitFor({ state: 'hidden' })
    return result
  })
}
