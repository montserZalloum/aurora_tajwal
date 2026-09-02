export type { TraceStep, TraceStepLayer } from './trace.js'
export { Dec, Hours, Money, MONEY_MAX_DECIMALS, truncate } from './money.js'
export type { DecimalValue, MoneyScale } from './money.js'

export {
  AmbiguousRuleResolution,
  DOMAIN_ERROR_CODES,
  DomainError,
  NoRuleResolves,
} from './errors.js'
export type { DomainErrorCode, ErrorEnvelope } from './errors.js'

export { SCOPE_LEVELS, SCOPE_NAME_BY_LEVEL } from './rules/scope.js'
export type { ScopeLevel, ScopeName } from './rules/scope.js'

export {
  ATTR_SCOPE_LEVEL,
  TARGETING_ATTRS,
  TARGETING_OPS,
  conditionSchema,
  conditionsOf,
  dateRangeSchema,
  nodeSchema,
  scopeLevelOf,
  targetingSchema,
} from './rules/targeting.js'
export type {
  Condition,
  Group,
  Node,
  Targeting,
  TargetingAttr,
  TargetingOp,
  TargetingSubject,
} from './rules/targeting.js'

export {
  KIND_IMPLEMENTED_IN,
  NOT_IMPLEMENTED_TEMPLATE,
  P0_IMPLEMENTED_TEMPLATE,
  RULE_KINDS,
} from './rules/kinds.js'
export type { RuleKind } from './rules/kinds.js'

export { TRACE_LAYER_BY_KIND, TRACE_STEP_KINDS, toDisplayTrace } from './rules/trace.js'
export type { ResolutionTrace, ResolutionTraceStep, TraceStepKind } from './rules/trace.js'
