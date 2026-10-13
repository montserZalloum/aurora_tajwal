import { clickAndWaitForApi, gotoScreen } from '../index.js'
import { HarnessError } from '../errors.js'
import type { ActionOptions, ActionPage } from './types.js'
import { COMPLETENESS_PARAMETER_LABEL_AR, RULE_FIELD_LABEL_AR } from '@tajwal/contracts'
import { choose, onScreen } from './_ui.js'

export type RuleTargetingCondition = {
  attribute: string
  operator: string
  value?: string | number | boolean | string[]
  from?: string
  to?: string
}
export type RuleDraft = { kind: string; template: string; ruleSetId: string; priority: number; targeting: Record<string, unknown>; parameters: Record<string, unknown>; notes?: string }
export type RulePickerEvidence = {
  tag: { label: string; optionValue: string | null; selectedValue: string; selectedLabel: string }
  gradeOptions: Array<{ value: string; label: string }>
  expectedGradeLabel: string
  escalationRole: { controlTagName: string; selectedValue: string; options: Array<{ value: string; label: string }> }
}
type RuleSaveResponse = Awaited<ReturnType<typeof clickAndWaitForApi>>
type RuleSaveWithPickerEvidence = { response: RuleSaveResponse; pickerEvidence: RulePickerEvidence }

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

