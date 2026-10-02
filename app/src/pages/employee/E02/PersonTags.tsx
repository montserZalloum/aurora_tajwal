import { useState } from 'react'
import { Plus, Tag } from 'lucide-react'
import { usePersonTagMemberships, useTags, type TagMembershipRow } from '../../../api/tags'
import { ApiError } from '../../../api/client'
import { Card, Callout } from '../../../ui/Card'
import { Button } from '../../../ui/Button'
import { Field, Select } from '../../../ui/Field'
import { Code } from '../../../ui/Num'
import { RowCount } from '../../../ui/DataTable'
import { TagMembershipModal } from '../../../ui/TagMembershipModal'
import { messageOf } from '../../../lib/api-errors'

export function PersonTags({ personId, asOf, canRead, canWrite }: {
  personId: string; asOf: string; canRead: boolean; canWrite: boolean
}) {
  const tags = useTags()
  const personTags = (tags.data?.rows ?? []).filter((tag) => tag.applies_to.includes('person'))
  const memberships = usePersonTagMemberships(canRead ? personTags.map((tag) => tag.id) : [], personId, asOf)
  const [action, setAction] = useState<'add' | TagMembershipRow | null>(null)
  const [tagId, setTagId] = useState('')
  const assigned = new Set(memberships.rows.map((row) => row.tag_id))
  const options = personTags.filter((tag) => !tag.retired_at && !assigned.has(tag.id))
  const error = tags.error ?? memberships.error
  const pending = tags.isPending || memberships.isPending
  const incomplete = tags.truncated || memberships.truncated
  const ready = canRead && !pending && !error && !incomplete

  return (
    <Card title="تاغات الموظف" icon={<Tag className="w-3.5 h-3.5" />} refId="spec §1.2 / §2.7">
      <p className="text-[11px] text-slate-600 mb-2">تصنيفات تخص الموظف نفسه، مستقلة عن عقوده. يُحفظ تاريخ السريان والسبب مع كل إسناد أو إنهاء.</p>
      {!canRead ? <p className="text-[11px] text-slate-500">لا تملك صلاحية عرض إسنادات التاغات.</p> : (
        <>
          {error ? <Callout tone="red" title="تعذّر تحميل تاغات الموظف">{error instanceof ApiError ? messageOf(error) : 'تعذّر تحميل الإسنادات. أعد المحاولة لاحقاً.'}</Callout> : null}
          {pending && <p className="text-[11px] text-slate-500">جارٍ تحميل تاغات الموظف…</p>}
          {incomplete && <Callout tone="amber" title="قائمة التاغات غير مكتملة">راجع دليل التاغات قبل تعديل الإسنادات.</Callout>}
          {ready && memberships.rows.length === 0 && <p className="text-[11px] text-slate-500">لا توجد تاغات سارية لهذا الموظف.</p>}
          <div className="space-y-2">
            {memberships.rows.map((member) => (
              <div key={member.id} className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-2">
                <span className="font-semibold">{personTags.find((tag) => tag.id === member.tag_id)?.name_ar ?? '—'}</span>
                <span className="text-[11px] text-slate-500">من <Code>{member.valid_from}</Code>{member.valid_to && <> إلى <Code>{member.valid_to}</Code></>}</span>
                {canWrite && <Button variant="ghost" disabled={!ready} onClick={() => setAction(member)}>إنهاء تاغ الموظف</Button>}
              </div>
            ))}
          </div>
          {ready && <RowCount n={memberships.rows.length} label="تاغ" />}
          {canWrite && <Button variant="secondary" icon={<Plus className="w-3 h-3" />} disabled={!ready || options.length === 0} onClick={() => { setTagId(''); setAction('add') }}>إضافة تاغ للموظف</Button>}
          {ready && canWrite && options.length === 0 && <p className="text-[11px] text-slate-500">لا توجد تاغات إضافية متاحة للموظف. تُعرّف التاغات التي تنطبق على «موظف» من دليل التاغات.</p>}
        </>
      )}
      {action && canRead && canWrite && (
        <TagMembershipModal
          action={action === 'add'
            ? { mode: 'add', tagId: ready ? tagId || undefined : undefined, subject: tagId ? { kind: 'person', ref: personId } : null, defaultFrom: asOf }
            : { mode: 'end', tagId: action.tag_id, memberId: ready ? action.id : undefined }}
          title={action === 'add' ? 'إضافة تاغ للموظف' : `إنهاء تاغ الموظف «${personTags.find((tag) => tag.id === action.tag_id)?.name_ar ?? '—'}»`}
          onClose={() => setAction(null)}
        >
          {action === 'add' && <Field label="تاغ الموظف" required>
            <Select aria-label="تاغ الموظف" value={tagId} onChange={(event) => setTagId(event.target.value)}>
              <option value="">— اختر التاغ —</option>
              {options.map((tag) => <option key={tag.id} value={tag.id}>{tag.name_ar}</option>)}
            </Select>
          </Field>}
        </TagMembershipModal>
      )}
    </Card>
  )
}
