import { clickAndWaitForApi, gotoScreen } from '../index.js'
import type { ActionOptions, ActionPage } from './types.js'
import { choose, onScreen } from './_ui.js'

export type RuleDraft = { kind: string; template: string; ruleSetId: string; priority: number; targeting: Record<string, unknown>; parameters: Record<string, unknown>; notes?: string }

export async function readRuleEditor(page: ActionPage, input: { ruleSetId: string; ruleId?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-10', 'readRuleEditor', opts, async () => {
    await gotoScreen(page, 'A-10', { set: input.ruleSetId, ...(input.ruleId ? { rule: input.ruleId } : {}) }, { config: opts.config })
    await page.getByTestId('a10-rule-kind').waitFor({ state: 'visible' })
    return {
      kind: await page.getByTestId('a10-rule-kind').inputValue(),
      template: await page.getByTestId('a10-template').inputValue().catch(() => ''),
      priority: await page.getByTestId('a10-priority').inputValue(),
      notes: await page.getByTestId('a10-notes').inputValue(),
    }
  })
}

async function fillAndSave(page: ActionPage, input: RuleDraft, existingId?: string) {
  await gotoScreen(page, 'A-10', { set: input.ruleSetId, ...(existingId ? { rule: existingId } : {}) })
  const kind = page.getByTestId('a10-rule-kind')
  await kind.selectOption(input.kind)
  await choose(page.getByTestId('a10-template'), input.template)
  await page.getByTestId('a10-priority').fill(String(input.priority))
  if (input.notes) await page.getByTestId('a10-notes').fill(input.notes)
  const targeting = input.targeting as { attribute?: string; operator?: string; value?: string; from?: string; to?: string }
  if (!await page.getByTestId('a10-condition-attribute').count()) await page.getByTestId('a10-add-condition').click()
  if (targeting.attribute) {
    const attrs = page.getByTestId('a10-condition-attribute').first()
    await attrs.selectOption(targeting.attribute).catch(() => attrs.selectOption({ label: targeting.attribute! }))
    if (targeting.operator) {
      const operator = page.getByTestId('a10-condition-operator').first()
      await operator.selectOption(targeting.operator).catch(() => operator.selectOption({ label: targeting.operator! }))
    }
    if (targeting.attribute === 'date_range') {
      if (targeting.from) await page.getByTestId('a10-condition-from').first().fill(targeting.from)
      if (targeting.to) await page.getByTestId('a10-condition-to').first().fill(targeting.to)
    } else if (targeting.value !== undefined) {
      const value = page.getByTestId('a10-condition-value').first()
      const tag = await value.evaluate(node => node.tagName.toLowerCase())
      if (tag === 'select') await value.selectOption({ label: targeting.value }).catch(() => value.selectOption(targeting.value!))
      else await value.fill(targeting.value)
    }
  }
  for (const [key, value] of Object.entries(input.parameters)) {
    const field = page.getByLabel(key, { exact: true }).first()
    if (await field.count()) await field.fill(String(value))
  }
  return clickAndWaitForApi(page.getByTestId('a10-save'), { page, method: 'POST', urlPattern: `/api/rule-sets/${input.ruleSetId}/rules` })
}

export async function createRule(page: ActionPage, input: RuleDraft, opts: ActionOptions = {}) {
  return onScreen(page, 'A-10', 'createRule', opts, () => fillAndSave(page, input))
}
export async function editRule(page: ActionPage, input: RuleDraft & { ruleId: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-10', 'editRule', opts, () => fillAndSave(page, input, input.ruleId))
}
export async function archiveRule(page: ActionPage, input: { ruleSetId: string; ruleId: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-10', 'archiveRule', opts, async () => {
    await gotoScreen(page, 'A-10', { set: input.ruleSetId, rule: input.ruleId }, { config: opts.config })
    await page.getByTestId('a10-archive').click()
    const dialog = page.getByTestId('dialog-archive-rule')
    await dialog.waitFor({ state: 'visible' })
    return clickAndWaitForApi(dialog.getByTestId('a10-confirm-archive'), { page, method: 'POST', urlPattern: `/api/rule-sets/${input.ruleSetId}/rules/${input.ruleId}/archive` })
  })
}
