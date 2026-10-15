import type { Control, FieldValues, UseFormRegister, UseFormSetValue } from 'react-hook-form'
import { Controller, useWatch } from 'react-hook-form'
import { Plus, Trash2, AlertTriangle } from 'lucide-react'
import { HOUR_CLASS_LABEL_AR } from '@tajwal/contracts'
import { Field, Input, Checkbox, Select } from '../../../ui/Field'
import { Button } from '../../../ui/Button'
import { TESTIDS } from '../../../testids'
import { Callout } from '../../../ui/Card'
import type { RuleKind } from '@tajwal/contracts'
import type { TemplateRow } from '../../../api/rules'
import { useStaffRoleOptions } from '../../../api/rules'
import { fieldKind, fieldLabel, flattenParameterErrors, isRequiredParam, registerRulesFor, schemaProperties, type JsonSchemaObject, type JsonSchemaProperty } from './paramSchema'

type ArrayParamProps = {
  name: string
  property: JsonSchemaProperty
  disabled: boolean
  control?: Control<FieldValues>
  register: UseFormRegister<FieldValues>
  setValue?: UseFormSetValue<FieldValues>
  ruleKind: RuleKind
  /**
   * R2-007 (rules-engine QA run 02): `errors.parameters[name]` as React Hook Form
   * actually shapes it for an array-of-objects field — `[rowIndex]?.[columnName]?.
   * {message}` — never read by this component before this fix, so a row whose OWN
   * cell failed `registerRulesFor`'s validation (or a server 422 fed back through
   * `setError('parameters.brackets.2.rate', …)`, the SAME dotted path this file
   * registers cells under) blocked the save correctly but told the author nothing.
   */
  fieldErrors: Record<string, unknown> | undefined
}

type ArrayObjectParamProps = Omit<ArrayParamProps, 'control' | 'setValue'> & {
  control: Control<FieldValues>
  setValue: UseFormSetValue<FieldValues>
}

type ScalarArrayRowsProps = Pick<ArrayParamProps, 'name' | 'property' | 'disabled'> & {
  control: Control<FieldValues>
  setValue: UseFormSetValue<FieldValues>
}

const WEEKDAY_LABELS_AR = ['الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت', 'الأحد']
const ENUM_VALUE_LABELS_AR: Record<string, string> = {
  multiplier: 'المضاعف',
  flat_per_hour: 'مبلغ ثابت لكل ساعة',
  paid_leave: 'إجازة مدفوعة الأجر',
  public_holiday: 'عطلة رسمية',
}

function enumValueLabel(name: string, value: string | number | boolean): string {
  if (name === 'weekday_as_holiday' && typeof value === 'number' && value >= 1 && value <= 7) {
    return WEEKDAY_LABELS_AR[value - 1]!
  }
  if (typeof value === 'string') {
    return ENUM_VALUE_LABELS_AR[value] ?? HOUR_CLASS_LABEL_AR[value as keyof typeof HOUR_CLASS_LABEL_AR] ?? value
  }
  return String(value)
}

function scalarArrayOptions(name: string, property: JsonSchemaProperty): Array<{ value: string; label: string }> {
  const item = property.items
  if (!item) return []
  let values: Array<string | number | boolean> = item.enum ?? []
  if (values.length === 0 && name === 'weekday_as_holiday') values = [1, 2, 3, 4, 5, 6, 7]
  if (values.length === 0 && item.type === 'integer' && Number.isInteger(item.minimum) && Number.isInteger(item.maximum)) {
    values = Array.from({ length: Math.max(0, item.maximum! - item.minimum! + 1) }, (_, index) => item.minimum! + index)
  }
  return values.map((value) => ({ value: String(value), label: enumValueLabel(name, value) }))
}

