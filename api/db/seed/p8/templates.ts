import { appPool } from '../../../src/platform/db/pool.js'
import { reportDefinitionSchema } from '@tajwal/contracts'
import { userAccountId } from '../p1/keys.js'
import { seedId } from '../ids.js'

const FIXED_TEMPLATES = [
  ['profitability','تحليل الربحية','unreviewed'],
  ['roster_variance','انحراف الروستر','unreviewed'],
  ['special_period_gap','فجوة الفترة الخاصة','unreviewed'],
  ['exceptions_ledger','سجل الاستثناءات','reviewed'],
  ['ss_coverage_exceptions','استثناءات تغطية الضمان','reviewed'],
  ['advances_reconciliation','مطابقة السلف','reviewed'],
  ['opening_balance_reconciliation','مطابقة الأرصدة الافتتاحية','reviewed'],
  ['cleaning_report','تقرير تنظيف الاستيراد','reviewed'],
  ['cross_statement_duplicates','تكرار كشوف الرواتب','reviewed'],
  ['payroll_version_diff','فروقات إصدارات الرواتب','reviewed'],
  ['coverage_commitment','الالتزام بالتغطية','unreviewed'],
  ['hire_date_coverage','تغطية تواريخ التعيين','reviewed'],
  ['eos_accrual','مخصص نهاية الخدمة','reviewed'],
  ['payslip_statement','كشف الراتب للعميل','awaiting_customer_layout'],
  ['audit_timeline','التسلسل الزمني للتدقيق','reviewed'],
  ['monthly_statement','الكشف الشهري للعميل','awaiting_customer_layout'],
] as const

const EMPTY_DEFINITION = reportDefinitionSchema.parse({ columns: [], filters: null, group_by: [], totals: [], sort: [], params: [] })
const BUILDER_DEFINITIONS = {
  exceptions_ledger: reportDefinitionSchema.parse({
    columns: ['id','override_id','kind','at','actor_id','person_id','site_id','subject_ref','computed_value','applied_value','delta','reason_code_id','note'],
    filters: null, group_by: [], totals: [], sort: [], params: [],
  }),
  ss_coverage_exceptions: reportDefinitionSchema.parse({
    columns: ['person_id','year_month','person_name_ar','master_job_number','employment_types','aggregated_days','covered','coverage_basis','pot','employee_share','employer_share','posting_payslip_id','override_id','trace_id','pot_warning','warning_reason_code_id','warning_acknowledged_by','warning_acknowledged_at','ceiling_applied','payroll_run_id'],
    filters: null, group_by: [], totals: ['pot','employee_share','employer_share'], sort: [], params: [],
  }),
  hire_date_coverage: reportDefinitionSchema.parse({
    columns: ['person_id','master_job_number','person_name_ar','status','hire_date','plan_status','source_ref','persons_with_hire_date_plan','persons_without_hire_date_plan'],
    filters: null, group_by: [], totals: ['persons_with_hire_date_plan','persons_without_hire_date_plan'], sort: [], params: [],
  }),
  cross_statement_duplicates: reportDefinitionSchema.parse({
    columns: ['id','kind','severity','subject_ref','subject_key','person_id','person_name_ar','job_no','site_id','department_id','detected_at'],
    filters: null, group_by: [], totals: [], sort: [], params: [],
  }),
  // T17: the report reads the reconciliation control rows; the raw metric `key` is internal
  // jargon, so the printed columns name the Arabic label and the values only (screen law).
  opening_balance_reconciliation: reportDefinitionSchema.parse({
    columns: ['label_ar','unit','control_value','system_value','live_value','difference','status','explanation_note','source_document_key','supplied_by'],
    filters: null, group_by: [], totals: [], sort: [], params: [],
  }),
  payslip_statement: reportDefinitionSchema.parse({
    columns: ['commercial_contract_id','payslip_id','person_id','master_job_number','person_name_ar','period_ref','payroll_run_id','version_kind','line_type','line_label_ar','line_amount','gross','deductions','net','trace_id'],
    filters: null, group_by: [], totals: ['line_amount'],
    sort: [{ field: 'commercial_contract_id', dir: 'asc' }, { field: 'master_job_number', dir: 'asc' }], params: [],
  }),
  monthly_statement: reportDefinitionSchema.parse({
    columns: ['person_id','period_ref','settlement_id','pay_cycle_id'],
    filters: null, group_by: [], totals: [], sort: [], params: [],
  }),
} as const
// T17: the statement rows carry no commercial-contract id or name, so the column rendered «—»
// for every line. A blank identifier is noise; the layout asks only for the fields the rows carry.
const SAMPLE_PAYSLIP_LAYOUT = {
  page: 'A4',
  orientation: 'portrait',
  title_ar: 'كشف راتب تجريبي',
  columns: ['master_job_number','person_name_ar','period_ref','line_label_ar','line_amount'],
  totals: ['gross','deductions','net'],
}
const AUTHORED = [
  {
    id: 'TPL-001', key: 'tpl_001', root: 'profitability', name: 'تحليل ربحية العقد',
    definition: { columns: ['site','client','revenue','cost','margin'], filters: null, group_by: ['client'], totals: ['revenue','cost','margin'], sort: [], params: [] },
  },
  {
    id: 'TPL-002', key: 'tpl_002', root: 'classified_day', name: 'استقطاعات الضمان الاجتماعي',
    definition: { columns: ['job_no','name','site','insurance_wage','ss_employee','ss_employer'], filters: { field: 'ss_enrolled', op: 'eq', value: true }, group_by: ['site'], totals: ['ss_employee','ss_employer'], sort: [], params: [] },
  },
  {
    id: 'TPL-003', key: 'tpl_003', root: 'attendance_day', name: 'ساعات الدوام حسب الموقع',
    definition: { columns: ['site','department','basic_hours','ot_hours','rest_hours'], filters: null, group_by: ['site','department'], totals: ['basic_hours','ot_hours'], sort: [], params: [] },
  },
  {
    id: 'TPL-004', key: 'tpl_004', root: 'payslip', name: 'الموظفون الموقوفون للصرف',
    definition: { columns: ['job_no','name','site','net','advance_balance'], filters: { field: 'held', op: 'eq', value: true }, group_by: [], totals: ['net'], sort: [], params: [] },
  },
] as const

