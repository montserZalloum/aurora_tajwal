/** The lifecycle states of a versioned rule set (the rule-set table CHECK). */
export const RULE_SET_STATUSES = ['draft', 'dry_run_ready', 'active', 'superseded', 'retired'] as const
export type RuleSetStatus = (typeof RULE_SET_STATUSES)[number]

/** The Arabic wording already used by the rule-set screens. */
export const RULE_SET_STATUS_LABEL_AR = {
  draft: 'مسوّدة',
  dry_run_ready: 'جاهزة للتفعيل',
  active: 'نشط',
  superseded: 'مؤرشف',
  retired: 'مسحوب',
} as const satisfies Record<RuleSetStatus, string>