function ScalarArrayParam({ name, property, disabled, control, register, setValue, ruleKind }: ArrayParamProps) {
  const path = `parameters.${name}`
  const item = property.items
  const choices = scalarArrayOptions(name, property)
  const defaultValues = Array.isArray(property.default) ? property.default.map(String) : []
  const common = {
    'data-testid': TESTIDS.a10.parameterField,
    'aria-label': fieldLabel(name, property),
    disabled,
  }
  const rules = registerRulesFor(name, property, false, ruleKind)

  if (choices.length > 0) {
    if (control) {
      return (
        <Field label={fieldLabel(name, property)}>
          <Controller
            control={control}
            name={path as any}
            rules={rules}
            render={({ field }) => (
              <Select
                {...common}
                multiple
                name={field.name}
                onBlur={field.onBlur}
                value={Array.isArray(field.value) ? field.value.map(String) : []}
                onChange={(event) => field.onChange(Array.from(event.currentTarget.selectedOptions, (option) =>
                  item?.type === 'integer' || item?.type === 'number' ? Number(option.value) : option.value,
                ))}
              >
                {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
              </Select>
            )}
          />
        </Field>
      )
    }
    return (
      <Field label={fieldLabel(name, property)}>
        <Select {...common} multiple defaultValue={defaultValues} {...register(path, rules)}>
          {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
        </Select>
      </Field>
    )
  }

  // Future scalar arrays without a finite enum remain typed arrays too: each row edits
  // one JSON item, never a JSON-looking string. Current schemas use the multi-select path.
  if (control && setValue) {
    return <ScalarArrayRows
      name={name} property={property} disabled={disabled} control={control} setValue={setValue}
    />
  }
  return (
    <Field label={fieldLabel(name, property)}>
      <Input {...common} {...register(path, rules)} />
    </Field>
  )
}

function ScalarArrayRows({ name, property, disabled, control, setValue }: ScalarArrayRowsProps) {
  const path = `parameters.${name}`
  const watched = useWatch({ control, name: path as any })
  const rows = Array.isArray(watched) ? watched as unknown[] : Array.isArray(property.default) ? property.default : []
  const update = (index: number, value: string) => {
    const next = [...rows]
    next[index] = property.items?.type === 'integer' || property.items?.type === 'number' ? Number(value) : value
    setValue?.(path as any, next, { shouldDirty: true, shouldValidate: true })
  }
  return (
    <div className="min-w-0">
      <div className="lbl mb-1">{fieldLabel(name, property)}</div>
      <div className="space-y-1">
        {rows.map((value, index) => (
          <div className="flex gap-1" key={`${name}-${index}`}>
            <Input aria-label={`${fieldLabel(name, property)} — القيمة ${index + 1}`} value={String(value ?? '')} disabled={disabled} onChange={(event) => update(index, event.target.value)} />
            <Button type="button" variant="ghost" aria-label={`حذف القيمة ${index + 1}`} disabled={disabled} onClick={() => setValue?.(path as any, rows.filter((_, rowIndex) => rowIndex !== index), { shouldDirty: true, shouldValidate: true })}>حذف</Button>
          </div>
        ))}
        <Button type="button" variant="secondary" aria-label="إضافة قيمة" disabled={disabled} onClick={() => setValue?.(path as any, [...rows, ''], { shouldDirty: true, shouldValidate: true })}>إضافة قيمة</Button>
      </div>
    </div>
  )
}

/** R-36: object-item arrays become row editors; primitive arrays stay typed arrays. */
function ArrayObjectParam({ name, property, disabled, control, register, setValue, ruleKind, fieldErrors }: ArrayObjectParamProps) {
  const path = `parameters.${name}`
  const itemSchema = property.items as JsonSchemaObject
  const columns = Object.entries(itemSchema.properties ?? {})
  const watched = useWatch({ control, name: path as any })
  const rows = Array.isArray(watched)
    ? watched as Array<Record<string, unknown>>
    : Array.isArray(property.default) ? property.default as Array<Record<string, unknown>> : []

  function updateRow(rowIndex: number, columnName: string, value: unknown) {
    const next = rows.map((row, index) => index === rowIndex ? { ...row, [columnName]: value } : row)
    setValue(path as any, next, { shouldDirty: true, shouldValidate: true })
  }

  function appendRow() {
    const row = Object.fromEntries(columns.map(([columnName, column]) => [
      columnName,
      column.default ?? (
        column.type === 'boolean' ? false
          : column.type === 'integer' || column.type === 'number' ? undefined
            : ''
      ),
    ]))
    setValue(path as any, [...rows, row], { shouldDirty: true, shouldValidate: true })
  }

  function removeRow(rowIndex: number) {
    setValue(path as any, rows.filter((_, index) => index !== rowIndex), { shouldDirty: true, shouldValidate: true })
  }

  return (
    <div className="col-span-2 min-w-0 md:col-span-3">
      <div className="lbl mb-1">{fieldLabel(name, property)}</div>
      <div data-testid={TESTIDS.a10.parameterTable(name)} className="w-full overflow-auto border border-slate-200 rounded">
        <table data-testid={TESTIDS.a10.parameters} aria-label={fieldLabel(name, property)} className="w-full border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              {columns.map(([columnName, column]) => (
                <th key={columnName} className="px-2.5 py-2 text-right text-[10px] font-semibold text-slate-600 whitespace-nowrap">
                  {fieldLabel(columnName, column)}
                </th>
              ))}
              <th className="px-2.5 py-2 text-right text-[10px] font-semibold text-slate-600">إجراء</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr
                key={`${name}-${rowIndex}`}
                data-testid={TESTIDS.a10.parameterRow}
                data-row-key={columns.map(([columnName]) => `${columnName}=${String(row[columnName] ?? '')}`).join('|')}
                className="border-b border-slate-100"
              >
                {columns.map(([columnName, column]) => {
                  const kind = fieldKind(column)
                  const cellLabel = `${fieldLabel(columnName, column)} — الصف ${rowIndex + 1}`
                  const fieldPath = `${path}.${rowIndex}.${columnName}`
                  const registration = register(
                    fieldPath as any,
                    registerRulesFor(
                      columnName,
                      column,
                      (itemSchema.required ?? []).includes(columnName),
                      ruleKind,
                      `${name}.${columnName}`,
                    ),
                  )
                  const cellSource = row[columnName]
                  const cellValue = cellSource === null || cellSource === undefined ? '' : String(cellSource)
                  const enumOptions = column.enum?.map((value) => ({
                    value,
                    label: enumValueLabel(columnName, value),
                  }))
                  const hasMappedEnum = !!enumOptions?.length
                  // R2-007: the SAME per-field error React Hook Form already records
                  // for this cell — `registerRulesFor`'s own `validate` (R2-005's bound
                  // check included) blocks the save correctly today; only the VISUAL
                  // side was missing.
                  const cellRowErrors = fieldErrors?.[rowIndex] as Record<string, { message?: string }> | undefined
                  const cellErr = cellRowErrors?.[columnName]
                  const cellErrId = `param-error-${name}-${rowIndex}-${columnName}`

                  return (
                    <td key={columnName} data-testid={TESTIDS.a10.parameterCell} data-row-key={columns.map(([key]) => `${key}=${String(row[key] ?? '')}`).join('|')} data-col-key={columnName} className="px-2 py-1.5 align-top">
                      {kind === 'boolean' ? (
                        <Checkbox
                          data-testid={TESTIDS.a10.parameterValue}
                          data-row-key={columns.map(([key]) => `${key}=${String(row[key] ?? '')}`).join('|')}
                          data-col-key={columnName}
                          aria-label={cellLabel}
                          aria-invalid={cellErr ? 'true' : undefined}
                          aria-describedby={cellErr ? cellErrId : undefined}
                          checked={cellSource === true}
                          disabled={disabled}
                          {...registration}
                          onChange={(event) => updateRow(rowIndex, columnName, event.target.checked)}
                        />
                      ) : hasMappedEnum ? (
                        <Select
                          data-testid={TESTIDS.a10.parameterValue}
                          data-row-key={columns.map(([key]) => `${key}=${String(row[key] ?? '')}`).join('|')}
                          data-col-key={columnName}
                          aria-label={cellLabel}
                          aria-invalid={cellErr ? 'true' : undefined}
                          aria-describedby={cellErr ? cellErrId : undefined}
                          value={cellValue}
                          disabled={disabled}
                          {...registration}
                          onChange={(event) => updateRow(rowIndex, columnName, event.target.value)}
                        >
                          {enumOptions?.map((option) => (
                            <option key={String(option.value)} value={String(option.value)}>{option.label}</option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          data-testid={TESTIDS.a10.parameterValue}
                          data-row-key={columns.map(([key]) => `${key}=${String(row[key] ?? '')}`).join('|')}
                          data-col-key={columnName}
                          aria-label={cellLabel}
                          aria-invalid={cellErr ? 'true' : undefined}
                          aria-describedby={cellErr ? cellErrId : undefined}
                          type={kind === 'integer' || kind === 'number' ? 'number' : undefined}
                          numeric={kind === 'integer' || kind === 'number'}
                          value={cellValue}
                          disabled={disabled}
                          {...registration}
                          onChange={(event) => {
                            if (column.type === 'integer' || column.type === 'number') {
                              updateRow(rowIndex, columnName, event.target.value === '' ? undefined : event.target.valueAsNumber)
                            } else {
                              updateRow(rowIndex, columnName, event.target.value)
                            }
                          }}
                        />
                      )}
                      {cellErr && (
                        <span id={cellErrId} className="block text-[10px] text-red-600 mt-0.5 whitespace-nowrap">
                          {cellErr.message}
                        </span>
                      )}
                    </td>
                  )
                })}
                <td className="px-2 py-1.5 whitespace-nowrap">
                  <Button
                    data-testid={TESTIDS.a10.removeParameterRow}
                    type="button" variant="ghost" icon={<Trash2 className="w-3 h-3" />}
                    aria-label={`حذف الصف ${rowIndex + 1}`} disabled={disabled}
                    className="px-2 py-1 text-[10px]"
                    onClick={() => removeRow(rowIndex)}
                  >
                    حذف
                  </Button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={columns.length + 1} className="px-3 py-4 text-center text-[10px] text-slate-400">لا توجد صفوف</td></tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-200">
              <td colSpan={columns.length + 1} className="px-2 py-1.5">
                <Button
                  data-testid={TESTIDS.a10.addParameterRow}
                  type="button" variant="secondary" icon={<Plus className="w-3 h-3" />}
                  aria-label="إضافة صف" disabled={disabled}
                  className="px-2 py-1 text-[10px]"
                  onClick={appendRow}
                >
                  إضافة صف
                </Button>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  )
}

/**
 * Layer 3 — the parameter form, GENERATED from `template.parameterSchema`
 * (guardrail 1, spec §5). One field per JSON Schema property, in the order the
 * template declares them; nothing here is keyed off `RuleKind`.
 */
export function ParamsForm({
  template, disabled, register, errors, control, setValue,
}: {
  template: TemplateRow | undefined
  disabled: boolean
  /**
   * This form's fields do not exist until a template's parameter schema arrives at
   * runtime, so the boundary is typed against `FieldValues` — RHF's own open record —
   * rather than any one caller's field shape.
   *
   * A caller's `UseFormRegister<TheirForm>` is not assignable to this by strict
   * contravariance (RHF narrows `name` to a union of that form's own paths), so each
   * call site casts once, visibly, at the point where the widening actually happens.
   * The alternative was `any` inside this component, which would have widened it for
   * the body as well as for the boundary and turned off checking on every field it
   * renders.
   */
  register: UseFormRegister<FieldValues>
  errors: Record<string, { message?: string } | undefined>
  control?: Control<FieldValues>
  setValue?: UseFormSetValue<FieldValues>
}) {
  const rolesQuery = useStaffRoleOptions()
  const staffRoles = rolesQuery.data ?? []
  if (!template) {
    return <p className="text-[11px] text-slate-500">اختر قالب احتساب لعرض معاملاته.</p>
  }

  const props = schemaProperties(template.parameterSchema)
  if (props.length === 0) {
    return <p className="text-[11px] text-slate-500">لا معاملات لهذا القالب.</p>
  }

  // R2-007 (rules-engine QA run 02): a form-level summary of EVERY current parameter
  // error — scalar and nested/array-row alike, generically (no kind/parameter name
  // hard-coded here) — so a blocked save is never silent even where the inline error
  // beside the field is easy to miss (a row scrolled out of view, a narrow column).
  // `labelFor` reads the label through THIS template's own schema (a top-level
  // property's `title`/contracts label, and for an array param — the row-and-column
  // shape `ArrayObjectParam` renders — its item schema's own column `title`), so the
  // summary NEVER disagrees with the label already shown beside the field.
  const labelFor = (segments: readonly string[]): string | undefined => {
    const [topName, rowIndexStr, columnName] = segments
    const topProp = topName === undefined ? undefined : props.find(([name]) => name === topName)?.[1]
    if (!topProp) return undefined
    const topLabel = fieldLabel(topName!, topProp)
    if (rowIndexStr === undefined) return topLabel
    const columnProp = columnName === undefined ? undefined : topProp.items?.properties?.[columnName]
    const columnLabel = columnName === undefined
      ? undefined
      : columnProp ? fieldLabel(columnName, columnProp) : undefined
    return [topLabel, `الصف ${Number(rowIndexStr) + 1}`, columnLabel].filter((part) => part !== undefined).join(' — ')
  }
  const paramErrors = flattenParameterErrors(errors as unknown as Record<string, unknown>, labelFor)

  return (
    <div className="space-y-2">
      {paramErrors.length > 0 && (
        <Callout tone="red" icon={<AlertTriangle className="w-3.5 h-3.5" />} title="تعذّر الحفظ — راجع المعاملات المعلَّمة">
          <ul className="list-disc pr-4 space-y-0.5">
            {paramErrors.map((fieldError) => (
              <li key={fieldError.path} className="text-[11px]">
                <b>{fieldError.label}</b>: {fieldError.message}
              </li>
            ))}
          </ul>
        </Callout>
      )}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {props.map(([name, prop]) => {
          const label = fieldLabel(name, prop)
          const kind = fieldKind(prop)
          const path = `parameters.${name}`
          const err = errors[name]
          const errId = `param-error-${name}`
          if (prop.type === 'array' && prop.items?.type === 'object' && prop.items.properties && control && setValue) {
            return (
              <ArrayObjectParam
                key={name}
                name={name}
                property={prop}
                disabled={disabled}
                control={control}
                register={register}
                setValue={setValue}
                ruleKind={template.kind}
                fieldErrors={errors[name] as unknown as Record<string, unknown> | undefined}
              />
            )
          }
          if (prop.type === 'array' && prop.items && prop.items.type !== 'object') {
            return (
              <div key={name} className="min-w-0">
                <ScalarArrayParam
                  name={name} property={prop} disabled={disabled} control={control}
                  register={register} setValue={setValue} ruleKind={template.kind} fieldErrors={errors[name] as Record<string, unknown> | undefined}
                />
              </div>
            )
          }
          const common = {
            'data-testid': TESTIDS.a10.parameterField,
            'aria-label': label,
            'aria-invalid': err ? ('true' as const) : undefined,
            'aria-describedby': err ? errId : undefined,
            disabled,
          }

          return (
            <div key={name} className="min-w-0">
              {kind === 'boolean' ? (
                <div className="flex items-center h-full pt-4">
                  <Checkbox label={label} {...common} {...register(path, registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name), template.kind))} />
                </div>
              ) : kind === 'integer' || kind === 'number' ? (
                <Field label={label}>
                  <Input
                    type="number" numeric {...common}
                    {...register(path, registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name), template.kind))}
                  />
                </Field>
              ) : template.kind === 'queue_sla' && name === 'escalates_to_role' ? (
                <Field label={label}>
                  <Controller
                    control={control}
                    name={path}
                    rules={registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name), template.kind)}
                    render={({ field }) => (
                      <Select {...common} {...field} value={String(field.value ?? '')}>
                        <option value="">— اختر الدور —</option>
                        {staffRoles.map((role) => <option key={role.id} value={role.code}>{role.name_ar}</option>)}
                      </Select>
                    )}
                  />
                </Field>
              ) : prop.enum?.length ? (
                <Field label={label}>
                  <Select
                    {...common}
                    {...register(path, registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name), template.kind))}
                  >
                    {prop.enum.map((value) => <option key={String(value)} value={String(value)}>{enumValueLabel(name, value)}</option>)}
                  </Select>
                </Field>
              ) : (
                <Field label={label}>
                  <Input
                    {...common}
                    {...register(path, registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name), template.kind))}
                  />
                </Field>
              )}
              {err && <span id={errId} className="block text-[10px] text-red-600 mt-0.5">{err.message}</span>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