export async function seedReportTemplates(ownerId = userAccountId('U-152')): Promise<void> {
  const pool = appPool()
  for (const [key, nameAr, reviewState] of FIXED_TEMPLATES) {
    const definition = key in BUILDER_DEFINITIONS
      ? BUILDER_DEFINITIONS[key as keyof typeof BUILDER_DEFINITIONS]
      : EMPTY_DEFINITION
    const layout = key === 'payslip_statement' ? SAMPLE_PAYSLIP_LAYOUT : null
    await pool.query(
      `INSERT INTO report_template
         (id,legal_entity_id,key,name_ar,kind,root,definition,layout,version,status,owner_id,created_at,published_at,review_state)
       VALUES ($1,default_legal_entity_id(),$2,$3,'fixed',$4,$5::jsonb,$6::jsonb,1,'published',$7,'2026-09-01T00:00:00Z','2026-09-01T00:00:00Z',$8)
       ON CONFLICT (id) DO UPDATE SET definition = EXCLUDED.definition, layout = EXCLUDED.layout`,
      [seedId('report_template', `fixed:${key}:1`), key, nameAr, `fixed:${key}`, JSON.stringify(definition), layout === null ? null : JSON.stringify(layout), ownerId, reviewState],
    )
  }
  for (const template of AUTHORED) {
    await pool.query(
      `INSERT INTO report_template
         (id,legal_entity_id,key,name_ar,kind,root,definition,version,status,owner_id,created_at,published_at,review_state)
       VALUES ($1,default_legal_entity_id(),$2,$3,'authored',$4,$5::jsonb,1,'published',$6,'2026-09-01T00:00:00Z','2026-09-01T00:00:00Z','reviewed')
       ON CONFLICT (id) DO NOTHING`,
      [template.id, template.key, template.name, template.root, JSON.stringify(reportDefinitionSchema.parse(template.definition)), ownerId],
    )
  }
}
