import { clickAndWaitForApi, gotoScreen } from '../index.js'
import { HarnessError } from '../errors.js'
import type { ActionOptions, ActionPage } from './types.js'
import { choose, onScreen } from './_ui.js'

export type RuleConditionDraft = {
  attribute: string
  operator?: string
  value?: string | number | boolean | string[] | { from: string; to?: string | null }
  from?: string
  to?: string
}
export type RuleDraft = {
  kind: string
  template: string
  ruleSetId: string
  priority: number
  /** Legacy one-condition input. Kept for existing A-10 callers. */
  targeting?: Record<string, unknown>
  /** Flat AND conditions for rule-set conventions that target more than one attribute. */
  conditions?: RuleConditionDraft[]
  parameters: Record<string, unknown>
  notes?: string
}
export type RulePickerEvidence = {
  tag: { label: string; optionValue: string | null; selectedValue: string; selectedLabel: string }
  gradeOptions: Array<{ value: string; label: string }>
  expectedGradeLabel: string
  escalationRole: { controlTagName: string; selectedValue: string; options: Array<{ value: string; label: string }> }
}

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
          value = isMultiple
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
      conditions,
    }
  })
}

async function fillAndSave(page: ActionPage, input: RuleDraft, existingId?: string, expectedGradeLabel?: string) {
  await gotoScreen(page, 'A-10', { set: input.ruleSetId, ...(existingId ? { rule: existingId } : {}) })
  const kind = page.getByTestId('a10-rule-kind')
  await kind.selectOption(input.kind)
  await choose(page.getByTestId('a10-template'), input.template)
  await page.getByTestId('a10-priority').fill(String(input.priority))
  if (input.notes) await page.getByTestId('a10-notes').fill(input.notes)
  const targeting = (input.targeting ?? {}) as { attribute?: string; operator?: string; value?: string; from?: string; to?: string }
  if (input.conditions !== undefined && input.conditions.length === 0) {
    throw new HarnessError('CONFIGURATION', 'A-10 needs at least one condition in the condition array.')
  }
  const conditionDrafts = input.conditions ?? (targeting.attribute ? [{
    attribute: targeting.attribute,
    operator: targeting.operator,
    value: targeting.value,
    from: targeting.from,
    to: targeting.to,
  }] : undefined)
  const groupButtons = page.getByTestId('a10-group-all')
  const groupFallback = page.getByRole('button', { name: 'و — AND', exact: true })
  const rootGroupButton = await groupButtons.count() ? groupButtons.first() : groupFallback.first()
  const rootGroup = rootGroupButton.locator('xpath=ancestor::div[@data-row-key][1]')
  const rootContent = rootGroup.locator(':scope > div').nth(1)
  const rootRows = rootContent.locator(':scope > div[data-row-key]:has([data-testid="a10-condition-attribute"], [aria-label="الخاصية"])')
  const groupCount = await groupButtons.count() || await groupFallback.count()
  if (input.conditions !== undefined && groupCount > 1) {
    throw new HarnessError('CONFIGURATION', 'A-10 condition arrays support a flat rule group; this rule has nested groups.')
  }
  if (input.conditions !== undefined && !await rootGroupButton.evaluate(node => node.className.includes('bg-blue-600'))) {
    await rootGroupButton.click()
  }
  const rootAddButton = async () => {
    const byId = rootGroup.getByTestId('a10-add-condition')
    if (await byId.count()) return byId.last()
    return rootGroup.getByRole('button', { name: 'إضافة شرط', exact: true }).last()
  }
  if (conditionDrafts) {
    while (await rootRows.count() > conditionDrafts.length) {
      const last = rootRows.last().getByTestId('a10-remove-condition')
      if (!await last.count()) throw new HarnessError('SELECTOR_NOT_FOUND', 'A-10 cannot remove an extra condition row on this build.')
      await last.click()
    }
    while (await rootRows.count() < conditionDrafts.length) {
      await (await rootAddButton()).click()
      await rootRows.nth(await rootRows.count() - 1).waitFor({ state: 'visible' })
    }
    for (let index = 0; index < conditionDrafts.length; index += 1) {
      const draft = conditionDrafts[index]!
      const row = rootRows.nth(index)
      const attribute = row.locator('[data-testid="a10-condition-attribute"], [aria-label="الخاصية"]').first()
      await attribute.selectOption(draft.attribute).catch(() => attribute.selectOption({ label: draft.attribute }))
      if (draft.operator) {
        const operator = row.locator('[data-testid="a10-condition-operator"], [aria-label="العملية"]').first()
        await operator.selectOption(draft.operator).catch(() => operator.selectOption({ label: draft.operator! }))
      }
      const range = typeof draft.value === 'object' && draft.value !== null && !Array.isArray(draft.value)
        ? draft.value as { from: string; to?: string | null }
        : undefined
      if (draft.attribute === 'date_range') {
        const from = draft.from ?? range?.from
        const to = draft.to ?? range?.to
        if (from) await row.locator('[data-testid="a10-condition-from"], [aria-label="من"]').first().fill(from)
        if (to) await row.locator('[data-testid="a10-condition-to"], [aria-label="إلى"]').first().fill(to)
      } else if (draft.value !== undefined) {
        const optionButtons = row.locator('button[data-testid="a10-condition-option"]')
        if (await optionButtons.count()) {
          const wanted = (Array.isArray(draft.value) ? draft.value : [draft.value]).map(String)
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
        } else {
          let value = row.locator('[data-testid="a10-condition-value"], [aria-label="القيمة"], [aria-label="الأشخاص"]').first()
          if (!await value.count()) value = row.getByLabel('القيمة', { exact: true }).or(row.getByLabel('الأشخاص', { exact: true })).first()
          const tag = await value.evaluate(node => node.tagName.toLowerCase())
          if (tag === 'select') {
            const isMultiple = await value.evaluate(node => (node as HTMLSelectElement).multiple)
            if (Array.isArray(draft.value)) {
              if (!isMultiple) throw new HarnessError('CONFIGURATION', 'A-10 condition array values need a multi-select control.')
              await value.selectOption(draft.value.map(String))
            } else {
              const label = String(draft.value)
              await value.selectOption({ label }).catch(() => value.selectOption(label))
            }
          } else {
            if (Array.isArray(draft.value)) throw new HarnessError('CONFIGURATION', 'A-10 list conditions need the visible option picker.')
            await value.fill(String(draft.value))
          }
        }
      }
    }
  } else if (!await rootRows.count()) {
    await (await rootAddButton()).click()
  }
  for (const [key, value] of Object.entries(input.parameters)) {
    const field = page.getByLabel(key, { exact: true }).first()
    if (await field.count()) {
      const tagName = await field.evaluate((node) => node.tagName.toLowerCase())
      const inputType = tagName === 'input' ? await field.getAttribute('type') : null
      if (inputType === 'checkbox' && typeof value === 'boolean') {
        const checked = await field.isChecked()
        if (value !== checked) value ? await field.check() : await field.uncheck()
      } else if (tagName === 'select') {
        await field.selectOption(String(value)).catch(() => field.selectOption({ label: String(value) }))
      } else await field.fill(String(value))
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
  return onScreen(page, 'A-10', 'createRule', opts, async () => {
    const result = await fillAndSave(page, input)
    return 'response' in result ? result.response : result
  })
}
/** Creates one draft rule while reading the live tag/grade/role controls before save. */
export async function createRuleWithPickerEvidence(
  page: ActionPage,
  input: RuleDraft & { expectedGradeLabel: string },
  opts: ActionOptions = {},
): Promise<{ response: Awaited<ReturnType<typeof clickAndWaitForApi>>; pickerEvidence: RulePickerEvidence }> {
  return onScreen(page, 'A-10', 'createRuleWithPickerEvidence', opts, async () => {
    const { expectedGradeLabel, ...draft } = input
    return fillAndSave(page, draft, undefined, expectedGradeLabel) as Promise<{
      response: Awaited<ReturnType<typeof clickAndWaitForApi>>
      pickerEvidence: RulePickerEvidence
    }>
  })
}
export async function editRule(page: ActionPage, input: RuleDraft & { ruleId: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'A-10', 'editRule', opts, async () => {
    const result = await fillAndSave(page, input, input.ruleId)
    return 'response' in result ? result.response : result
  })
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
