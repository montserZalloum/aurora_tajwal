import type { Control, FieldValues, UseFormRegister, UseFormSetValue } from 'react-hook-form'
import { useWatch } from 'react-hook-form'
import { Plus, Trash2 } from 'lucide-react'
import { HOUR_CLASS_LABEL_AR } from '@tajwal/contracts'
import { Field, Input, Checkbox, Select } from '../../../ui/Field'
import { Button } from '../../../ui/Button'
import type { RuleKind } from '@tajwal/contracts'
import type { TemplateRow } from '../../../api/rules'
import { fieldKind, fieldLabel, isRequiredParam, registerRulesFor, schemaProperties, type JsonSchemaObject, type JsonSchemaProperty } from './paramSchema'

type ArrayParamProps = {
  name: string
  property: JsonSchemaProperty
  disabled: boolean
  control: Control<FieldValues>
  register: UseFormRegister<FieldValues>
  setValue: UseFormSetValue<FieldValues>
  ruleKind: RuleKind
}

/** R-36: only object-item arrays become row editors; scalar arrays keep their text field. */
function ArrayObjectParam({ name, property, disabled, control, register, setValue, ruleKind }: ArrayParamProps) {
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
      <div className="w-full overflow-auto border border-slate-200 rounded">
        <table aria-label={fieldLabel(name, property)} className="w-full border-collapse text-xs">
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
              <tr key={`${name}-${rowIndex}`} className="border-b border-slate-100">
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
                    label: HOUR_CLASS_LABEL_AR[value as keyof typeof HOUR_CLASS_LABEL_AR],
                  }))
                  const hasMappedEnum = !!enumOptions?.length && enumOptions.every((option) => !!option.label)

                  return (
                    <td key={columnName} className="px-2 py-1.5 align-middle">
                      {kind === 'boolean' ? (
                        <Checkbox
                          aria-label={cellLabel}
                          checked={cellSource === true}
                          disabled={disabled}
                          {...registration}
                          onChange={(event) => updateRow(rowIndex, columnName, event.target.checked)}
                        />
                      ) : hasMappedEnum ? (
                        <Select
                          aria-label={cellLabel}
                          value={cellValue}
                          disabled={disabled}
                          {...registration}
                          onChange={(event) => updateRow(rowIndex, columnName, event.target.value)}
                        >
                          {enumOptions?.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </Select>
                      ) : (
                        <Input
                          aria-label={cellLabel}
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
                    </td>
                  )
                })}
                <td className="px-2 py-1.5 whitespace-nowrap">
                  <Button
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
  if (!template) {
    return <p className="text-[11px] text-slate-500">اختر قالب احتساب لعرض معاملاته.</p>
  }

  const props = schemaProperties(template.parameterSchema)
  if (props.length === 0) {
    return <p className="text-[11px] text-slate-500">لا معاملات لهذا القالب.</p>
  }

  return (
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
            />
          )
        }
        const common = {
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
  )
}
