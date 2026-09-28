/** Sensitive IAM actions passed to the reason-required guard. */
export const IAM_SENSITIVE_ACTIONS = [
  'iam.users.deactivate',
  'iam.users.reactivate',
  'iam.users.grant_role',
  'iam.users.set_scope',
  // `POST /users/{id}/link-person` rebinds an ESS login's person — which IS the scope
  // S-1 reads — so it demands a reason like the other ways to move what somebody sees.
  'iam.users.invite',
  'iam.role.set_field_visibility',
  'iam.external.offboard',
  'iam.delegation.create',
  'iam.delegation.revoke',
  'payroll.opening_balance.verify',
  'payroll.opening_balance.explain',
  'payroll.opening_balance.post',
  'payroll.opening_balance.internal_close',
  'audit.override.migrate',
  'audit.override.approve',
] as const
export type IamSensitiveAction = (typeof IAM_SENSITIVE_ACTIONS)[number]
export const IAM_SENSITIVE_ACTION_LABEL_AR = {
  'iam.users.deactivate': 'تعطيل الحساب',
  'iam.users.reactivate': 'إعادة تفعيل الحساب',
  'iam.users.grant_role': 'منح دور',
  'iam.users.set_scope': 'منح نطاق بيانات',
  'iam.users.invite': 'دعوة مستخدم أو ربطه بموظف',
  'iam.role.set_field_visibility': 'تعديل رؤية الحقول',
  'iam.external.offboard': 'إنهاء تمثيل العميل',
  'iam.delegation.create': 'إنشاء تفويض',
  'iam.delegation.revoke': 'إلغاء تفويض',
  'payroll.opening_balance.verify': 'اعتماد بند رصيد افتتاحي',
  'payroll.opening_balance.explain': 'شرح فرق رصيد افتتاحي',
  'payroll.opening_balance.post': 'ترحيل الأرصدة الافتتاحية',
  'payroll.opening_balance.internal_close': 'اعتماد إقفال داخلي للأرصدة الافتتاحية',
  'audit.override.migrate': 'ترحيل سجل التجاوزات القائمة',
  'audit.override.approve': 'اعتماد ترحيل التجاوزات القائمة',
} as const satisfies Record<IamSensitiveAction, string>

/** Grant subjects named by the IAM overlap error. */
export const IAM_GRANT_KINDS = ['role', 'data scope'] as const
export type IamGrantKind = (typeof IAM_GRANT_KINDS)[number]
export const IAM_GRANT_LABEL_AR = {
  role: 'دور',
  'data scope': 'نطاق البيانات',
} as const satisfies Record<IamGrantKind, string>
