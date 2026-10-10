import { useState } from 'react'
import { History, Upload, UserRound } from 'lucide-react'
import type { PayrollOverrideRow } from '@tajwal/contracts'
import { Card, Callout } from '../../../ui/Card'
import { DataTable, RowCount, type Col } from '../../../ui/DataTable'
import { Pager } from '../../../ui/Pager'
import { Badge } from '../../../ui/Badge'
import { Button } from '../../../ui/Button'
import { Modal } from '../../../ui/Modal'
import { Select } from '../../../ui/Field'
import { Code } from '../../../ui/Num'
import { SearchSelect } from '../../../ui/SearchSelect'
import { PersonPicker } from '../../../ui/PersonPicker'
import { usePerson } from '../../../api/identity'
import type { ReasonCodeRow } from '../../../api/identity'
import { OVERRIDE_PAGE_SIZE } from '../../../api/migration'
import { MIGRATION_KIND_AR, OVERRIDE_STATUS_AR, RULE_KIND_AR } from './vocab'

/**
 * «تجاوزات مرحّلة» (A-24, A-10): the migrated overrides R-16 created. The server filters
 * this list to `migration_id IS NOT NULL` (W3-9); each row's `migration_id` is the handle
 * the second hand's approve names, and the void is the EXISTING phase-5 route.
 */

type MigrationSubject = { person_id?: string; migration?: { kind?: string } }

function migrationKindOf(row: PayrollOverrideRow): string | null {
  const subject = row.subject_ref as MigrationSubject
  return subject.migration?.kind ?? null
}

const RULE_KINDS = ['rest_day_multiplier', 'ph_multiplier', 'ot_rule', 'holiday_allowance']

/**
 * The kinds a single-row migration may create (R-16). A control-total explanation
 * (`MIG-CONTROL-EXPLAINED`) and the posting anchor (`MIG-OPENING-POST`) are not overrides,
 * so they are never offered here (item 10).
 */
const MIGRATE_OVERRIDE_KINDS = ['personal_rate', 'ss_pot', 'hold', 'exempt', 'inflight', 'unexplained'] as const

function PersonCell({ personId }: { personId: string | null }) {
  const person = usePerson(personId ?? undefined)
  if (!personId) return <span className="text-slate-300">—</span>
  return (
    <span className="inline-flex items-center gap-1 text-slate-700">
      <UserRound className="w-3 h-3 text-slate-400" />
      {person.data?.name_ar ?? '…'}
    </span>
  )
}

