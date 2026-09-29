import { ownerPool } from '../owner-pool.js'
import { seedId } from '../ids.js'
import { SERVED_REPORT_ROOTS } from '../../../src/surfaces/reporting/roots.js'
import { staticEnumSourceFor } from '../../../src/surfaces/reporting/enum-domains.js'

type SemanticType = 'text' | 'enum' | 'bool' | 'date' | 'instant' | 'int' | 'hours' | 'money' | 'decimal' | 'ratio'
type FieldSpec = {
  root: string
  key: string
  labelAr: string
  dataType: SemanticType
  source?: string
  measure?: boolean
  summable?: boolean
  visibilityEntity?: string
  visibilityField?: string
  scopeKind?: 'legal_entity' | 'client' | 'site' | 'department' | 'work_package'
  enumSource?: string
}

const f = (root: string, key: string, labelAr: string, dataType: SemanticType, extra: Omit<FieldSpec,'root'|'key'|'labelAr'|'dataType'> = {}): FieldSpec => ({ root, key, labelAr, dataType, ...extra })
const money = (root: string, key: string, labelAr: string, source = key, visibilityEntity?: string, visibilityField?: string, summable = true): FieldSpec =>
  f(root,key,labelAr,'money',{ source, measure: true, summable, ...(visibilityEntity ? { visibilityEntity, visibilityField } : {}) })
const hours = (root: string, key: string, labelAr: string, source = key): FieldSpec => f(root,key,labelAr,'hours',{ source, measure: true, summable: true })
const identity = (root: string, key: string, labelAr: string, source = key, dataType: SemanticType = 'text', visibilityEntity?: string, visibilityField?: string): FieldSpec =>
  f(root,key,labelAr,dataType,{ source, ...(dataType === 'enum' ? { enumSource: staticEnumSourceFor(root, key) ?? undefined } : {}), ...(visibilityEntity ? { visibilityEntity, visibilityField } : {}) })

/**
 * The source_expr allowlist is also the T03 read-model contract: each root exposes these
 * bare column names plus the five scope columns. Money fields exist for authorized
 * reconciliation, and identity fields identify the operational row for follow-up; every
 * field remains subject to its root permission, row scope and any bound field visibility.
 */
const SCOPE_COLUMNS = ['legal_entity_id','client_id','site_id','department_id','work_package_id'] as const

const EXPOSURE_REASONS: Readonly<Record<string, string>> = {
  'person.national_id': 'Used to match an employee to the authoritative national identity record during person and Social Security reconciliation.',
  'person.passport_no': 'Used to match a foreign employee to passport evidence when the national identity number is unavailable.',
  'person.birth_date': 'Used to verify identity against source evidence when confirming the employee record and service history.',
  'person.ss_registered_wage': 'Used to compare the employee’s registered Social Security wage with the source registration.',
  'person.iban': 'Used by an authorized payroll reviewer to confirm the employee’s bank destination against payment evidence.',
  'person.wallet_phone': 'Used by an authorized payroll reviewer to confirm the employee’s wallet destination against payment evidence.',
  'employment_contract.contract_rate': 'Used to reconcile the contract pay rate with payroll cost and end-of-service wage calculations.',
  'employment_contract.bill_rate': 'Used to reconcile the contract billing rate with billed line amounts.',
  'classified_day.insurance_wage': 'Used to reconcile the employee’s registered wage behind daily Social Security contribution calculations.',
  'billing_line.unit_rate': 'Used to explain the unit price applied to each authorized billing line.',
  'billing_line.amount': 'Used to reconcile the stored billing line amount with invoice totals.',
  'billing_line.exact_amount': 'Used to reconcile pre-truncation billing precision with the stored invoice amount.',
  'profitability.revenue': 'Used to compare recognized contract revenue with its underlying billing evidence.',
  'profitability.cost': 'Used to compare payroll labour cost with the contract revenue used in the margin calculation.',
  'profitability.non_labor_cost': 'Used to reconcile the non-labour cost component included in contract profitability.',
  'profitability.margin': 'Used to verify the contract contribution calculated from revenue and cost components.',
  'profitability.special_month_gap': 'Used to isolate the financial effect of a special-period coverage gap.',
  'profitability.roster_variance': 'Used to reconcile the financial effect of the roster variance in the profitability snapshot.',
  'profitability.coverage_gap': 'Used to identify the financial effect of undelivered committed coverage.',
  'profitability.unbilled_cost': 'Used to trace labour cost recorded for work that has not been billed.',
  'profitability.corrections_applied': 'Used to trace corrections included in the profitability result.',
  'fixed:profitability.revenue': 'Used in the fixed profitability report to reconcile recognized revenue to its source snapshot.',
  'fixed:profitability.labour_cost': 'Used in the fixed profitability report to reconcile payroll cost to its source snapshot.',
  'fixed:profitability.non_labour_cost': 'Used in the fixed profitability report to reconcile the non-labour cost component.',
  'fixed:profitability.special_month_gap': 'Used in the fixed profitability report to show the special-period gap component.',
  'fixed:profitability.roster_variance': 'Used in the fixed profitability report to explain the roster variance component.',
  'fixed:profitability.margin': 'Used in the fixed profitability report to verify contribution after recorded costs.',
  'fixed:profitability.coverage_gap': 'Used in the fixed profitability report to show the cost of undelivered coverage.',
  'fixed:profitability.unbilled_cost': 'Used in the fixed profitability report to identify recorded labour cost awaiting billing.',
  'fixed:profitability.corrections_applied': 'Used in the fixed profitability report to trace corrections included in the result.',
  'fixed:profitability.amount': 'Used to reconcile each special-period profitability decomposition line with the snapshot.',
  'coverage_commitment.gap_value': 'Used to reconcile the financial value of unfilled contractual coverage.',
  'coverage_commitment.ot_cover_margin': 'Used to explain the overtime margin applied to committed coverage.',
  'fixed:coverage_commitment.gap_value': 'Used in the fixed coverage report to reconcile the value of each coverage gap.',
  'fixed:coverage_commitment.ot_cover_margin': 'Used in the fixed coverage report to explain the overtime coverage margin.',
  'fixed:special_period_gap.amount': 'Used to reconcile the special-period gap amount shown in the fixed report.',
  'fixed:eos_accrual.last_basic_wage': 'Used to verify the wage basis for the employee’s hand-confirmed end-of-service accrual.',
  'fixed:eos_accrual.accrued': 'Used to verify the end-of-service amount calculated from the protected monthly wage basis.',
  'fixed:exceptions_ledger.computed_value': 'Protects person-linked payroll values in the immutable exception explanation.',
  'fixed:exceptions_ledger.applied_value': 'Protects person-linked applied payroll values in the immutable exception explanation.',
  'fixed:exceptions_ledger.delta': 'Protects person-linked exception amounts under registered-wage visibility.',
  'fixed:payroll_version_diff.before': 'Protects the prior payroll amount under contract-rate visibility.',
  'fixed:payroll_version_diff.after': 'Protects the revised payroll amount under contract-rate visibility.',
  'fixed:payroll_version_diff.delta': 'Protects the payroll difference under contract-rate visibility.',
  'fixed:advances_reconciliation.header_vouchered_total': 'Protects aggregate advance voucher balances.',
  'fixed:advances_reconciliation.header_withheld_total': 'Protects aggregate advance withholding balances.',
  'fixed:advances_reconciliation.header_gap': 'Protects the aggregate advance reconciliation gap.',
  'fixed:advances_reconciliation.vouchered': 'Protects each person’s advance voucher balance.',
  'fixed:advances_reconciliation.withheld': 'Protects each person’s withheld advance balance.',
  'fixed:advances_reconciliation.gap': 'Protects each person’s advance reconciliation gap.',
  'fixed:opening_balance_reconciliation.control_value': 'Protects opening-balance controls that contain wages or advance balances.',
  'fixed:opening_balance_reconciliation.system_value': 'Protects opening-balance system values that contain wages or advance balances.',
  'fixed:opening_balance_reconciliation.live_value': 'Protects opening-balance live values that contain wages or advance balances.',
  'fixed:opening_balance_reconciliation.difference': 'Protects opening-balance differences that contain wages or advance balances.',
  'fixed:ss_coverage_exceptions.pot': 'Protects the registered wage used as the Social Security contribution base.',
  'fixed:ss_coverage_exceptions.employee_share': 'Protects the employee contribution calculated from registered wage.',
  'fixed:ss_coverage_exceptions.employer_share': 'Protects the employer contribution calculated from registered wage.',
  'fixed:ss_coverage_exceptions.ceiling_applied': 'Protects the registered wage ceiling used by the Social Security contribution calculation.',
  'fixed:cross_statement_duplicates.subject_ref': 'Protects identifying values carried by a duplicate-review reference.',
  'fixed:payslip_statement.line_amount': 'Protects payroll statement line amounts under contract-rate visibility.',
  'fixed:payslip_statement.gross': 'Protects payroll statement gross pay under contract-rate visibility.',
  'fixed:payslip_statement.deductions': 'Protects payroll statement deductions under contract-rate visibility.',
  'fixed:payslip_statement.net': 'Protects payroll statement net pay under contract-rate visibility.',
}

