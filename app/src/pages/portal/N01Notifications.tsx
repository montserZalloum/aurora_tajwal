import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Bell, Inbox, TrendingUp, XCircle, Lock, WifiOff, FileWarning, CalendarClock,
  UserCheck, UserX, CalendarX, Wallet, PackageCheck, Mail, CheckCheck, ExternalLink, MailX,
} from 'lucide-react'
import { Page, Control, ControlSelect, EmptyState } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Drawer } from '../../ui/Modal'
import { Segmented } from '../../ui/Tabs'
import { Num } from '../../ui/Num'
import { RowCount } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import {
  NOTIFICATION_ENTITY_TYPE_LABEL_AR,
  type NotificationEntityType,
} from '@tajwal/contracts'
import {
  useNotifications, useMarkRead, useMarkAllRead, NOTIFICATION_KINDS,
  type NotificationKind, type NotificationRow,
} from '../../api/notifications'
import { fmtDateTime } from '../../lib/format'
import type { ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'

/**
 * N-1 — مركز الإشعارات. WIRED (P6-T14). Spec §2.11, §4, §5; requirements §4.11
 * (in-system notifications are the ONLY channel).
 *
 * `useNotifications` (`../../api/notifications.ts`) binds `unread`/`kind` to the
 * server query string — filters are never a local array `.filter()` any more.
 * `total_row_count`/`totals.unread_count` are always the served, WHOLE-set numbers
 * (INV-9), never `rows.length`. Mark read / read all post to the server; the
 * drawer deep-links to the row's own `link`. The demo `NTF-####` fixture and its
 * seven Arabic-string kinds are gone — the eighteen real `NOTIFICATION_KINDS`
 * codes drive the kind filter and every row's badge.
 */

type ReadFilter = 'all' | 'unread' | 'read'

const KIND_META: Record<NotificationKind, { icon: React.ReactNode; tone: Tone; label: string }> = {
  assignment: { icon: <Inbox className="w-4 h-4" />, tone: 'blue', label: 'إسناد بند طابور' },
  escalation: { icon: <TrendingUp className="w-4 h-4" />, tone: 'red', label: 'تصعيد' },
  rejection: { icon: <XCircle className="w-4 h-4" />, tone: 'red', label: 'رفض اعتماد' },
  close_state_change: { icon: <Lock className="w-4 h-4" />, tone: 'purple', label: 'تغيّر حالة إقفال' },
  device_silent: { icon: <WifiOff className="w-4 h-4" />, tone: 'amber', label: 'جهاز صامت' },
  sla_breach: { icon: <FileWarning className="w-4 h-4" />, tone: 'red', label: 'خرق مهلة SLA' },
  reverification_due: { icon: <CalendarClock className="w-4 h-4" />, tone: 'amber', label: 'استحقاق إعادة تحقق' },
  reverification_lapsed: { icon: <UserX className="w-4 h-4" />, tone: 'red', label: 'انقضاء إعادة التحقق' },
  delegation_started: { icon: <UserCheck className="w-4 h-4" />, tone: 'blue', label: 'بدء تفويض' },
  delegation_ended: { icon: <CalendarX className="w-4 h-4" />, tone: 'slate', label: 'انتهاء تفويض' },
  client_approval_pending: { icon: <Wallet className="w-4 h-4" />, tone: 'cyan', label: 'بانتظار اعتماد العميل' },
  batch_completed: { icon: <PackageCheck className="w-4 h-4" />, tone: 'emerald', label: 'اكتمال دفعة اعتماد' },
  approval_changed: { icon: <FileWarning className="w-4 h-4" />, tone: 'amber', label: 'تغيّر كشف بعد إرساله' },
  close_target_alert: { icon: <CalendarClock className="w-4 h-4" />, tone: 'amber', label: 'تنبيه يوم إقفال مستهدف' },
  invitation: { icon: <Mail className="w-4 h-4" />, tone: 'blue', label: 'دعوة' },
  contract_expired: { icon: <FileWarning className="w-4 h-4" />, tone: 'red', label: 'انتهاء عقد تجاري' },
  classification_missing: { icon: <FileWarning className="w-4 h-4" />, tone: 'amber', label: 'تصنيف الشهر غير مكتمل' },
  report_ready: { icon: <FileWarning className="w-4 h-4" />, tone: 'blue', label: 'اكتمل تشغيل التقرير' },
  approval_arrived: { icon: <Inbox className="w-4 h-4" />, tone: 'blue', label: 'وصول كشف للاعتماد' },
}

/**
 * DS-11 / DS-51 — an Arabic notification body carries hard numbers (hours,
 * amounts, job numbers). Split the digit runs out and render them monospace +
 * LTR-isolated so they never re-order inside the RTL flow. Same idiom as the
 * previous prototype's own `withNums` — copied, not imported (CONVENTIONS §1).
 */
function withNums(text: string): React.ReactNode {
  return text.split(/(\d+(?:[.,:/]\d+)*)/g).map((part, i) =>
    /^\d/.test(part) ? <span key={i} className="num">{part}</span> : <span key={i}>{part}</span>,
  )
}

function notificationEntityLabel(entityType: string | null): string {
  if (!entityType || !Object.prototype.hasOwnProperty.call(NOTIFICATION_ENTITY_TYPE_LABEL_AR, entityType)) return '—'
  return NOTIFICATION_ENTITY_TYPE_LABEL_AR[entityType as NotificationEntityType]
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const { page, limit, setPage, resetPage } = usePage()
  const [kindFilter, setKindFilter] = useState<NotificationKind | 'all'>('all')
  const [readFilter, setReadFilter] = useState<ReadFilter>('all')
  const [selected, setSelected] = useState<NotificationRow | null>(null)

  const listQuery = useNotifications({
    unread: readFilter === 'unread' ? true : readFilter === 'read' ? false : undefined,
    kind: kindFilter === 'all' ? undefined : kindFilter,
    page,
    limit,
  })
  const markRead = useMarkRead()
  const markAllRead = useMarkAllRead()

  const data = listQuery.data
  const rows = data?.rows ?? []
  const unreadCount = data?.totals.unread_count ?? 0
  const totalCount = data?.total_row_count ?? 0

  function openItem(row: NotificationRow) {
    setSelected(row)
    if (!row.read_at) markRead.mutate(row.id)
  }

  return (
    <Page
      screen={screen}
      icon={<Bell className="w-4 h-4" />}
      toolbar={
        <>
          <Control label="النوع">
            <ControlSelect value={kindFilter} onChange={(e) => { setKindFilter(e.target.value as NotificationKind | 'all'); resetPage() }}>
              <option value="all">كل الأنواع</option>
              {NOTIFICATION_KINDS.map((k) => (
                <option key={k} value={k}>{KIND_META[k].label}</option>
              ))}
            </ControlSelect>
          </Control>
          <Segmented
            value={readFilter}
            onChange={(v) => { setReadFilter(v as ReadFilter); resetPage() }}
            options={[
              { value: 'all', label: 'الكل' },
              { value: 'unread', label: 'غير مقروء' },
              { value: 'read', label: 'مقروء' },
            ]}
          />
          <Button
            variant="secondary"
            icon={<CheckCheck className="w-3.5 h-3.5" />}
            onClick={() => markAllRead.mutate()}
            // Only refuses once the server has CONFIRMED there is nothing unread — while
            // the read is still in flight (`data === undefined`) the control stays live,
            // so a session that opens straight onto an all-unread inbox is never blocked
            // on a first paint that has not resolved yet.
            disabled={markAllRead.isPending || (data !== undefined && unreadCount === 0)}
          >
            تحديد الكل كمقروء
          </Button>
          <span className="flex items-center gap-1.5 mr-auto text-[11px] text-slate-500">
            <Bell className="w-3.5 h-3.5 text-blue-600" />
            <Num value={unreadCount} kind="int" bold className="text-blue-700" /> غير مقروء من أصل <Num value={totalCount} kind="int" />
          </span>
        </>
      }
    >
      <Callout className="shrink-0" tone="blue" icon={<MailX className="w-3.5 h-3.5" />} title="القناة الوحيدة داخل النظام">
        الإشعارات هنا هي القناة الوحيدة لتبليغ المستخدمين — لا يعتمد النظام على البريد الإلكتروني بأي شكل. ما لم يظهر هنا لم يصل، وما وصل هنا وصل مرة واحدة فقط.
      </Callout>

      {listQuery.isError ? (
        <Callout tone="red">{listQuery.error.messageAr || listQuery.error.messageEn}</Callout>
      ) : (
        <Card
          title="مركز الإشعارات" icon={<Bell className="w-3.5 h-3.5" />}
          bodyClass="p-0" className="min-h-0 flex-1"
          footer={(
            <div className="flex items-center justify-between gap-3">
              <RowCount n={totalCount} label="إشعار" />
              <Pager page={page} limit={limit} totalRowCount={totalCount} onPage={setPage} />
            </div>
          )}
        >
          <div className="overflow-y-auto h-full">
            {!data ? (
              <EmptyState icon={<Bell className="w-5 h-5" />} title="جارٍ التحميل…" />
            ) : rows.length === 0 ? (
              <EmptyState icon={<Bell className="w-5 h-5" />} title="لا توجد إشعارات مطابقة" hint="جرّب تغيير الفلاتر أعلاه" />
            ) : (
              rows.map((n) => {
                const meta = KIND_META[n.kind]
                return (
                  <button
                    key={n.id}
                    data-testid="n1-notification-row"
                    data-row-key={n.id}
                    onClick={() => openItem(n)}
                    className={`w-full text-right flex items-start gap-2.5 px-3 py-2.5 border-b border-slate-100 transition hover:bg-slate-50 ${!n.read_at ? 'bg-blue-50/40' : ''}`}
                  >
                    <span className="shrink-0 w-8 h-8 rounded border flex items-center justify-center bg-slate-50 text-slate-600 border-slate-200">
                      {meta.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 flex-wrap">
                        <span className={n.read_at ? 'text-xs font-semibold text-slate-700' : 'text-xs font-bold text-slate-900'}>
                          {withNums(n.title_ar)}
                        </span>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {!n.read_at && <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0" />}
                      </span>
                      <span className="block text-[11px] text-slate-500 mt-0.5 line-clamp-1">{withNums(n.body_ar)}</span>
                      <span className="flex items-center gap-2 mt-1 text-[10px] text-slate-400">
                        <span className="num">{fmtDateTime(n.created_at)}</span>
                      </span>
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </Card>
      )}

      <Drawer
        open={!!selected}
        onClose={() => setSelected(null)}
        title={selected ? withNums(selected.title_ar) : ''}
        icon={selected ? KIND_META[selected.kind].icon : undefined}
        footer={
          selected?.link ? (
            // An in-app path (starting with `/`) is a route, not a document: a bare
            // `<a href>` would make the browser do a full page load and throw away
            // the SPA session, so it goes through react-router. Anything absolute
            // (a provider's URL) keeps the plain anchor.
            selected.link.startsWith('/') ? (
              <Link
                to={selected.link}
                data-link={selected.link}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" /> الانتقال إلى المرجع
              </Link>
            ) : (
              <a
                href={selected.link}
                data-link={selected.link}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" /> الانتقال إلى المرجع
              </a>
            )
          ) : (
            <Button variant="secondary" onClick={() => setSelected(null)}>إغلاق</Button>
          )
        }
      >
        {selected && (
          <>
            <div className="flex items-center gap-2">
              <Badge tone={KIND_META[selected.kind].tone}>{KIND_META[selected.kind].label}</Badge>
              <span className="num text-[10px] text-slate-400">{fmtDateTime(selected.created_at)}</span>
              {selected.read_at && <Badge tone="slate">مقروء</Badge>}
            </div>
            {selected.entity_type && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>الكيان</span>
                <span className="font-semibold text-slate-700">{notificationEntityLabel(selected.entity_type)}</span>
              </div>
            )}
            <p data-testid="n1-notification-detail-body" className="text-xs text-slate-700 leading-relaxed">{withNums(selected.body_ar)}</p>
          </>
        )}
      </Drawer>
    </Page>
  )
}
