import { AlertTriangle, FileCheck2, Search } from 'lucide-react'
import { Link } from 'react-router-dom'
import { TESTIDS } from '../../../testids'
import {
  Hours,
  OT_POLICY_MODE_LABEL_AR,
  type OtPolicyMode,
  type ReviewQueueItemRow,
} from '@tajwal/contracts'
import { Card, Callout } from '../../../ui/Card'
import { Badge } from '../../../ui/Badge'
import { Stat } from '../../../ui/Field'
import { Num, Code } from '../../../ui/Num'

/**
 * T-7's `unauthorised_overtime` payload (phase-4 spec §2.4, §5; FR-ATT-6, INV-21).
 *
 * The item is raised when the third pass finds overtime its authorisation cover did
 * not pay for. It shows the hours (integer seconds rendered through `<Num
 * kind="hours">`), the scope the cover search used, the policy that came out, and —
 * when they apply — the `not_required` / gate-off explanatory notes. Its action is
 * NOT a decision on the item: the reviewer grants a retroactive authorisation on
 * A-17, and the next run reclassifies and closes the item (`trigger_kind =
 * authorisation_change`). Hence a link, not a mutation.
 *
 * The evidence shape is open (`queue.ts:241`) and both spellings of the authorisation
 * id exist in the tree (the runner writes `authorization_id`; the authored fixtures
 * write `authorisation_id`), so the reader accepts either and draws nothing it does
 * not have.
 */

/** A-17's route, matching `nav/screens.ts`'s `path` for the authorisations screen. */
const A17_PATH = '/admin/ot-authorisations'

const COVER_LABEL_AR: Record<string, string> = {
  person: 'بحث بمرشّح الشخص',
  contract: 'بحث بمرشّح العقد',
  department: 'بحث بمرشّح القسم',
  department_period: 'بحث بمرشّح القسم والفترة',
  package: 'بحث بمرشّح الحزمة',
}

const POLICY_NOTE_AR: Record<string, string> = {
  gate_off_before_effective_date:
    'بوابة التفويض غير فعّالة قبل تاريخ السريان — الساعات مُرخَّصة بالكامل (PD-13).',
  pre_gate_date: 'تاريخ السجل يسبق سريان البوابة — الساعات مُرخَّصة بالكامل (PD-13).',
  department_not_required: 'القسم لا يتطلب تفويضاً؛ سُجّل الخيار في ملخّص التشغيل.',
  no_authorisation: 'لا يوجد تفويض سارٍ يغطي هذه الساعات — يلزم تفويض بأثر رجعي.',
  ceiling_exhausted: 'استُنفد سقف التفويض قبل هذه الساعات.',
  below_threshold: 'داخل الحد المجاني قبل استهلاك سقف التفويض.',
  contract_not_eligible: 'العقد غير مؤهّل للإضافي.',
}

function readNumber(evidence: ReviewQueueItemRow['evidence'], key: string): number | null {
  const value = evidence[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readString(evidence: ReviewQueueItemRow['evidence'], key: string): string | null {
  const value = evidence[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

function coverLabel(value: string | null): string {
  if (!value || !Object.prototype.hasOwnProperty.call(COVER_LABEL_AR, value)) return '—'
  return COVER_LABEL_AR[value as keyof typeof COVER_LABEL_AR]
}

function policyLabel(value: string | null): string {
  if (!value || !Object.prototype.hasOwnProperty.call(OT_POLICY_MODE_LABEL_AR, value)) return '—'
  return OT_POLICY_MODE_LABEL_AR[value as OtPolicyMode]
}

/** Seconds → the one-decimal hours string the exact-decimal walk produces. */
function hoursText(seconds: number): string {
  return Hours.fromSeconds(seconds).toDecimalHours().toDecimalPlaces(1).toString()
}

export default function UnauthorisedOvertime({ item }: { item: ReviewQueueItemRow }) {
  const evidence = item.evidence

  const unauthorisedSeconds = readNumber(evidence, 'unauthorised_seconds')
  const overtimeSeconds = readNumber(evidence, 'overtime_seconds')
  const authorisedSeconds = readNumber(evidence, 'authorised_seconds')
  const coverSearched = readString(evidence, 'cover_searched')
  const policy = readString(evidence, 'policy')
  const policyNote = readString(evidence, 'policy_note')
  const authorisationId =
    readString(evidence, 'authorisation_id') ?? readString(evidence, 'authorization_id')

  const policyNoteText = policyNote ? (POLICY_NOTE_AR[policyNote] ?? null) : null

  return (
    <Card title="عمل إضافي غير مفوَّض" icon={<FileCheck2 className="w-3.5 h-3.5" />} refId="FR-ATT-6 · INV-21">
      <div data-testid={TESTIDS.t7.unauthorisedOvertime} className="space-y-2">
        <div className="grid grid-cols-3 gap-2">
          <Stat
            label="ساعات غير مفوَّضة"
            value={
              unauthorisedSeconds === null ? (
                <span className="text-slate-300">—</span>
              ) : (
                <Num kind="hours" value={hoursText(unauthorisedSeconds)} tone="bad" bold />
              )
            }
          />
          <Stat
            label="إجمالي الإضافي"
            value={
              overtimeSeconds === null ? (
                <span className="text-slate-300">—</span>
              ) : (
                <Num kind="hours" value={hoursText(overtimeSeconds)} />
              )
            }
          />
          <Stat
            label="مفوَّض"
            value={
              authorisedSeconds === null ? (
                <span className="text-slate-300">—</span>
              ) : (
                <Num kind="hours" value={hoursText(authorisedSeconds)} tone="good" />
              )
            }
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-600">
          <span className="flex items-center gap-1">
            <Search className="w-3 h-3 text-slate-400" />
            نطاق البحث عن التفويض:
          </span>
          <Badge tone="slate" mono>
            {coverLabel(coverSearched)}
          </Badge>
        </div>

        <p className="text-[11px] text-slate-700">
          سياسة التفويض المطبَّقة:{' '}
          <strong>{policyLabel(policy)}</strong>
        </p>

        {policyNoteText && (
          <Callout tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" />}>
            {policyNoteText}
          </Callout>
        )}

        {authorisationId && (
          <p className="text-[10px] text-slate-500">
            التفويض المطبَّق: <Code>معرّف التفويض: {authorisationId}</Code>
          </p>
        )}

        <div className="border-t border-slate-100 pt-2">
          <Link
            to={A17_PATH}
            data-testid={TESTIDS.t7.a17Link}
            className="inline-flex items-center gap-1.5 text-[11px] font-bold text-blue-600 hover:underline"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            منح تفويض بأثر رجعي — A-17
          </Link>
          <p className="text-[10px] text-slate-400 mt-1">
            بعد التفويض تُعاد التصنيفات ويُغلق البند في التشغيل التالي.
          </p>
        </div>
      </div>
    </Card>
  )
}