function fillAndSave(page: ActionPage, input: RuleDraft, existingId?: string): Promise<RuleSaveResponse>
function fillAndSave(page: ActionPage, input: RuleDraft, existingId: undefined, expectedGradeLabel: string): Promise<RuleSaveWithPickerEvidence>
async function fillAndSave(page: ActionPage, input: RuleDraft, existingId?: string, expectedGradeLabel?: string): Promise<RuleSaveResponse | RuleSaveWithPickerEvidence> {
  await gotoScreen(page, 'A-10', { set: input.ruleSetId, ...(existingId ? { rule: existingId } : {}) })
  const kind = page.getByTestId('a10-rule-kind')
  await kind.selectOption(input.kind)
  await choose(page.getByTestId('a10-template'), input.template)
  await page.getByTestId('a10-priority').fill(String(input.priority))
  if (input.notes) await page.getByTestId('a10-notes').fill(input.notes)
  const targeting = input.targeting as {
    attribute?: string; operator?: string; value?: string | number | boolean | string[]; from?: string; to?: string
    conditions?: RuleTargetingCondition[]; appendConditions?: RuleTargetingCondition[]
  }
  const conditionAttributes = page.getByTestId('a10-condition-attribute')
  const setCondition = async (index: number, condition: RuleTargetingCondition) => {
    const attribute = conditionAttributes.nth(index)
    const row = attribute.locator('xpath=..')
    await attribute.selectOption(condition.attribute).catch(() => attribute.selectOption({ label: condition.attribute }))
    const operator = row.getByTestId('a10-condition-operator')
    await operator.selectOption(condition.operator).catch(() => operator.selectOption({ label: condition.operator }))
    if (condition.attribute === 'date_range') {
      if (condition.from) await row.getByTestId('a10-condition-from').fill(condition.from)
      if (condition.to) await row.getByTestId('a10-condition-to').fill(condition.to)
      return
    }
    if (condition.value === undefined) return
    const value = row.getByTestId('a10-condition-value')
    const tag = await value.evaluate(node => node.tagName.toLowerCase())
    if (tag === 'select') {
      const selected = Array.isArray(condition.value) ? condition.value.map(String) : String(condition.value)
      await value.selectOption(selected).catch(() => value.selectOption({ label: String(condition.value) }))
    } else if (Array.isArray(condition.value)) {
      await value.fill(condition.value.join(', '))
    } else {
      await value.fill(String(condition.value))
    }
  }
  if (targeting.conditions) {
    let count = await conditionAttributes.count()
    if (count > targeting.conditions.length) {
      throw new HarnessError('CONFIGURATION', 'A-10 targeting.conditions cannot replace existing rows; use appendConditions or edit the existing single targeting condition.')
    }
    while (count < targeting.conditions.length) {
      await page.getByTestId('a10-add-condition').click()
      count = await conditionAttributes.count()
    }
    for (let index = 0; index < targeting.conditions.length; index += 1) {
      await setCondition(index, targeting.conditions[index]!)
    }
  } else {
    let count = await conditionAttributes.count()
    if (count === 0 && !targeting.attribute && !targeting.appendConditions?.length) {
      await page.getByTestId('a10-add-condition').click()
      count = await conditionAttributes.count()
    }
    if (targeting.attribute) {
      await setCondition(0, {
        attribute: targeting.attribute,
        operator: targeting.operator ?? 'eq',
        ...(targeting.value !== undefined ? { value: targeting.value } : {}),
        ...(targeting.from ? { from: targeting.from } : {}),
        ...(targeting.to ? { to: targeting.to } : {}),
      })
    }
    for (const condition of targeting.appendConditions ?? []) {
      const index = await conditionAttributes.count()
      await page.getByTestId('a10-add-condition').click()
      await setCondition(index, condition)
    }
  }
  const fallbackParameterLabel = (key: string) =>
    RULE_FIELD_LABEL_AR[key as keyof typeof RULE_FIELD_LABEL_AR]
    ?? COMPLETENESS_PARAMETER_LABEL_AR[key as keyof typeof COMPLETENESS_PARAMETER_LABEL_AR]
  const parameterField = (key: string) => {
    const named = page.locator(`[name="parameters.${key}"]`)
    const label = fallbackParameterLabel(key)
    return label ? named.or(page.getByLabel(label, { exact: true })).first() : named.first()
  }
  for (const [key, value] of Object.entries(input.parameters)) {
    const tableByTestId = page.getByTestId(`a10-parameter-table-${key.replaceAll('_', '-')}`)
    const arabicLabel = fallbackParameterLabel(key)
    const parameterTable = await tableByTestId.count()
      ? tableByTestId.first()
      : arabicLabel ? page.getByRole('table', { name: arabicLabel, exact: true }) : tableByTestId
    const rowValues = Array.isArray(value) && value.every(item => item !== null && typeof item === 'object' && !Array.isArray(item))
      ? value as Array<Record<string, unknown>>
      : null
    if (await parameterTable.count() && rowValues) {
      const rows = parameterTable.getByTestId('a10-row')
      let rowCount = await rows.count()
      while (rowCount < rowValues.length) {
        await parameterTable.getByTestId('a10-add-parameter-row').click()
        rowCount = await rows.count()
      }
      while (rowCount > rowValues.length) {
        await rows.last().getByTestId('a10-remove-parameter-row').click()
        rowCount = await rows.count()
      }
      for (let rowIndex = 0; rowIndex < rowValues.length; rowIndex++) {
        for (const [column, cellValue] of Object.entries(rowValues[rowIndex] ?? {})) {
          const cell = parameterTable.locator(`[name="parameters.${key}.${rowIndex}.${column}"]`).first()
          await cell.waitFor({ state: 'visible' })
          const tag = await cell.evaluate(node => node.tagName.toLowerCase())
          if (tag === 'select') await cell.selectOption(String(cellValue))
          else if (await cell.getAttribute('type') === 'checkbox') {
            if (cellValue === true) await cell.check()
            else await cell.uncheck()
          } else await cell.fill(String(cellValue))
        }
      }
      continue
    }

    const field = parameterField(key)
    await field.waitFor({ state: 'visible' })
    const tag = await field.evaluate(node => node.tagName.toLowerCase())
    if (tag === 'select') await field.selectOption(String(value))
    else if (await field.getAttribute('type') === 'checkbox') {
      if (value === true) await field.check()
      else await field.uncheck()
    } else if (value === null) await field.fill('')
    else await field.fill(Array.isArray(value) ? JSON.stringify(value) : String(value))
  }
  let pickerEvidence: RulePickerEvidence | undefined
  if (expectedGradeLabel) {
    if (targeting.attribute !== 'tag' || typeof targeting.value !== 'string') {
      throw new HarnessError('CONFIGURATION', 'A-10 picker evidence needs a tag condition with a visible name.')
    }
    const conditionAttribute = page.getByTestId('a10-condition-attribute').first()
    await conditionAttribute.selectOption('grade')
    const gradeControl = page.getByTestId('a10-condition-value').first()
    await gradeControl.waitFor({ state: 'visible' })
    const gradeControlTag = await gradeControl.evaluate((node) => node.tagName.toLowerCase())
    const gradeOptions = gradeControlTag === 'select'
      ? await gradeControl.locator('option').evaluateAll((nodes) => nodes.map((node) => ({
        value: (node as HTMLOptionElement).value,
        label: (node as HTMLOptionElement).textContent?.trim() ?? '',
      })))
      : []

    await conditionAttribute.selectOption('tag')
    const tagControl = page.getByTestId('a10-condition-value').first()
    await tagControl.waitFor({ state: 'visible' })
    const tagControlTag = await tagControl.evaluate((node) => node.tagName.toLowerCase())
    const tagOptions = tagControlTag === 'select'
      ? await tagControl.locator('option').evaluateAll((nodes) => nodes.map((node) => ({
        value: (node as HTMLOptionElement).value,
        label: (node as HTMLOptionElement).textContent?.trim() ?? '',
      })))
      : []
    await tagControl.selectOption({ label: targeting.value })
    const selectedTagValue = await tagControl.inputValue()
    const selectedTagLabel = (await tagControl.locator('option:checked').textContent() ?? '').trim()
    const escalationRole = page.getByLabel('دور التصعيد', { exact: true }).first()
    await escalationRole.waitFor({ state: 'visible' })
    const roleControl = await escalationRole.evaluate((node) => {
      const select = node as HTMLSelectElement
      return {
        controlTagName: node.tagName.toLowerCase(),
        selectedValue: select.value,
        options: node.tagName.toLowerCase() === 'select'
          ? Array.from(select.options).map((option) => ({ value: option.value, label: option.textContent?.trim() ?? '' }))
          : [],
      }
    })
    pickerEvidence = {
      tag: {
        label: targeting.value,
        optionValue: tagOptions.find((option) => option.label === targeting.value)?.value ?? null,
        selectedValue: selectedTagValue,
        selectedLabel: selectedTagLabel,
      },
      gradeOptions,
      expectedGradeLabel,
      escalationRole: roleControl,
    }
  }
  const response = await clickAndWaitForApi(page.getByTestId('a10-save'), { page, method: 'POST', urlPattern: `/api/rule-sets/${input.ruleSetId}/rules` })
  return pickerEvidence ? { response, pickerEvidence } : response
}

export async function createRule(page: ActionPage, input: RuleDraft, opts: ActionOptions = {}) {
  return onScreen(page, 'A-10', 'createRule', opts, () => fillAndSave(page, input))
}
/** Creates one draft rule while reading the live tag/grade/role controls before save. */
export async function createRuleWithPickerEvidence(
  page: ActionPage,
  input: RuleDraft & { expectedGradeLabel: string },
  opts: ActionOptions = {},
): Promise<RuleSaveWithPickerEvidence> {
  return onScreen(page, 'A-10', 'createRuleWithPickerEvidence', opts, async () => {
    const { expectedGradeLabel, ...draft } = input
    return fillAndSave(page, draft, undefined, expectedGradeLabel)
  })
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
