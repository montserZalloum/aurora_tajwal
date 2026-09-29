import { z } from 'zod'

const decimalString = z.string().regex(/^-?\d+(?:\.\d+)?$/, 'money and hours values are decimal strings')
const filterScalar = z.union([z.string(), z.boolean()])
const filterValue = z.union([filterScalar, z.array(filterScalar), z.object({ from: filterScalar, to: filterScalar.nullable() })])

export const REPORT_FILTER_OPS = [
  'eq','neq','in','not_in','contains','gt','gte','lt','lte','between','is_true','is_false','is_null',
] as const
export type ReportFilterOp = (typeof REPORT_FILTER_OPS)[number]

export const reportConditionSchema = z.strictObject({
  field: z.string().regex(/^[a-z_][a-z0-9_]*$/),
  op: z.enum(REPORT_FILTER_OPS),
  value: filterValue.optional(),
}).superRefine((condition, ctx) => {
  const isList = Array.isArray(condition.value)
  const isRange = typeof condition.value === 'object' && condition.value !== null && !Array.isArray(condition.value)
  if (['eq','neq','contains','gt','gte','lt','lte'].includes(condition.op) && (condition.value === undefined || isList || isRange)) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: `${condition.op} requires a scalar value` })
  }
  if (['in','not_in'].includes(condition.op) && !isList) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: `${condition.op} requires a list` })
  }
  if (condition.op === 'between' && !isRange) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'between requires { from, to }' })
  }
  if (['is_true','is_false','is_null'].includes(condition.op) && condition.value !== undefined) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: `${condition.op} does not take a value` })
  }
})
export type ReportCondition = z.infer<typeof reportConditionSchema>

export type FilterTree = { all: ReportFilterNode[] } | { any: ReportFilterNode[] } | { not: ReportFilterNode } | ReportCondition
export type ReportFilterNode = FilterTree
export const reportFilterNodeSchema: z.ZodType<FilterTree> = z.lazy(() => z.union([
  z.strictObject({ all: z.array(reportFilterNodeSchema).min(1) }),
  z.strictObject({ any: z.array(reportFilterNodeSchema).min(1) }),
  z.strictObject({ not: reportFilterNodeSchema }),
  reportConditionSchema,
]))

const sortSchema = z.strictObject({ field: z.string().min(1), dir: z.enum(['asc','desc']) })
const paramSchema = z.strictObject({ name: z.string().regex(/^[a-z_][a-z0-9_]*$/), kind: z.string().min(1), required: z.boolean() })

export const reportDefinitionSchema = z.strictObject({
  columns: z.array(z.string().min(1)),
  filters: reportFilterNodeSchema.nullable().default(null),
  group_by: z.array(z.string().min(1)).default([]),
  totals: z.array(z.string().min(1)).default([]),
  sort: z.array(sortSchema).default([]),
  params: z.array(paramSchema).default([]),
})
export type ReportDefinition = z.infer<typeof reportDefinitionSchema>

export const reportDecimalFilterValueSchema = decimalString