const fields: FieldSpec[] = [
  // person — identity fields identify the employee row; national ids and birth data are masked per field_visibility.
  identity('person','person_id','معرّف الشخص','person_id'),
  identity('person','job_no','رقم الموظف','master_job_number'),
  identity('person','name','الاسم','name_ar'),
  identity('person','nationality','الجنسية','nationality_code','enum',undefined,undefined),
  identity('person','gender','الجنس','gender','enum'),
  identity('person','employee_status','حالة الموظف','status','enum'),
  identity('person','tags','الوسوم','tags'),
  identity('person','hire_date','تاريخ التعيين','hire_date','date'),
  identity('person','national_id','الرقم الوطني','national_id','text','person','national_id'),
  identity('person','passport_no','رقم جواز السفر','passport_no','text','person','passport_no'),
  identity('person','birth_date','تاريخ الميلاد','birth_date','date','person','birth_date'),
  money('person','ss_registered_wage','الأجر المسجل للضمان','ss_registered_wage','person','ss_registered_wage'), // additive over the person grain: Σ = the insured wage base (orchestrator, reverses W1-19)
  // Identity/payment coordinates let an authorized person match the employee's disbursement record.
  identity('person','iban','رقم الآيبان','iban','text','person_disbursement_profile','iban'),
  identity('person','wallet_phone','هاتف المحفظة','wallet_phone','text','person_disbursement_profile','wallet_phone'),

  // employment_contract — site/client/department and title identify the contractual reporting grain.
  identity('employment_contract','site','الموقع','site_name_ar','enum'),
  identity('employment_contract','client','العميل','client_name_ar','enum'),
  identity('employment_contract','department','القسم','department_name_ar','enum'),
  identity('employment_contract','job_title','المسمى الوظيفي','job_title_name_ar','enum'),
  identity('employment_contract','grade','الدرجة','grade_code','enum'),
  identity('employment_contract','attendance_type','نوع الدوام','attendance_type','enum'),
  f('employment_contract','ot_eligible','مؤهل للإضافي','bool',{ source: 'overtime_eligible' }),
  money('employment_contract','contract_rate','سعر العقد','pay_rate','employment_contract','pay_rate',false),
  money('employment_contract','bill_rate','سعر الفوترة','billing_rate','employment_contract','billing_rate',false),
  identity('employment_contract','person_id','معرّف الشخص','person_id'),
  identity('employment_contract','employment_contract_id','معرّف العقد','employment_contract_id'),

  // attendance_day — the operational dimensions identify the dated day; hours stay integer seconds until output.
  identity('attendance_day','job_no','رقم الموظف','master_job_number'),
  identity('attendance_day','name','الاسم','person_name_ar'),
  identity('attendance_day','site','الموقع','site_name_ar','enum'),
  identity('attendance_day','department','القسم','department_name_ar','enum'),
  hours('attendance_day','basic_hours','ساعات أساسية','basic_seconds'),
  hours('attendance_day','ot_hours','ساعات إضافية','overtime_seconds'),
  hours('attendance_day','rest_hours','ساعات راحة','rest_day_seconds'),
  hours('attendance_day','holiday_hours','ساعات عطلة رسمية','holiday_seconds'),
  hours('attendance_day','total_hours','إجمالي الساعات','total_seconds'),
  identity('attendance_day','entry_date','تاريخ الدوام','entry_date','date'),

  // classified_day — SS enrollment/wage and classification buckets feed coverage and billing checks.
  identity('classified_day','job_no','رقم الموظف','master_job_number'),
  identity('classified_day','name','الاسم','person_name_ar'),
  identity('classified_day','site','الموقع','site_name_ar','enum'),
  f('classified_day','ss_enrolled','مشترك ضمان اجتماعي','bool',{ source: 'ss_enrolled' }),
  money('classified_day','insurance_wage','الوعاء التأميني','ss_registered_wage','person','ss_registered_wage',false),
  hours('classified_day','billable_hours','ساعات قابلة للفوترة','billable_seconds'),
  hours('classified_day','non_billable_hours','ساعات غير قابلة للفوترة','non_billable_seconds'),
  money('classified_day','ss_employee','حصة العامل للضمان','ss_employee',undefined,undefined,false),
  money('classified_day','ss_employer','حصة الشركة للضمان','ss_employer',undefined,undefined,false),

  // payslip — money columns reconcile payroll; the ratio is non-summable by design (A-13).
  identity('payslip','job_no','رقم الموظف','master_job_number'),
  identity('payslip','name','الاسم','person_name_ar'),
  identity('payslip','site','الموقع','site_name_ar','enum'),
  money('payslip','gross','الإجمالي قبل الاستقطاع'),
  money('payslip','deductions','الاستقطاعات'),
  money('payslip','net','الصافي'),
  money('payslip','ss_employee','حصة العامل للضمان'),
  money('payslip','ss_employer','حصة الشركة للضمان'),
  identity('payslip','payroll_run_id','معرّف تشغيل الرواتب','payroll_run_id'),
  identity('payslip','version_kind','نوع النسخة','version_kind','enum'),
  identity('payslip','payslip_status','حالة القسيمة','status','enum'),
  f('payslip','held','موقوف للصرف','bool',{ source: 'held' }),
  f('payslip','overtime_pay_percent','نسبة الإضافي %','ratio',{ source: 'overtime_pay_percent', measure: true, summable: false }),
  identity('payslip','period','الفترة','period_ref','text'),
  identity('payslip','payslip_id','معرّف القسيمة','payslip_id'),

  // billing_line — rate, amount and exact amount are protected by the existing billing field grid.
  identity('billing_line','person_id','معرّف الشخص','person_id'),
  identity('billing_line','employment_contract_id','معرّف العقد','employment_contract_id'),
  identity('billing_line','entry_date','تاريخ الدوام','entry_date','date'),
  identity('billing_line','period','فترة العمل','period_of_work'),
  identity('billing_line','hour_class','فئة الساعات','hour_class','enum'),
  hours('billing_line','quantity_hours','الكمية بالساعات','quantity_seconds'),
  identity('billing_line','uom','وحدة القياس','uom','enum'),
  identity('billing_line','status','حالة السطر','status','enum'),
  money('billing_line','unit_rate','سعر الوحدة','unit_rate','billing_line','unit_rate',false),
  money('billing_line','amount','المبلغ','amount','billing_line','amount'),
  money('billing_line','exact_amount','المبلغ الدقيق','exact_amount','billing_line','exact_amount'),
  f('billing_line','billable','قابل للفوترة','bool',{ source: 'billable' }),

  // advance — voucher and person keys identify the outstanding account; amounts reconcile its balance.
  identity('advance','person_id','معرّف الشخص','person_id'),
  identity('advance','job_no','رقم الموظف','master_job_number'),
  identity('advance','name','الاسم','person_name_ar'),
  identity('advance','voucher_no','رقم السند','voucher_no'),
  money('advance','requested_amount','المبلغ المطلوب'),
  money('advance','approved_amount','المبلغ المعتمد'),
  money('advance','outstanding_balance','الرصيد القائم','outstanding_balance',undefined,undefined,false),
  identity('advance','status','حالة السلفة','status','enum'),
  f('advance','installments_total','عدد الأقساط','int',{ source: 'installments_total', measure: true, summable: true }),
  f('advance','installments_posted','الأقساط المرحلة','int',{ source: 'installments_posted', measure: true, summable: true }),

  // exception_ledger — each identity/value supports the authorized RP-3 chase list and immutable audit trail.
  identity('exception_ledger','id','معرّف القيد','id'),
  identity('exception_ledger','override_id','معرّف التجاوز','override_id'),
  identity('exception_ledger','kind','نوع القيد','kind','enum'),
  identity('exception_ledger','at','وقت القيد','at','instant'),
  identity('exception_ledger','actor_id','معرّف المنفذ','actor_id'),
  identity('exception_ledger','person_id','معرّف الشخص','person_id'),
  f('exception_ledger','subject_ref','مرجع الموضوع','text',{ source: 'subject_ref' }),
  f('exception_ledger','computed_value','القيمة المحسوبة','text',{ source: 'computed_value' }),
  f('exception_ledger','applied_value','القيمة المطبقة','text',{ source: 'applied_value' }),
  money('exception_ledger','delta','الفرق','delta'),
  identity('exception_ledger','reason_code_id','معرّف السبب','reason_code_id'),
  identity('exception_ledger','reason','السبب','note'),

  // Fixed exceptions ledger — mirrors exception_ledger_entry and its linked override/reason evidence.
  identity('fixed:exceptions_ledger','id','معرّف القيد','id'),
  identity('fixed:exceptions_ledger','override_id','معرّف التجاوز','override_id'),
  identity('fixed:exceptions_ledger','kind','نوع القيد','kind','enum'),
  identity('fixed:exceptions_ledger','at','وقت القيد','at','instant'),
  identity('fixed:exceptions_ledger','actor_id','معرّف المنفذ','actor_id'),
  identity('fixed:exceptions_ledger','person_id','معرّف الشخص','person_id'),
  identity('fixed:exceptions_ledger','site_id','معرّف الموقع','site_id'),
  f('fixed:exceptions_ledger','subject_ref','مرجع الموضوع','text',{ source: 'subject_ref' }),
  f('fixed:exceptions_ledger','computed_value','القيمة المحسوبة','text',{ source: 'computed_value', visibilityEntity: 'person', visibilityField: 'ss_registered_wage' }),
  f('fixed:exceptions_ledger','applied_value','القيمة المطبقة','text',{ source: 'applied_value', visibilityEntity: 'person', visibilityField: 'ss_registered_wage' }),
  money('fixed:exceptions_ledger','delta','الفرق','delta','person','ss_registered_wage',false),
  identity('fixed:exceptions_ledger','reason_code_id','معرّف السبب','reason_code_id'),
  identity('fixed:exceptions_ledger','reason_code','رمز السبب','reason_code'),
  f('fixed:exceptions_ledger','chase_current','مستمر في قائمة المتابعة','bool',{ source: 'chase_current' }),
  identity('fixed:exceptions_ledger','note','التفسير','note'),
  // W3-6: the runner resolves these; an out-of-scope person's name comes back masked
  // from the runner itself, so the field stays UNBOUND like every other Arabic name (A-17).
  identity('fixed:exceptions_ledger','person_name_ar','اسم الموظف','person_name_ar'),
  identity('fixed:exceptions_ledger','actor_name','الفاعل','actor_name'),

  // profitability — every money value is required to reconcile the existing profitability projection.
  identity('profitability','site','الموقع','site_name_ar','enum'),
  identity('profitability','client','العميل','client_name_ar','enum'),
  identity('profitability','scope_kind','مستوى النطاق','scope_kind','enum'),
  money('profitability','revenue','الإيراد','revenue','profitability_snapshot','revenue'),
  money('profitability','cost','التكلفة','labour_cost','profitability_snapshot','labour_cost'),
  money('profitability','non_labor_cost','تكلفة غير عمالية','non_labour_cost','profitability_snapshot','non_labour_cost'),
  money('profitability','margin','الهامش','margin','profitability_snapshot','margin'),
  money('profitability','special_month_gap','فجوة الفترة الخاصة','special_month_gap','profitability_snapshot','special_month_gap'),
  money('profitability','roster_variance','انحراف الروستر','roster_variance','profitability_snapshot','roster_variance'),
  money('profitability','coverage_gap','فجوة التغطية','coverage_gap','profitability_snapshot','coverage_gap'),
  money('profitability','unbilled_cost','تكلفة غير مفوترة','unbilled_cost','profitability_snapshot','unbilled_cost'),
  money('profitability','corrections_applied','التصحيحات المطبقة','corrections_applied','profitability_snapshot','corrections_applied'),
  identity('profitability','period','الفترة','period','text'),

  // coverage_commitment — amounts and ratios support the contract-coverage decision.
  identity('coverage_commitment','commercial_contract_id','معرّف العقد التجاري','commercial_contract_id'),
  identity('coverage_commitment','department_id','معرّف القسم','department_id'),
  identity('coverage_commitment','period','الفترة','period','text'),
  f('coverage_commitment','declared_posts','المناوبات المعلنة','int',{ source: 'declared_posts', measure: true, summable: true }),
  f('coverage_commitment','employed_heads','عدد العاملين','int',{ source: 'employed_heads', measure: true, summable: true }),
  hours('coverage_commitment','delivered_hours','الساعات المنفذة','delivered_seconds'),
  money('coverage_commitment','gap_value','قيمة فجوة التغطية','gap_value','coverage_commitment_snapshot','gap_value'),
  money('coverage_commitment','ot_cover_margin','هامش تغطية الإضافي','ot_cover_margin','coverage_commitment_snapshot','ot_cover_margin'),
  f('coverage_commitment','coverage_pct','نسبة التغطية','ratio',{ source: 'coverage_pct', measure: true, summable: false }),

  // roster_assignment — codes and reasons explain the resolved roster assignment.
  identity('roster_assignment','person_id','معرّف الشخص','person_id'),
  identity('roster_assignment','employment_contract_id','معرّف العقد','employment_contract_id'),
  identity('roster_assignment','site','الموقع','site_name_ar','enum'),
  identity('roster_assignment','department','القسم','department_name_ar','enum'),
  identity('roster_assignment','pattern_code','نمط الروستر','pattern_code','enum'),
  identity('roster_assignment','assignment_reason','سبب الإسناد للنمط','assignment_reason'),
  identity('roster_assignment','valid_from','تاريخ بداية الإسناد','valid_from','date'),
  identity('roster_assignment','valid_to','تاريخ نهاية الإسناد','valid_to','date'),

  // Fixed payroll version diff — exact service row keys; identities support the audited variance review.
  identity('fixed:payroll_version_diff','person_id','معرّف الشخص','person_id'),
  identity('fixed:payroll_version_diff','employment_contract_id','معرّف العقد','employment_contract_id'),
  identity('fixed:payroll_version_diff','person_name_ar','اسم الموظف','person_name_ar'),
  identity('fixed:payroll_version_diff','master_job_number','رقم الموظف','master_job_number'),
  identity('fixed:payroll_version_diff','job_title_ar','المسمى الوظيفي','job_title_ar'),
  identity('fixed:payroll_version_diff','site_name_ar','الموقع','site_name_ar'),
  identity('fixed:payroll_version_diff','department_name_ar','القسم','department_name_ar'),
  identity('fixed:payroll_version_diff','start_date','تاريخ بداية العقد','start_date','date'),
  identity('fixed:payroll_version_diff','line_type','نوع السطر','line_type','enum'),
  money('fixed:payroll_version_diff','before','القيمة قبل التعديل','before','employment_contract','pay_rate'),
  money('fixed:payroll_version_diff','after','القيمة بعد التعديل','after','employment_contract','pay_rate'),
  money('fixed:payroll_version_diff','delta','الفرق','delta','employment_contract','pay_rate'),
  identity('fixed:payroll_version_diff','reason','سبب الفرق','reason','enum'),
  f('fixed:payroll_version_diff','reason_ref','مرجع السبب','text',{ source: 'reason_ref' }),

  // Fixed cleaning report — service group, summary, warnings and quarantine columns.
  identity('fixed:cleaning_report','import_batch_id','معرّف دفعة الاستيراد','import_batch_id'),
  identity('fixed:cleaning_report','status','حالة الاستيراد','status','enum'),
  identity('fixed:cleaning_report','row_kind','نوع الصف','row_kind','enum'),
  identity('fixed:cleaning_report','rule','قاعدة التنظيف','rule','enum'),
  identity('fixed:cleaning_report','action','إجراء التنظيف','action','enum'),
  f('fixed:cleaning_report','parameter_values','قيم المعاملات','text',{ source: 'parameter_values' }),
  f('fixed:cleaning_report','action_count','عدد الإجراءات','int',{ source: 'action_count', measure: true, summable: true }),
  f('fixed:cleaning_report','punch_count','عدد البصمات','int',{ source: 'punch_count', measure: true, summable: true }),
  ...(['parsed_rows','physical_rows','rows_rejected','punch_events_inserted','punch_events_already_present','kept','duplicates_collapsed','noise_punches_discarded','noise_pairs_discarded','pairs_created','unpaired_punches_queued','orphan_outs_queued','over_20h_spans_flagged','punch_state_breaches_monitored','filo_night_repairs','punches_quarantined','foreign_candidates','department_string_mismatches','parse_warnings','total_row_count','action_total_row_count','quarantined_total_row_count'] as const).map((key) => f('fixed:cleaning_report',key,key.replaceAll('_',' '),'int',{ source: key, measure: true, summable: false })),
  identity('fixed:cleaning_report','review_item_id','معرّف بند المراجعة','review_item_id'),
  identity('fixed:cleaning_report','sighting_id','معرّف البلاغ','sighting_id'),
  identity('fixed:cleaning_report','punch_id','معرّف البصمة','punch_id'),
  identity('fixed:cleaning_report','candidate_person_ids','معرّفات الأشخاص المرشحين','candidate_person_ids'),

  // Fixed roster variance — department × month, mirroring contracts/src/rostering/declaration.ts
  // VarianceRow (W3-5: the month grain and every field are restored). The int `*_seconds` measures
  // are the month report's; the `hours` forms of the same three are what the calendar strip's totals
  // block prints, and `dNN_rostered_hours` are payroll's roster seconds split by day (T10b).
  identity('fixed:roster_variance','department_id','معرّف القسم','department_id'),
  identity('fixed:roster_variance','department_name_ar','القسم','department_name_ar'),
  identity('fixed:roster_variance','site_id','معرّف الموقع','site_id'),
  identity('fixed:roster_variance','site_name_ar','الموقع','site_name_ar'),
  identity('fixed:roster_variance','period','الفترة','period','text'),
  ...(['declared_heads','employed_heads','head_gap'] as const).map((key) => f('fixed:roster_variance',key,key.replaceAll('_',' '),'int',{ source: key, measure: true, summable: true })),
  ...([
    ['declared_seconds','ثوانٍ معلنة'],
    ['roster_seconds','ثوانٍ على الروستر'],
    ['seconds_gap','فرق الثواني'],
  ] as const).map(([key,label]) => f('fixed:roster_variance',key,label,'int',{ source: key, measure: true, summable: true })),
  identity('fixed:roster_variance','unmapped_codes','رموز غير مربوطة','unmapped_codes'),
  ...([
    ['declared_hours','الساعات المعلنة'],
    ['rostered_hours','ساعات الروستر'],
    ['variance_hours','فرق الساعات'],
  ] as const).map(([key,label]) => hours('fixed:roster_variance',key,label)),
  ...Array.from({ length: 31 }, (_, index) => hours(
    'fixed:roster_variance',
    `d${String(index + 1).padStart(2, '0')}_rostered_hours`,
    `ساعات الروستر — يوم ${index + 1}`,
  )),

  // Fixed profitability — snapshot values and explanatory decomposition returned by the existing service.
  ...(['id','scope_ref','period','scope_kind','cost_basis','trace_id'] as const).map((key) => identity('fixed:profitability',key,key.replaceAll('_',' '),key,key === 'scope_kind' || key === 'cost_basis' ? 'enum' : 'text')),
  money('fixed:profitability','revenue','الإيراد','revenue','profitability_snapshot','revenue'),
  money('fixed:profitability','labour_cost','تكلفة العمالة','labour_cost','profitability_snapshot','labour_cost'),
  money('fixed:profitability','non_labour_cost','تكلفة غير العمالة','non_labour_cost','profitability_snapshot','non_labour_cost'),
  money('fixed:profitability','special_month_gap','فجوة الفترة الخاصة','special_month_gap','profitability_snapshot','special_month_gap'),
  money('fixed:profitability','roster_variance','انحراف الروستر','roster_variance','profitability_snapshot','roster_variance'),
  money('fixed:profitability','margin','الهامش','margin','profitability_snapshot','margin'),
  money('fixed:profitability','coverage_gap','فجوة التغطية','coverage_gap','profitability_snapshot','coverage_gap'),
  money('fixed:profitability','unbilled_cost','تكلفة غير مفوترة','unbilled_cost','profitability_snapshot','unbilled_cost'),
  money('fixed:profitability','corrections_applied','التصحيحات المطبقة','corrections_applied','profitability_snapshot','corrections_applied'),
  f('fixed:profitability','row_counts','أعداد الصفوف','text',{ source: 'row_counts' }),
  f('fixed:profitability','invoice_ids','معرّفات الفواتير','text',{ source: 'invoice_ids' }),
  f('fixed:profitability','credit_note_ids','معرّفات الإشعارات الدائنة','text',{ source: 'credit_note_ids' }),
  f('fixed:profitability','payroll_run_ids','معرّفات تشغيل الرواتب','text',{ source: 'payroll_run_ids' }),
  identity('fixed:profitability','computed_at','وقت الاحتساب','computed_at','instant'),
  money('fixed:profitability','amount','قيمة بند التفسير','amount','profitability_snapshot','special_month_gap'),
  f('fixed:profitability','row_count','عدد الصفوف','int',{ source: 'row_count', measure: true, summable: true }),

  // Fixed special-period gap — decomposition row fields from ProfitabilityReadResponse.lines.
  identity('fixed:special_period_gap','scope_ref','مرجع النطاق','scope_ref'),
  identity('fixed:special_period_gap','period','الفترة','period','text'),
  money('fixed:special_period_gap','amount','قيمة الفجوة','amount','profitability_snapshot','special_month_gap'),
  f('fixed:special_period_gap','row_count','عدد الصفوف','int',{ source: 'row_count', measure: true, summable: true }),
  identity('fixed:special_period_gap','trace_id','معرّف التتبع','trace_id'),

  // Fixed coverage commitment — mirrors CoverageCommitmentSnapshotRow.
  identity('fixed:coverage_commitment','commercial_contract_id','معرّف العقد التجاري','commercial_contract_id'),
  identity('fixed:coverage_commitment','department_id','معرّف القسم','department_id'),
  identity('fixed:coverage_commitment','period','الفترة','period','text'),
  ...([
    ['declared_posts','المناوبات المعلنة'],
    ['declared_seconds','ثوانٍ معلنة'],
    ['employed_heads','عدد العاملين'],
    ['employed_roster_seconds','ثوانٍ لروستر العاملين'],
    ['delivered_seconds','ثوانٍ منفذة'],
    ['ot_covered_seconds','ثوانٍ مغطاة بالإضافي'],
    ['gap_seconds','ثوانٍ لفجوة التغطية'],
  ] as const).map(([key,label]) => f('fixed:coverage_commitment',key,label,'int',{ source: key, measure: true, summable: true })),
  f('fixed:coverage_commitment','coverage_pct','نسبة التغطية','ratio',{ source: 'coverage_pct', measure: true, summable: false }),
  money('fixed:coverage_commitment','gap_value','قيمة فجوة التغطية','gap_value','coverage_commitment_snapshot','gap_value'),
  money('fixed:coverage_commitment','ot_cover_margin','هامش تغطية الإضافي','ot_cover_margin','coverage_commitment_snapshot','ot_cover_margin'),
  f('fixed:coverage_commitment','declaration_ids','معرّفات الإقرارات','text',{ source: 'declaration_ids' }),
  identity('fixed:coverage_commitment','trace_id','معرّف التتبع','trace_id'),
  identity('fixed:coverage_commitment','computed_at','وقت الاحتساب','computed_at','instant'),

  // Fixed advances reconciliation — totals plus the service's unmatched voucher rows.
  identity('fixed:advances_reconciliation','pay_cycle_id','معرّف دورة الأجر','pay_cycle_id'),
  money('fixed:advances_reconciliation','header_vouchered_total','إجمالي السندات','header_vouchered_total','person','ss_registered_wage',false),
  money('fixed:advances_reconciliation','header_withheld_total','إجمالي المستقطع','header_withheld_total','person','ss_registered_wage',false),
  money('fixed:advances_reconciliation','header_gap','فرق الإجمالي','header_gap','person','ss_registered_wage',false),
  identity('fixed:advances_reconciliation','person_id','معرّف الشخص','person_id'),
  identity('fixed:advances_reconciliation','voucher_no','رقم السند','voucher_no'),
  money('fixed:advances_reconciliation','vouchered','المبلغ المسند','vouchered','person','ss_registered_wage'),
  money('fixed:advances_reconciliation','withheld','المبلغ المستقطع','withheld','person','ss_registered_wage'),
  money('fixed:advances_reconciliation','gap','فرق السطر','gap','person','ss_registered_wage'),
  f('fixed:advances_reconciliation','total_row_count','عدد الصفوف','int',{ source: 'total_row_count', measure: true, summable: false }),

  // Fixed opening reconciliation — both stored computations are visible beside the control and explanation.
  identity('fixed:opening_balance_reconciliation','key','مفتاح المطابقة','key'),
  identity('fixed:opening_balance_reconciliation','label_ar','وصف المطابقة','label_ar'),
  identity('fixed:opening_balance_reconciliation','unit','الوحدة','unit','enum'),
  f('fixed:opening_balance_reconciliation','control_value','القيمة المرجعية','decimal',{ source: 'control_value', measure: true, summable: false, visibilityEntity: 'person', visibilityField: 'ss_registered_wage' }),
  f('fixed:opening_balance_reconciliation','system_value','قيمة النظام قبل الترحيل','decimal',{ source: 'system_value', measure: true, summable: false, visibilityEntity: 'person', visibilityField: 'ss_registered_wage' }),
  f('fixed:opening_balance_reconciliation','live_value','القيمة الحية بعد الترحيل','decimal',{ source: 'live_value', measure: true, summable: false, visibilityEntity: 'person', visibilityField: 'ss_registered_wage' }),
  f('fixed:opening_balance_reconciliation','difference','الفرق','decimal',{ source: 'difference', measure: true, summable: false, visibilityEntity: 'person', visibilityField: 'ss_registered_wage' }),
  identity('fixed:opening_balance_reconciliation','status','حالة المطابقة','status','enum'),
  identity('fixed:opening_balance_reconciliation','explanation_note','التفسير','explanation_note'),
  identity('fixed:opening_balance_reconciliation','source_document_key','مفتاح مستند المصدر','source_document_key'),
  identity('fixed:opening_balance_reconciliation','supplied_by','مصدر القيمة المرجعية','supplied_by'),

  // Fixed SS coverage exceptions — mirrors the SS assessment service rows and warning context.
  identity('fixed:ss_coverage_exceptions','person_id','معرّف الشخص','person_id'),
  identity('fixed:ss_coverage_exceptions','year_month','الفترة','year_month','text'),
  identity('fixed:ss_coverage_exceptions','person_name_ar','اسم الموظف','person_name_ar'),
  identity('fixed:ss_coverage_exceptions','master_job_number','رقم الموظف','master_job_number'),
  identity('fixed:ss_coverage_exceptions','employment_types','أنواع التوظيف','employment_types'),
  f('fixed:ss_coverage_exceptions','aggregated_days','الأيام المجمعة','int',{ source: 'aggregated_days', measure: true, summable: true }),
  f('fixed:ss_coverage_exceptions','covered','مشمول','bool',{ source: 'covered' }),
  identity('fixed:ss_coverage_exceptions','coverage_basis','أساس التغطية','coverage_basis','enum'),
  money('fixed:ss_coverage_exceptions','pot','الوعاء','pot','person','ss_registered_wage'),
  money('fixed:ss_coverage_exceptions','employee_share','حصة العامل','employee_share','person','ss_registered_wage'),
  money('fixed:ss_coverage_exceptions','employer_share','حصة الشركة','employer_share','person','ss_registered_wage'),
  identity('fixed:ss_coverage_exceptions','posting_payslip_id','معرّف قسيمة الترحيل','posting_payslip_id'),
  identity('fixed:ss_coverage_exceptions','override_id','معرّف التجاوز','override_id'),
  identity('fixed:ss_coverage_exceptions','trace_id','معرّف التتبع','trace_id'),
  identity('fixed:ss_coverage_exceptions','pot_warning','تحذير الوعاء','pot_warning','enum'),
  identity('fixed:ss_coverage_exceptions','warning_reason_code_id','معرّف سبب التحذير','warning_reason_code_id'),
  identity('fixed:ss_coverage_exceptions','warning_acknowledged_by','المقر بالتحذير','warning_acknowledged_by'),
  identity('fixed:ss_coverage_exceptions','warning_acknowledged_at','وقت الإقرار','warning_acknowledged_at','instant'),
  money('fixed:ss_coverage_exceptions','ceiling_applied','السقف المطبق','ceiling_applied','person','ss_registered_wage',false),
  identity('fixed:ss_coverage_exceptions','payroll_run_id','معرّف تشغيل الرواتب','payroll_run_id'),

  // Fixed hire-date coverage — identity and evidence show which active file still lacks verified provenance.
  identity('fixed:hire_date_coverage','person_id','معرّف الشخص','person_id'),
  identity('fixed:hire_date_coverage','master_job_number','رقم الموظف','master_job_number'),
  identity('fixed:hire_date_coverage','person_name_ar','اسم الموظف','person_name_ar'),
  identity('fixed:hire_date_coverage','status','حالة الموظف','status','enum'),
  identity('fixed:hire_date_coverage','hire_date','تاريخ التعيين','hire_date','date'),
  identity('fixed:hire_date_coverage','plan_status','حالة خطة التحقق','plan_status','enum'),
  identity('fixed:hire_date_coverage','source_ref','مرجع المصدر','source_ref'),
  f('fixed:hire_date_coverage','persons_with_hire_date_plan','عدد الأشخاص بخطة تحقق','int',{ source: 'persons_with_hire_date_plan', measure: true, summable: true }),
  f('fixed:hire_date_coverage','persons_without_hire_date_plan','عدد الأشخاص دون خطة تحقق','int',{ source: 'persons_without_hire_date_plan', measure: true, summable: true }),

  // Fixed EOS — mirrors EosAccrualRow; wage is protected by contract-rate visibility.
  identity('fixed:eos_accrual','id','معرّف الاحتساب','id'),
  identity('fixed:eos_accrual','person_id','معرّف الشخص','person_id'),
  identity('fixed:eos_accrual','person_name_ar','اسم الموظف','person_name_ar'),
  identity('fixed:eos_accrual','master_job_number','رقم الموظف','master_job_number'),
  identity('fixed:eos_accrual','as_of','تاريخ الاحتساب','as_of','date'),
  identity('fixed:eos_accrual','hire_date','تاريخ التعيين','hire_date','date'),
  f('fixed:eos_accrual','service_days','أيام الخدمة','int',{ source: 'service_days', measure: true, summable: false }),
  f('fixed:eos_accrual','service_years','سنوات الخدمة','ratio',{ source: 'service_years', measure: true, summable: false }),
  money('fixed:eos_accrual','last_basic_wage','آخر أجر أساسي','last_basic_wage','employment_contract','pay_rate',false),
  f('fixed:eos_accrual','reason','سبب عدم الاحتساب','enum',{ source: 'reason', enumSource: 'eos_accrual_reason' }),
  identity('fixed:eos_accrual','template_code','رمز القالب','template_code'),
  identity('fixed:eos_accrual','enrolment_date','تاريخ الانتساب','enrolment_date','date'),
  f('fixed:eos_accrual','enrolled_service_share','حصة الخدمة المنتسبة','ratio',{ source: 'enrolled_service_share', measure: true, summable: false }),
  money('fixed:eos_accrual','accrued','المستحق','accrued','employment_contract','pay_rate',false),
  identity('fixed:eos_accrual','trace_id','معرّف التتبع','trace_id'),
  f('fixed:eos_accrual','confirmed','مؤكد','bool',{ source: 'confirmed' }),

  // Fixed audit timeline — actor and entity identifiers support the audited explanation trail.
  identity('fixed:audit_timeline','id','معرّف الحدث','id'),
  identity('fixed:audit_timeline','at','وقت الحدث','at','instant'),
  identity('fixed:audit_timeline','actor_id','معرّف المنفذ','actor_id'),
  identity('fixed:audit_timeline','actor_role','دور المنفذ','actor_role'),
  identity('fixed:audit_timeline','realm','النطاق','realm','enum'),
  identity('fixed:audit_timeline','entity_type','نوع العنصر','entity_type','enum'),
  identity('fixed:audit_timeline','entity_id','معرّف العنصر','entity_id'),
  identity('fixed:audit_timeline','action','الإجراء','action','enum'),
  f('fixed:audit_timeline','before','قبل','text',{ source: 'before' }),
  f('fixed:audit_timeline','after','بعد','text',{ source: 'after' }),
  identity('fixed:audit_timeline','reason','السبب','reason'),
  identity('fixed:audit_timeline','reason_code_id','معرّف السبب','reason_code_id'),
  identity('fixed:audit_timeline','ip','عنوان الشبكة','ip'),
  identity('fixed:audit_timeline','station','المحطة','station'),
  identity('fixed:audit_timeline','request_id','معرّف الطلب','request_id'),

  // Fixed cross-statement duplicate projection — queue rows identify the person and dates under review.
  identity('fixed:cross_statement_duplicates','id','معرّف بند المراجعة','id'),
  identity('fixed:cross_statement_duplicates','kind','نوع البند','kind','enum'),
  identity('fixed:cross_statement_duplicates','severity','الأهمية','severity','enum'),
  identity('fixed:cross_statement_duplicates','subject_ref','مرجع الموضوع','subject_ref','text','person','national_id'),
  identity('fixed:cross_statement_duplicates','subject_key','مفتاح الموضوع','subject_key'),
  identity('fixed:cross_statement_duplicates','person_id','معرّف الشخص','person_id'),
  identity('fixed:cross_statement_duplicates','person_name_ar','اسم الموظف','person_name_ar'),
  identity('fixed:cross_statement_duplicates','job_no','رقم الموظف','job_no'),
  identity('fixed:cross_statement_duplicates','site_id','معرّف الموقع','site_id'),
  identity('fixed:cross_statement_duplicates','department_id','معرّف القسم','department_id'),
  identity('fixed:cross_statement_duplicates','detected_at','وقت الاكتشاف','detected_at','instant'),

  // Fixed payslip statement runner — sample joined layout fields; the layout remains a seed sample pending customer design.
  identity('fixed:payslip_statement','payslip_id','معرّف القسيمة','payslip_id'),
  identity('fixed:payslip_statement','commercial_contract_id','معرّف العقد التجاري','commercial_contract_id'),
  identity('fixed:payslip_statement','person_id','معرّف الشخص','person_id'),
  identity('fixed:payslip_statement','master_job_number','رقم الموظف','master_job_number'),
  identity('fixed:payslip_statement','person_name_ar','اسم الموظف','person_name_ar'),
  identity('fixed:payslip_statement','period_ref','الفترة','period_ref','text'),
  identity('fixed:payslip_statement','payroll_run_id','معرّف تشغيل الرواتب','payroll_run_id'),
  identity('fixed:payslip_statement','version_kind','نوع النسخة','version_kind','enum'),
  identity('fixed:payslip_statement','line_type','نوع السطر','line_type','enum'),
  identity('fixed:payslip_statement','line_label_ar','وصف السطر','line_label_ar'),
  money('fixed:payslip_statement','line_amount','مبلغ السطر','line_amount','employment_contract','pay_rate'),
  money('fixed:payslip_statement','gross','الإجمالي','gross','employment_contract','pay_rate',false),
  money('fixed:payslip_statement','deductions','الاستقطاعات','deductions','employment_contract','pay_rate',false),
  money('fixed:payslip_statement','net','الصافي','net','employment_contract','pay_rate',false),
  f('fixed:payslip_statement','trace_id','معرّف التتبع','text',{ source: 'trace_id' }),

  // Fixed monthly statement slot — only stable keys are seeded until the customer supplies its layout.
  identity('fixed:monthly_statement','person_id','معرّف الشخص','person_id'),
  identity('fixed:monthly_statement','period_ref','الفترة','period_ref','text'),
  identity('fixed:monthly_statement','settlement_id','معرّف التسوية','settlement_id'),
  identity('fixed:monthly_statement','pay_cycle_id','معرّف دورة الدفع','pay_cycle_id'),
]

