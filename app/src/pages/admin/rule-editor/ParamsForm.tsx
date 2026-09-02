import type { FieldValues, UseFormRegister } from 'react-hook-form'
import { Field, Input, Checkbox } from '../../../ui/Field'
import type { TemplateRow } from '../../../api/rules'
import { fieldKind, fieldLabel, isRequiredParam, registerRulesFor, schemaProperties } from './paramSchema'

/**
 * Layer 3 — the parameter form, GENERATED from `template.parameterSchema`
 * (guardrail 1, spec §5). One field per JSON Schema property, in the order the
 * template declares them; nothing here is keyed off `RuleKind`.
 */
export function ParamsForm({
  template, disabled, register, errors,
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
                <Checkbox label={label} {...common} {...register(path, registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name)))} />
              </div>
            ) : kind === 'integer' || kind === 'number' ? (
              <Field label={label}>
                <Input
                  type="number" numeric {...common}
                  {...register(path, registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name)))}
                />
              </Field>
            ) : (
              <Field label={label}>
                <Input
                  {...common}
                  {...register(path, registerRulesFor(name, prop, isRequiredParam(template.parameterSchema, name)))}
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