export function MigratedOverridesPanel({
  open, rows, loading, totalRowCount, page, meId, reasonCodes, canVoid, canApprove, busy, error, onClose, onPage, onApprove, onVoid, onMigrateRow, canMigrate,
}: {
  open: boolean
  rows: PayrollOverrideRow[]
  loading: boolean
  totalRowCount: number
  page: number
  meId: string | null
  reasonCodes: ReasonCodeRow[]
  canVoid: boolean
  canApprove: boolean
  /** `audit.override.migrate` — the route refuses anyone else, so the control is hidden. */
  canMigrate: boolean
  busy: boolean
  error: string | null
  onClose: () => void
  onPage: (page: number) => void
  onApprove: (migrationId: string, reason: string) => void
  onVoid: (id: string, body: { reason_code_id: string; note: string | null }) => void
  onMigrateRow: (input: {
    jobNumber: string
    kind: string
    computedValue: string
    appliedValue: string
    sourceRef: string
    note: string | null
    ruleKind?: string
    parameters?: Record<string, unknown>
    followUp: boolean
    reason: string
  }) => void
}) {
  const [voidTarget, setVoidTarget] = useState<PayrollOverrideRow | null>(null)
  const [voidReasonId, setVoidReasonId] = useState('')
  const [voidNote, setVoidNote] = useState('')
  const [approveTarget, setApproveTarget] = useState<PayrollOverrideRow | null>(null)
  const [approveReason, setApproveReason] = useState('')
  const [migrateOpen, setMigrateOpen] = useState(false)
  const [jobNumber, setJobNumber] = useState('')
  const [migrateKind, setMigrateKind] = useState('unexplained')
  const [computed, setComputed] = useState('')
  const [applied, setApplied] = useState('')
  const [sourceRef, setSourceRef] = useState('')
  const [ruleKind, setRuleKind] = useState('')
  const [params, setParams] = useState<Record<string, string>>({ enabled: 'true' })
  const [followUp, setFollowUp] = useState(false)
  const [migrateReason, setMigrateReason] = useState('')
  const setParam = (key: string, value: string) => setParams((current) => ({ ...current, [key]: value }))

  const cols: Col<PayrollOverrideRow>[] = [
    {
      key: 'person', header: 'الموظف', sticky: true,
      render: (row) => <PersonCell personId={(row.subject_ref as MigrationSubject).person_id ?? null} />,
    },
    {
      key: 'kind', header: 'التجاوز', render: (row) => {
        const kind = migrationKindOf(row)
        return kind
          // The Arabic label is what the operator reads; the code lives only on the test id.
          ? <span className="text-slate-700" data-testid={`e9-override-kind-${kind}`}>{MIGRATION_KIND_AR[kind] ?? kind}</span>
          : <span className="text-slate-300">—</span>
      },
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (row) => <Badge tone={row.status === 'applied' ? 'emerald' : row.status === 'void' ? 'slate' : 'amber'} dot>{OVERRIDE_STATUS_AR[row.status] ?? row.status}</Badge>,
    },
    { key: 'applied', header: 'القيمة المطبَّقة', numeric: true, render: (row) => <Code>{row.applied_value}</Code> },
    {
      key: 'effect', header: 'الأثر المالي', numeric: true,
      render: (row) => row.money_effect ? <Code>{row.money_effect}</Code> : <span className="text-slate-300">—</span>,
    },
    { key: 'proposer', header: 'المُدخِل', render: (row) => <span className="text-[11px] text-slate-500">{row.proposed_by_display_name ?? '—'}</span> },
    { key: 'approver', header: 'المعتمد', render: (row) => <span className="text-[11px] text-slate-500">{row.approved_by_display_name ?? '—'}</span> },
    {
      key: 'actions', header: 'إجراءات', align: 'center',
      render: (row) => {
        // Approve names the MIGRATION id (R-16/W2-1), never the override id, and is the
        // second hand's: the proposer cannot approve their own row.
        const rowApprovable = row.status === 'proposed' && row.proposed_by !== meId && Boolean(row.migration_id)
        return (
          <span className="flex items-center gap-1 justify-center">
            {canApprove && (
              <Button
                variant="ghost"
                disabled={!rowApprovable || busy}
                title={!row.migration_id ? 'صف قديم بلا معرّف ترحيل' : row.proposed_by === meId ? 'لا يعتمد المُدخِل ما أضافه' : 'الاعتماد بيد مستخدم آخر'}
                onClick={() => { setApproveTarget(row); setApproveReason('') }}
              >
                اعتماد
              </Button>
            )}
            {canVoid && (
              <Button variant="danger" disabled={busy || row.status === 'void'} onClick={() => { setVoidTarget(row); setVoidNote(''); setVoidReasonId('') }}>
                إبطال
              </Button>
            )}
          </span>
        )
      },
    },
  ]

  if (!open) return null

  return (
    <Card
      title="تجاوزات مرحّلة"
      icon={<History className="w-3.5 h-3.5" />}
      bodyClass="p-0"
      data-testid="e9-migrated-overrides"
      actions={
        canMigrate ? (
          <Button variant="secondary" icon={<Upload className="w-3.5 h-3.5" />} disabled={busy} onClick={() => setMigrateOpen(true)}>
            ترحيل صف
          </Button>
        ) : undefined
      }
      footer={
        <span className="flex items-center justify-between gap-2">
          <RowCount n={totalRowCount} label="تجاوز مرحّل" />
          <Button variant="ghost" onClick={onClose}>إغلاق اللوحة</Button>
        </span>
      }
    >
      <Callout className="m-3" tone="slate" title="التجاوزات المرحّلة سجلّات ثابتة">
        الصف بلا سبب موثّق لا يُحرَّر: يُبطَل ثم يُرحَّل من جديد بسبب حقيقي. الاعتماد بيد مستخدم آخر.
      </Callout>

      <DataTable
        cols={cols}
        rows={rows}
        rowKey={(row) => row.id}
        rowTestId="e9-override-row"
        empty={loading ? 'جارٍ تحميل التجاوزات…' : 'لا توجد تجاوزات مرحّلة لهذه الشركة.'}
        totalRowCount={totalRowCount}
        countLabel="تجاوز"
        footer
      />

      <div className="m-3 flex justify-start">
        <Pager
          data-testid="e9-override-pager"
          page={page}
          limit={OVERRIDE_PAGE_SIZE}
          totalRowCount={totalRowCount}
          onPage={onPage}
        />
      </div>


      {error && <Callout className="m-3" tone="red" title="تعذّر تنفيذ الإجراء">{error}</Callout>}

      {voidTarget !== null && (
        <div role="dialog" aria-label="إبطال تجاوز">
          <Modal
            open
            onClose={() => setVoidTarget(null)}
            title="إبطال تجاوز مرحّل"
            width="max-w-md"
            footer={
              <>
                <Button variant="ghost" onClick={() => setVoidTarget(null)}>إلغاء</Button>
                <Button
                  variant="danger"
                  disabled={busy || voidReasonId === '' || voidNote.trim().length < 3}
                  onClick={() => { onVoid(voidTarget.id, { reason_code_id: voidReasonId, note: voidNote.trim() }); setVoidTarget(null) }}
                >
                  إبطال
                </Button>
              </>
            }
          >
            <div className="space-y-2">
              <div>
                <label htmlFor="e9-void-reason" className="lbl">السبب</label>
                <Select id="e9-void-reason" value={voidReasonId} onChange={(event) => setVoidReasonId(event.target.value)}>
                  <option value="">— اختر سبباً —</option>
                  {reasonCodes.map((code) => <option key={code.id} value={code.id}>{code.name_ar}</option>)}
                </Select>
              </div>
              <div>
                <label htmlFor="e9-void-note" className="lbl">ملاحظة</label>
                <textarea id="e9-void-note" className="fld resize-y min-h-[60px]" value={voidNote} onChange={(event) => setVoidNote(event.target.value)} />
              </div>
            </div>
          </Modal>
        </div>
      )}

      {approveTarget !== null && (
        <div role="dialog" aria-label="اعتماد ترحيل التجاوز">
          <Modal
            open
            onClose={() => setApproveTarget(null)}
            title="اعتماد ترحيل التجاوز"
            width="max-w-md"
            footer={
              <>
                <Button variant="ghost" onClick={() => setApproveTarget(null)}>إلغاء</Button>
                <Button
                  variant="primary"
                  disabled={busy || approveReason.trim().length < 3 || !approveTarget.migration_id}
                  onClick={() => {
                    if (approveTarget.migration_id) onApprove(approveTarget.migration_id, approveReason.trim())
                    setApproveTarget(null)
                  }}
                >
                  اعتماد
                </Button>
              </>
            }
          >
            <div>
              <label htmlFor="e9-approve-reason" className="lbl">سبب الاعتماد</label>
              <textarea id="e9-approve-reason" className="fld resize-y min-h-[60px]" value={approveReason} onChange={(event) => setApproveReason(event.target.value)} />
            </div>
          </Modal>
        </div>
      )}

      {migrateOpen && (
        <div role="dialog" aria-label="ترحيل صف تجاوز">
          <Modal
            open
            onClose={() => setMigrateOpen(false)}
            title="ترحيل صف تجاوز واحد"
            width="max-w-md"
            footer={
              <>
                <Button variant="ghost" onClick={() => setMigrateOpen(false)}>إلغاء</Button>
                <Button
                  variant="primary"
                  disabled={busy || jobNumber.trim() === '' || computed.trim() === '' || applied.trim() === '' || sourceRef.trim() === '' || migrateReason.trim().length < 3}
                  onClick={() => {
                    const parameters = ruleKind === '' ? undefined : {
                      enabled: params.enabled !== 'false',
                      ...(ruleKind === 'ot_rule'
                        ? { basic_denominator: params.basic_denominator ?? '1.0000', premium_denominator: params.premium_denominator ?? '1.0000' }
                        : ruleKind === 'holiday_allowance'
                          ? { bonus_multiplier: params.bonus_multiplier ?? '1.0000' }
                          : { multiplier: params.multiplier ?? '1.5000' }),
                    }
                    onMigrateRow({
                      jobNumber: jobNumber.trim(),
                      kind: migrateKind,
                      computedValue: computed.trim(),
                      appliedValue: applied.trim(),
                      sourceRef: sourceRef.trim(),
                      note: null,
                      ...(migrateKind === 'personal_rate' && ruleKind !== '' ? { ruleKind, parameters } : {}),
                      followUp: migrateKind === 'personal_rate' && followUp,
                      reason: migrateReason.trim(),
                    })
                    setMigrateOpen(false)
                  }}
                >
                  ترحيل الصف
                </Button>
              </>
            }
          >
            <div className="space-y-2">
              <div>
                <label className="lbl">الموظف</label>
                <PersonPicker value={null} onChange={(person) => setJobNumber(person?.master_job_number ?? '')} />
              </div>
              <div>
                <label htmlFor="e9-migrate-kind" className="lbl">نوع التجاوز</label>
                {/* The migrate route requires the CODE (packages/contracts/src/migration/standing-override.ts:13;
                    overrides.service.ts resolves it in domain 'migration'), so the code is sent — chosen by its Arabic name here. */}
                <SearchSelect
                  data-testid="e9-migrate-kind"
                  value={migrateKind}
                  onChange={setMigrateKind}
                  options={reasonCodes
                    .filter((reason) => (MIGRATE_OVERRIDE_KINDS as readonly string[]).includes(reason.system_key?.replace('migration.', '') ?? ''))
                    .map((reason) => ({ value: reason.system_key!.replace('migration.', ''), label: reason.name_ar }))}
                  aria-label="نوع التجاوز"
                  emptyLabel="اختر النوع"
                />
              </div>
              {migrateKind === 'personal_rate' && (
                <div>
                  <label htmlFor="e9-migrate-rule" className="lbl">نوع القاعدة (اختياري)</label>
                  <Select id="e9-migrate-rule" value={ruleKind} onChange={(event) => { setRuleKind(event.target.value); setParams({ enabled: 'true' }) }}>
                    <option value="">— ليس قاعدة —</option>
                    {RULE_KINDS.map((kind) => <option key={kind} value={kind}>{RULE_KIND_AR[kind] ?? kind}</option>)}
                  </Select>
                </div>
              )}
              {migrateKind === 'personal_rate' && ruleKind !== '' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="e9-migrate-enabled" className="lbl">مُفعَّلة</label>
                    <select id="e9-migrate-enabled" className="fld" value={params.enabled ?? 'true'} onChange={(event) => setParam('enabled', event.target.value)}>
                      <option value="true">نعم</option>
                      <option value="false">لا</option>
                    </select>
                  </div>
                  {ruleKind === 'ot_rule' ? (
                    <>
                      <div>
                        <label htmlFor="e9-migrate-basic" className="lbl">مقام الأساس</label>
                        <input id="e9-migrate-basic" className="fld num" dir="ltr" value={params.basic_denominator ?? '1.0000'} onChange={(event) => setParam('basic_denominator', event.target.value)} />
                      </div>
                      <div>
                        <label htmlFor="e9-migrate-premium" className="lbl">مقام الإضافي</label>
                        <input id="e9-migrate-premium" className="fld num" dir="ltr" value={params.premium_denominator ?? '1.0000'} onChange={(event) => setParam('premium_denominator', event.target.value)} />
                      </div>
                    </>
                  ) : (
                    <div>
                      <label htmlFor="e9-migrate-factor" className="lbl">{ruleKind === 'holiday_allowance' ? 'معامل العلاوة' : 'المعامل'}</label>
                      <input
                        id="e9-migrate-factor"
                        className="fld num"
                        dir="ltr"
                        value={ruleKind === 'holiday_allowance' ? (params.bonus_multiplier ?? '1.0000') : (params.multiplier ?? '1.5000')}
                        onChange={(event) => setParam(ruleKind === 'holiday_allowance' ? 'bonus_multiplier' : 'multiplier', event.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}
              {migrateKind === 'personal_rate' && (
                <label className="flex items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={followUp} onChange={(event) => setFollowUp(event.target.checked)} />
                  يحتاج تعديل عقد (سعر أساس شخصي)
                </label>
              )}
              <div>
                <label htmlFor="e9-migrate-computed" className="lbl">القيمة المحتسبة</label>
                <input id="e9-migrate-computed" className="fld num" dir="ltr" value={computed} onChange={(event) => setComputed(event.target.value)} />
              </div>
              <div>
                <label htmlFor="e9-migrate-applied" className="lbl">القيمة المطبَّقة</label>
                <input id="e9-migrate-applied" className="fld num" dir="ltr" value={applied} onChange={(event) => setApplied(event.target.value)} />
              </div>
              <div>
                <label htmlFor="e9-migrate-source-ref" className="lbl">المرجع (ملف/ورقة/خلية)</label>
                <input id="e9-migrate-source-ref" className="fld" dir="ltr" value={sourceRef} onChange={(event) => setSourceRef(event.target.value)} />
              </div>
              <div>
                <label htmlFor="e9-migrate-reason" className="lbl">سبب الترحيل</label>
                <input id="e9-migrate-reason" className="fld" value={migrateReason} onChange={(event) => setMigrateReason(event.target.value)} />
              </div>
            </div>
          </Modal>
        </div>
      )}
    </Card>
  )
}