const ROOTS = [...new Set(fields.map((row) => row.root))].toSorted()
export const P8_READ_MODEL_COLUMNS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  [...SERVED_REPORT_ROOTS].map((root) => [root, [...new Set([
    ...SCOPE_COLUMNS,
    // RP-3 resolves reason_code and the subject/actor names through their own tables after the view query.
    ...fields.filter((row) => row.root === root
      && !(root === 'fixed:exceptions_ledger' && ['reason_code', 'person_name_ar', 'actor_name'].includes(row.key)))
      .map((row) => row.source ?? row.key),
  ])]]),
)

export async function seedSemanticFields(): Promise<void> {
  const pool = ownerPool()
  const roots = new Set(ROOTS)
  const { rows: visibilityRows } = await pool.query<{ entity: string; field: string }>(
    'SELECT DISTINCT entity, field FROM field_visibility',
  )
  const visibilityPairs = new Set(visibilityRows.map(({ entity, field }) => `${entity}.${field}`))
  const protectedKeys = new Set<string>()
  for (const field of fields) {
    if (!roots.has(field.root)) throw new Error(`semantic field ${field.root}.${field.key} has no read model root`)
    // T11 owns service-backed fixed rows: keep their semantic metadata but do not
    // validate them against a view the read-model lane intentionally does not create.
    if (SERVED_REPORT_ROOTS.has(field.root) && !(field.root in P8_READ_MODEL_COLUMNS)) {
      throw new Error(`semantic field ${field.root}.${field.key} has no read-model column contract`)
    }
    const source = field.source ?? field.key
    if (!/^[a-z_][a-z0-9_]*$/.test(source)) throw new Error(`semantic field ${field.root}.${field.key} has an invalid source column`)
    if ((field.visibilityEntity === undefined) !== (field.visibilityField === undefined)) {
      throw new Error(`semantic field ${field.root}.${field.key} has an incomplete visibility binding`)
    }
    if (field.visibilityEntity && field.visibilityField) {
      const pair = `${field.visibilityEntity}.${field.visibilityField}`
      if (!visibilityPairs.has(pair)) throw new Error(`semantic field ${field.root}.${field.key} references unknown visibility pair ${pair}`)
      const reasonKey = `${field.root}.${field.key}`
      if (!EXPOSURE_REASONS[reasonKey]) throw new Error(`semantic field ${reasonKey} is missing its exposure reason`)
      protectedKeys.add(reasonKey)
    }
  }
  const { rows: viewColumns } = await pool.query<{ table_name: string; column_name: string }>(
    `SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name LIKE 'rm_%'
      ORDER BY table_name, ordinal_position`,
  )
  const actualByView = new Map<string, string[]>()
  for (const row of viewColumns) {
    const columns = actualByView.get(row.table_name) ?? []
    columns.push(row.column_name)
    actualByView.set(row.table_name, columns)
  }
  for (const [root, expected] of Object.entries(P8_READ_MODEL_COLUMNS)) {
    const viewName = root.startsWith('fixed:') ? `rm_fixed_${root.slice('fixed:'.length)}` : `rm_${root}`
    const actual = actualByView.get(viewName) ?? []
    if (actual.length !== expected.length || expected.some((column) => !actual.includes(column))) {
      throw new Error(`read-model view ${viewName} does not match P8_READ_MODEL_COLUMNS`)
    }
  }
  for (const reasonKey of Object.keys(EXPOSURE_REASONS)) {
    if (!protectedKeys.has(reasonKey)) throw new Error(`exposure reason ${reasonKey} has no protected semantic field`)
  }
  await pool.query(
    `UPDATE semantic_field SET deprecated_at = now()
      WHERE (root || ':' || key) <> ALL($1::text[])`,
    [fields.map((field) => `${field.root}:${field.key}`)],
  )
  for (const [sortOrder, field] of fields.entries()) {
    const source = field.source ?? field.key
    const measure = field.measure ?? ['money','hours','decimal','ratio'].includes(field.dataType)
    const summable = field.summable ?? (measure && !['ratio','decimal'].includes(field.dataType))
    await pool.query(
      `INSERT INTO semantic_field
         (id,root,key,label_ar,label_en,data_type,measure,summable,source_expr,visibility_entity,visibility_field,scope_kind,enum_source,sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (root,key) DO UPDATE SET
         id = EXCLUDED.id,
         label_ar = EXCLUDED.label_ar,
         label_en = EXCLUDED.label_en,
         data_type = EXCLUDED.data_type,
         measure = EXCLUDED.measure,
         summable = EXCLUDED.summable,
         source_expr = EXCLUDED.source_expr,
         visibility_entity = EXCLUDED.visibility_entity,
         visibility_field = EXCLUDED.visibility_field,
         scope_kind = EXCLUDED.scope_kind,
         enum_source = EXCLUDED.enum_source,
         sort_order = EXCLUDED.sort_order,
         deprecated_at = NULL`,
      [
        seedId('semantic_field', `${field.root}:${field.key}`),
        field.root,
        field.key,
        field.labelAr,
        field.key.replaceAll('_',' '),
        field.dataType,
        measure,
        summable,
        source,
        field.visibilityEntity ?? null,
        field.visibilityField ?? null,
        field.scopeKind ?? null,
        field.dataType === 'enum' ? field.enumSource ?? null : null,
        sortOrder,
      ],
    )
  }
}
