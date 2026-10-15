import { clickAndWaitForApi, gotoScreen } from '../index.js'
import { HarnessError } from '../errors.js'
import type { ActionOptions, ActionPage } from './types.js'
import { COMPLETENESS_PARAMETER_LABEL_AR, RULE_FIELD_LABEL_AR } from '@tajwal/contracts'
import { choose, onScreen } from './_ui.js'

export type RuleTargetingCondition = {
  attribute: string
  operator: string
  value?: string | number | boolean | string[] | { from: string; to?: string | null }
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
    const groupButtons = page.getByTestId('a10-group-all')
    const groupFallback = page.getByRole('button', { name: 'و — AND', exact: true })
    const rootButton = await groupButtons.count() ? groupButtons.first() : groupFallback.first()
    const rootGroup = rootButton.locator('xpath=ancestor::div[@data-row-key][1]')
    const rootRows = rootGroup.locator(':scope > div').nth(1)
      .locator(':scope > div[data-row-key]:has([data-testid="a10-condition-attribute"], [aria-label="الخاصية"])')
    const conditions: Array<{ attribute: string; operator: string; value: unknown }> = []
    for (let index = 0; index < await rootRows.count(); index += 1) {
      const row = rootRows.nth(index)
      const attribute = row.locator('[data-testid="a10-condition-attribute"], [aria-label="الخاصية"]').first()
      const operator = row.locator('[data-testid="a10-condition-operator"], [aria-label="العملية"]').first()
      const attr = await attribute.inputValue()
      let value: unknown = null
      if (attr === 'date_range') {
        value = {
          from: await row.locator('[data-testid="a10-condition-from"], [aria-label="من"]').first().inputValue(),
          to: await row.locator('[data-testid="a10-condition-to"], [aria-label="إلى"]').first().inputValue(),
        }
      } else {
        const control = row.locator('[data-testid="a10-condition-value"], [aria-label="القيمة"], [aria-label="الأشخاص"]').first()
        if (await control.count()) {
          const isSelect = await control.evaluate(node => node.tagName.toLowerCase() === 'select')
          const isMultiple = isSelect && await control.evaluate(node => (node as HTMLSelectElement).multiple)
          const isCheckbox = await control.getAttribute('type') === 'checkbox'
          value = isCheckbox
            ? await control.isChecked()
            : isMultiple
              ? await control.locator('option:checked').evaluateAll(nodes => nodes.map(node => (node as HTMLOptionElement).value))
              : await control.inputValue()
        } else {
          const options = row.locator('[data-testid="a10-condition-option"]')
          value = await options.evaluateAll(nodes => nodes
            .filter(node => (node as HTMLElement).className.includes('bg-blue-600'))
            .map(node => (node as HTMLElement).dataset.rowKey ?? node.textContent?.trim() ?? ''))
        }
      }
      conditions.push({ attribute: attr, operator: await operator.inputValue(), value })
    }
    return {
      kind: await page.getByTestId('a10-rule-kind').inputValue(),
      template: await page.getByTestId('a10-template').inputValue().catch(() => ''),
      priority: await page.getByTestId('a10-priority').inputValue(),
      notes: await page.getByTestId('a10-notes').inputValue(),
      targeting: { conditions },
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
    attribute?: string; operator?: string; value?: RuleTargetingCondition['value']; from?: string; to?: string
    conditions?: RuleTargetingCondition[]; appendConditions?: RuleTargetingCondition[]
  }
  if (targeting.conditions !== undefined && targeting.conditions.length === 0) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting.conditions needs at least one condition.')
  }
  const groupButtons = page.getByTestId('a10-group-all')
  const groupFallback = page.getByRole('button', { name: 'و — AND', exact: true })
  const rootGroupButton = await groupButtons.count() ? groupButtons.first() : groupFallback.first()
  const hasGroupControl = (await groupButtons.count()) + (await groupFallback.count()) > 0
  const rootGroup = rootGroupButton.locator('xpath=ancestor::div[@data-row-key][1]')
  const conditionRows = hasGroupControl
    ? rootGroup.locator(':scope > div').nth(1)
      .locator(':scope > div[data-row-key]:has([data-testid="a10-condition-attribute"], [aria-label="الخاصية"])')
    : page.getByTestId('a10-condition-attribute').locator('xpath=..')
  const groupCount = await groupButtons.count() || await groupFallback.count()
  if (targeting.conditions !== undefined && groupCount > 1) {
    throw new HarnessError('CONFIGURATION', 'A-10 targeting.conditions supports a flat rule group; this rule has nested groups.')
  }
  if (targeting.conditions !== undefined && hasGroupControl && !await rootGroupButton.evaluate(node => node.className.includes('bg-blue-600'))) {
    await rootGroupButton.click()
  }
  const addCondition = async () => {
    const byId = hasGroupControl ? rootGroup.getByTestId('a10-add-condition') : page.getByTestId('a10-add-condition')
    if (await byId.count()) return byId.last()
    const byLabel = hasGroupControl
      ? rootGroup.getByRole('button', { name: 'إضافة شرط', exact: true })
      : page.getByRole('button', { name: 'إضافة شرط', exact: true })
    if (await byLabel.count()) return byLabel.last()
    throw new HarnessError('SELECTOR_NOT_FOUND', 'A-10 cannot find the add-condition control on this build.')
  }
  const setCondition = async (index: number, condition: RuleTargetingCondition) => {
    const row = conditionRows.nth(index)
    const attribute = row.locator('[data-testid="a10-condition-attribute"], [aria-label="الخاصية"]').first()
    await attribute.selectOption(condition.attribute).catch(() => attribute.selectOption({ label: condition.attribute }))
    const operator = row.locator('[data-testid="a10-condition-operator"], [aria-label="العملية"]').first()
    await operator.selectOption(condition.operator).catch(() => operator.selectOption({ label: condition.operator }))
    const range = typeof condition.value === 'object' && condition.value !== null && !Array.isArray(condition.value)
      ? condition.value
      : undefined
    if (condition.attribute === 'date_range') {
      const from = condition.from ?? range?.from
      const to = condition.to ?? range?.to
      if (from) await row.locator('[data-testid="a10-condition-from"], [aria-label="من"]').first().fill(from)
      if (to) await row.locator('[data-testid="a10-condition-to"], [aria-label="إلى"]').first().fill(to)
      return
    }
    if (condition.value === undefined) return
    if (range) throw new HarnessError('CONFIGURATION', 'A-10 date-range object values require the date_range attribute.')
    const optionButtons = row.locator('button[data-testid="a10-condition-option"]')
    if (await optionButtons.count()) {
      const wanted = (Array.isArray(condition.value) ? condition.value : [condition.value]).map(String)
      const options = await optionButtons.evaluateAll(nodes => nodes.map(node => ({
        key: (node as HTMLElement).dataset.rowKey ?? '',
        label: node.textContent?.trim() ?? '',
        selected: (node as HTMLElement).className.includes('bg-blue-600'),
      })))
      const wantedKeys = wanted.map(value => {
        const option = options.find(item => item.key === value || item.label === value)
        if (!option) throw new HarnessError('CONFIGURATION', `A-10 condition option “${value}” is not visible.`)
        return option.key
      })
      for (let optionIndex = 0; optionIndex < options.length; optionIndex += 1) {
        const option = options[optionIndex]!
        if (option.selected !== wantedKeys.includes(option.key)) await optionButtons.nth(optionIndex).click()
      }
      return
    }
    let value = row.locator('[data-testid="a10-condition-value"], [aria-label="القيمة"], [aria-label="الأشخاص"]').first()
    if (!await value.count()) value = row.getByLabel('القيمة', { exact: true }).or(row.getByLabel('الأشخاص', { exact: true })).first()
    const tag = await value.evaluate(node => node.tagName.toLowerCase())
    if (tag === 'select') {
      const isMultiple = await value.evaluate(node => (node as HTMLSelectElement).multiple)
      if (Array.isArray(condition.value)) {
        if (!isMultiple) throw new HarnessError('CONFIGURATION', 'A-10 condition arrays need a multi-select control or visible option picker.')
        await value.selectOption(condition.value.map(String))
      } else {
        const selected = String(condition.value)
        await value.selectOption(selected).catch(() => value.selectOption({ label: selected }))
      }
    } else if (await value.getAttribute('type') === 'checkbox' && typeof condition.value === 'boolean') {
      const checked = await value.isChecked()
      if (condition.value !== checked) condition.value ? await value.check() : await value.uncheck()
    } else {
      if (Array.isArray(condition.value)) throw new HarnessError('CONFIGURATION', 'A-10 list conditions need the visible option picker or a multi-select control.')
      await value.fill(String(condition.value))
    }
  }
  if (targeting.conditions !== undefined) {
    while (await conditionRows.count() > targeting.conditions.length) {
      const remove = conditionRows.last().getByTestId('a10-remove-condition')
      if (!await remove.count()) throw new HarnessError('SELECTOR_NOT_FOUND', 'A-10 cannot remove an extra condition row on this build.')
      await remove.click()
    }
    while (await conditionRows.count() < targeting.conditions.length) {
      await (await addCondition()).click()
      await conditionRows.nth(await conditionRows.count() - 1).waitFor({ state: 'visible' })
    }
    for (let index = 0; index < targeting.conditions.length; index += 1) {
      await setCondition(index, targeting.conditions[index]!)
    }
  } else {
    if (!await conditionRows.count() && !targeting.attribute && !targeting.appendConditions?.length) {
      await (await addCondition()).click()
    }
    if (targeting.attribute) {
      if (!await conditionRows.count()) await (await addCondition()).click()
      await setCondition(0, {
        attribute: targeting.attribute,
        operator: targeting.operator ?? 'eq',
        ...(targeting.value !== undefined ? { value: targeting.value } : {}),
        ...(targeting.from ? { from: targeting.from } : {}),
        ...(targeting.to ? { to: targeting.to } : {}),
      })
    }
    for (const condition of targeting.appendConditions ?? []) {
      const index = await conditionRows.count()
      await (await addCondition()).click()
      await conditionRows.nth(index).waitFor({ state: 'visible' })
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
          if (tag === 'select') await cell.selectOption(cellValue === null ? '' : String(cellValue))
          else if (await cell.getAttribute('type') === 'checkbox') {
            await cell.setChecked(cellValue === true || cellValue === 'true')
          } else await cell.fill(cellValue === null ? '' : String(cellValue))
        }
      }
      continue
    }

    const field = parameterField(key)
    await field.waitFor({ state: 'visible' })
    const tag = await field.evaluate(node => node.tagName.toLowerCase())
    if (tag === 'select') {
      const isMultiple = await field.evaluate(node => (node as HTMLSelectElement).multiple)
      if (Array.isArray(value)) {
        if (!isMultiple) throw new HarnessError('CONFIGURATION', `A-10 array parameter ${key} has no multi-select control.`)
        await field.selectOption(value.map(String))
      } else {
        if (isMultiple) throw new HarnessError('CONFIGURATION', `A-10 multi-select parameter ${key} needs an array value.`)
        await field.selectOption(value === null ? '' : String(value))
      }
    }
    else if (await field.getAttribute('type') === 'checkbox') {
      await field.setChecked(value === true || value === 'true')
    } else {
      if (Array.isArray(value)) throw new HarnessError('CONFIGURATION', `A-10 array parameter ${key} needs a multi-select or row editor.`)
      await field.fill(value === null ? '' : String(value))
    }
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
