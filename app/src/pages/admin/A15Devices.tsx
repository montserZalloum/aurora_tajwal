import { useState } from 'react'
import { ScanLine, Plus, Radio, ShieldQuestion, CheckCircle2, UserCheck2, XCircle } from 'lucide-react'
import { Page } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Badge, type Tone } from '../../ui/Badge'
import { Num, Code } from '../../ui/Num'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { Tabs } from '../../ui/Tabs'
import { Field, Input, Select, Textarea } from '../../ui/Field'
import type { ScreenDef } from '../../nav/screens'
import { fmtDate } from '../../lib/format'
import { refusalOf } from '../../lib/api-errors'
import { useFlash } from '../../lib/use-flash'
import { useCreateDevice, useDeviceBadges, useDeviceHealth, useDevices, useRetireDevice, type DeviceBadgeRow, type DeviceRow } from '../../api/devices'
import { OPTION_PAGE, usePage } from '../../api/query-plumbing'
import { usePersons, useUnresolvedBadges } from '../../api/identity'
import { useSites } from '../../api/org'
import type { BadgeSource, DeviceConnection } from '@tajwal/contracts'

/**
 * A-15 «أجهزة البصمة والتسجيل» — the device registry, wired to `GET /devices`
 * (P3-T18). The screen ADMINISTERS the registry; T-12 owns device HEALTH
 * (`GET /devices/health`), which is why no «سليم/تحذير/صامت» verdict renders
 * here: `DeviceRow` carries no health field, only the registry facts —
 * `has_credentials` and `retired_at` — and those are rendered as what they are.
 *
 * Two rules this screen exists to keep:
 *
 *   THE SERIAL IS THE JOIN (device.ts:20-27). Creating a device binds its serial
 *   to a site, and the body goes out under the contract's own snake_case names
 *   (`createDeviceSchema` is a strictObject — `site_id`, never `siteId`).
 *
 *   RETIREMENT, NEVER DELETION (INV-10). The app role has no DELETE grant on
 *   `device`; `POST /devices/{id}/retire` with a mandatory reason is the only
 *   way out, and a retired row stays visible — its punches remain evidence.
 *
 *   EVERY SITE ON THIS SCREEN IS THE SERVER'S. The filter, the create dialog's
 *   picker, the row chip's colour and the by-site health card all read
 *   `GET /sites` through `useSites`. They read `packages/seed-data`'s `SITES`
 *   until 22 Sep, and that was wrong twice over: the seed list is frozen at the
 *   prototype's eight, so a site opened since (CL-08 «مصنع النور») could not be
 *   chosen at all; and its ids are the prototype's own ('CEM', 'JPMC'), not the
 *   ids `site.id` actually holds — so picking any option sent `?site=CEM`,
 *   which `list.ts`'s `d.site_id = $1` matched against nothing, and the create
 *   dialog posted a `site_id` the FK to `site(id)` would have refused.
 *
 *   THE ENROLLED BADGES ARE THE REGISTRY'S OWN, NOT THE SEED'S. «البطاقات
 *   المسجّلة», «عدد البطاقات» and the «بطاقات مسجّلة» KPI all read
 *   `GET /devices/badges` (`useDeviceBadges`), one call answering all three —
 *   `rows` for the selected device, `totals` for the estate (INV-9). They read
 *   `packages/seed-data`'s `EMPLOYEES` until 22 Sep, matched to devices by
 *   SERIAL, so they showed real-looking people who had no relationship to the
 *   registry on screen: the backend seed happens to reuse the prototype's
 *   serials, which made the coincidence look like a wiring.
 *
 *   ONE DEVICE'S BADGES ARE A DIALOG, NOT A STANDING PANEL (24 Sep). Clicking a registry
 *   row opens «البطاقات المسجّلة على …» with the retire action beside them; the registry
 *   and the unresolved-badge list share one area behind two tabs.
 *
 * The unresolved-badge panel reads phase 1's landed
 * `GET /identity/unresolved-badges` through `useUnresolvedBadges`; the mapping
 * mechanics themselves belong to E-4 (`e04.spec.tsx`), so the panel's assign
 * action points there rather than re-implementing them. Its candidate list is
 * the register (`GET /persons`), narrowed to the sighting's own site.
 */

const BADGE_SOURCE_AR: Record<BadgeSource, string> = {
  device: 'الجهاز نفسه',
  hr_system: 'نظام الموارد البشرية',
  manual_upload: 'رفع يدوي',
}
const SOURCE_TONE: Record<BadgeSource, Tone> = { device: 'blue', hr_system: 'purple', manual_upload: 'amber' }
/** `SiteRow.tone` is a free string the server stores (`org.ts:363`) and only the nine
 *  `Badge` tones render — A-02 narrows it the same way, locally (`A02Sites.tsx:51`). */
const SITE_TONES: Tone[] = ['slate', 'blue', 'emerald', 'red', 'amber', 'purple', 'orange', 'cyan', 'pink']
const toneOf = (tone: string | null | undefined): Tone =>
  SITE_TONES.includes((tone ?? '') as Tone) ? ((tone ?? 'slate') as Tone) : 'slate'

const CONN_AR: Record<DeviceConnection, string> = {
  pull: 'سحب آلي',
  export_file: 'ملف تصدير',
  client_device: 'جهاز العميل',
  none: 'بلا اتصال',
}

type FormState = { serial: string; name: string; model: string; siteId: string; location: string; source: BadgeSource; poll: number }
const EMPTY_FORM: FormState = { serial: '', name: '', model: '', siteId: '', location: '', source: 'device', poll: 15 }

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [siteFilter, setSiteFilter] = useState<string>('')
  const [connectionFilter, setConnectionFilter] = useState<DeviceConnection | ''>('')
  const [includeRetired, setIncludeRetired] = useState(false)
  const [selectedSerial, setSelectedSerial] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [badgesOpen, setBadgesOpen] = useState(false)
  const [tab, setTab] = useState<'devices' | 'unresolved'>('devices')
  const [retireOpen, setRetireOpen] = useState(false)
  const [retireReason, setRetireReason] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<Record<string, string>>({})

  const { page, limit, setPage, resetPage } = usePage()
  const devicesQuery = useDevices({
    page,
    limit,
    site: siteFilter || undefined,
    connection: connectionFilter || undefined,
    includeRetired,
  })
  const healthQuery = useDeviceHealth({
    page: 1,
    limit: 500,
    site: siteFilter || undefined,
  })
  // The site catalogue is `GET /sites`, never `packages/seed-data`'s frozen eight: a site
  // opened after the prototype was written has no seed row, and — worse — the seed ids
  // ('CEM', 'JPMC') are not the ids the server stores, so every option built from them
  // filtered `d.site_id = 'CEM'` to nothing and posted a `site_id` no FK could accept.
  const sitesQuery = useSites(OPTION_PAGE)
  const sites = sitesQuery.data?.rows ?? []
  const siteOf = (id: string) => sites.find((s) => s.id === id)
  // One register read for the whole panel: a per-sighting `usePersons({ site })` would be a
  // hook inside `sightings.map`. `PersonListRow.sites` (identity.ts:661) is every site the
  // person holds a live contract at, which is exactly the candidate question asked here.
  const personsQuery = usePersons(OPTION_PAGE)
  const persons = personsQuery.data?.rows ?? []
  const unresolvedQuery = useUnresolvedBadges(undefined, 'open')
  const createDevice = useCreateDevice()
  const retireDevice = useRetireDevice()

  const rows = [...(devicesQuery.data?.rows ?? [])]
  const totals = devicesQuery.data?.totals
  const healthTotals = healthQuery.data?.totals
  const healthBySite = Object.entries(healthTotals?.by_site ?? {})
  const sightings = unresolvedQuery.data?.rows ?? []
  const unresolvedCount = unresolvedQuery.data?.total_row_count ?? 0
  const selected = rows.find((r) => r.serial === selectedSerial)
  // The estate's badge TOTALS only — `limit: 1`, no device. `totals` span the site-narrowed
  // estate whatever `device` or the page says (INV-9), so the «عدد البطاقات» column and the
  // KPI read from this reply; the rows of one device are `DeviceBadgesDialog`'s own paged
  // read, sent only while that dialog is open.
  const badgeTotalsQuery = useDeviceBadges({ site: siteFilter || undefined, page: 1, limit: 1 })
  const badgeTotals = badgeTotalsQuery.data?.totals

  const { message: confirm, flash } = useFlash()

  // The catalogue may still be in flight when the dialog opens, so the selected site is
  // «what the operator picked, else the first the server sent» — the same shape T-5 uses
  // for its own device/site pickers (`T05ImportConsole.tsx:203`).
  const formSiteId = form.siteId || sites[0]?.id || ''

  function submitDevice() {
    if (!form.serial.trim() || !form.model.trim() || !form.location.trim() || !formSiteId) return
    setNotice(null)
    // `createDeviceSchema` in full, snake_case (R-24/PD-159): every field the
    // strictObject knows, nothing the form happened to call it locally. `name`
    // is required by the schema and falls back to the physical location when the
    // operator left it blank — a device named after where it stands.
    createDevice.mutate(
      {
        serial: form.serial.trim().toUpperCase(),
        name: form.name.trim() || form.location.trim(),
        model: form.model.trim(),
        site_id: formSiteId,
        location: form.location.trim(),
        badge_source: form.source,
        connection: 'pull',
        ip: null,
        poll_minutes: form.poll,
        has_credentials: false,
        notes: null,
      },
      {
        onSuccess: (created) => {
          setModalOpen(false)
          setForm(EMPTY_FORM)
          setSelectedSerial(created.serial)
          flash(`تمت إضافة الجهاز ${created.name} — الرقم التسلسلي ${created.serial} — وربطه بموقع ${created.site_name_ar}`)
        },
        onError: (error) => setNotice(refusalOf(error)),
      },
    )
  }

  function confirmRetire() {
    if (!selected || retireReason.trim().length < 3) return
    setNotice(null)
    retireDevice.mutate(
      { id: selected.id, body: { reason: retireReason.trim(), retired_at: null } },
      {
        onSuccess: () => {
          setRetireOpen(false)
          setRetireReason('')
          flash(`أُوقف الجهاز ${selected.name} — الرقم التسلسلي ${selected.serial} — يبقى في السجل وبصماته تحلّل كما كانت`)
        },
        onError: (error) => setNotice(refusalOf(error)),
      },
    )
  }

  const cols: Col<DeviceRow>[] = [
    {
      // The registry's own facts, never a health verdict: retired is a state the
      // row carries; credentials are a fact the row carries. «سليم» is T-12's.
      key: 'state', header: 'الحالة', width: '130px',
      render: (r) => r.retired_at
        ? <Badge tone="slate">متقاعد منذ <Code>{fmtDate(r.retired_at)}</Code></Badge>
        : r.connection === 'pull'
          ? r.has_credentials
            ? <Badge tone="emerald" dot>بيانات الاعتماد متوفرة</Badge>
            : <Badge tone="amber" dot>بلا بيانات اعتماد</Badge>
          : <Badge tone="slate">{CONN_AR[r.connection]}</Badge>,
    },
    {
      key: 'device', header: 'الجهاز', sticky: true, width: '190px',
      render: (r) => (<div><div className="font-bold text-slate-800">{r.name}</div><div className="text-[10px] text-slate-500"><Code>الرقم التسلسلي: {r.serial}</Code>{r.model ? ` — ${r.model}` : ''}</div></div>),
    },
    { key: 'site', header: 'الموقع', render: (r) => <Badge tone={toneOf(siteOf(r.site_id)?.tone)}>{r.site_name_ar}</Badge> },
    { key: 'loc', header: 'الموضع الفعلي', render: (r) => <span className="text-slate-600">{r.location ?? '—'}</span> },
    { key: 'enrolled', header: 'تاريخ التسجيل', render: (r) => <Code>{fmtDate(r.enrolled_at)}</Code> },
    { key: 'source', header: 'مصدر إسناد البطاقة', sub: 'FR-ATT-10', render: (r) => <Badge tone={SOURCE_TONE[r.badge_source]}>{BADGE_SOURCE_AR[r.badge_source]}</Badge> },
    { key: 'poll', header: 'جدولة السحب', numeric: true, render: (r) => (r.connection === 'pull' ? <Num value={r.poll_minutes} kind="int" suffix=" د" /> : <span className="text-slate-400">—</span>) },
    {
      key: 'conn', header: 'الاتصال',
      render: (r) => (<span className="inline-flex items-center gap-1 text-slate-600"><Radio className="w-3 h-3" /><span className="text-[11px] font-semibold">{CONN_AR[r.connection]}</span><Code className="text-[10px] text-slate-400">{r.ip ?? '—'}</Code></span>),
    },
    // INV-9: `by_device_serial` counts over the site-narrowed estate, so this is the whole
    // truth for the row and not a count of whatever the panel happens to have fetched. A
    // serial with no enrolled badge is absent from the map, which is the zero it reads as.
    { key: 'badges', header: 'عدد البطاقات', numeric: true, render: (r) => <Num value={badgeTotals?.by_device_serial[r.serial] ?? 0} kind="int" tone="muted" /> },
  ]

  return (
    <Page
      screen={screen}
      icon={<ScanLine className="w-4 h-4" />}
      toolbar={
        <>
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-2 py-1">
              <span className="text-[10px] text-slate-500 font-semibold">الموقع:</span>
            <select value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); resetPage() }} className="text-xs font-bold bg-transparent border-0 focus:ring-0 text-slate-800 p-0 cursor-pointer">
              <option value="">كل المواقع</option>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-1 bg-slate-50 border border-slate-300 rounded px-2 py-1">
            <span className="text-[10px] text-slate-500 font-semibold">الاتصال:</span>
            <select
              value={connectionFilter}
              onChange={(e) => { setConnectionFilter(e.target.value as DeviceConnection | ''); resetPage() }}
              className="text-xs font-bold bg-transparent border-0 focus:ring-0 text-slate-800 p-0 cursor-pointer"
            >
              <option value="">كل الاتصالات</option>
              {(Object.keys(CONN_AR) as DeviceConnection[]).map((connection) => (
                <option key={connection} value={connection}>{CONN_AR[connection]}</option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-1.5 text-[10px] text-slate-600">
            <input type="checkbox" checked={includeRetired} onChange={(e) => { setIncludeRetired(e.target.checked); resetPage() }} />
            إظهار المتقاعدة
          </label>
          <div className="flex-1" />
          <Button variant="primary" icon={<Plus className="w-3.5 h-3.5" />} onClick={() => setModalOpen(true)}>إضافة جهاز</Button>
        </>
      }
    >
      {confirm && <Callout tone="emerald" icon={<CheckCircle2 className="w-3.5 h-3.5" />}>{confirm}</Callout>}
      {notice && <Callout tone="red" icon={<XCircle className="w-3.5 h-3.5" />} title="رفض الخادم الإجراء">{notice}</Callout>}

      <div className="shrink-0 grid grid-cols-4 xl:grid-cols-5 gap-3">
        {/* INV-9: the total is the server's `totals.active + totals.retired` over the
            The totals describe the current server-filtered registry, not only this page. */}
        <KpiCard
          label="إجمالي الأجهزة"
          value={<Num value={(totals?.active ?? 0) + (totals?.retired ?? 0)} kind="int" />}
          icon={<ScanLine className="w-4 h-4" />}
          tone="blue"
          context={<span><Num value={totals?.active ?? 0} kind="int" /> نشط · <Num value={totals?.retired ?? 0} kind="int" /> متقاعد</span>}
        />
        <KpiCard
          label="بطاقات مسجّلة"
          value={<Num value={(badgeTotals?.live ?? 0) + (badgeTotals?.ended ?? 0)} kind="int" />}
          icon={<UserCheck2 className="w-4 h-4" />}
          tone="emerald"
          context={<span><Num value={badgeTotals?.live ?? 0} kind="int" /> سارية · <Num value={badgeTotals?.ended ?? 0} kind="int" /> منتهية</span>}
        />
        <KpiCard label="بطاقات بلا مالك" value={<Num value={unresolvedQuery.data?.total_row_count ?? 0} kind="int" tone={(unresolvedQuery.data?.total_row_count ?? 0) ? 'bad' : 'good'} />} icon={<ShieldQuestion className="w-4 h-4" />} tone="red" context="تحتاج إسناداً — FR-ATT-10" />
        <KpiCard label="أجهزة بلا بيانات اعتماد" value={<Num value={totals?.without_credentials ?? 0} kind="int" tone={(totals?.without_credentials ?? 0) ? 'bad' : 'auto'} />} icon={<Radio className="w-4 h-4" />} tone="amber" context="راجع T-12 لصحة الأجهزة" />
        <KpiCard label="أجهزة تتجاوز حد الصمت" value={<Num value={healthTotals?.breaching_count ?? 0} kind="int" tone={(healthTotals?.breaching_count ?? 0) ? 'bad' : 'good'} />} icon={<ShieldQuestion className="w-4 h-4" />} tone="red" context="من قراءة صحة الأجهزة على الخادم" />
      </div>

      {healthBySite.length > 0 && (
        <Card title="تجاوزات الصمت حسب الموقع" icon={<ShieldQuestion className="w-3.5 h-3.5" />} dense className="shrink-0">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
            {healthBySite.map(([siteId, siteTotals]) => {
              const site = siteOf(siteId)
              return (
                <div key={siteId} className="border border-slate-200 rounded px-2 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[10px] font-semibold text-slate-600">{site?.name_ar ?? siteId}</span>
                  <span className="text-[10px] num text-slate-500">
                    <Num value={siteTotals.breaching} kind="int" tone={siteTotals.breaching ? 'bad' : 'good'} /> / <Num value={siteTotals.total} kind="int" />
                  </span>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      <Tabs
        active={tab}
        onChange={(id) => setTab(id as 'devices' | 'unresolved')}
        tabs={[
          {
            id: 'devices',
            label: 'سجل الأجهزة',
            icon: <ScanLine className="w-3.5 h-3.5" />,
            badge: <Badge tone="slate">{devicesQuery.data?.total_row_count ?? 0}</Badge>,
          },
          {
            id: 'unresolved',
            label: 'بطاقات مجهولة تحتاج مالكاً',
            icon: <ShieldQuestion className="w-3.5 h-3.5" />,
            badge: <Badge tone={unresolvedCount ? 'amber' : 'emerald'}>{unresolvedCount}</Badge>,
          },
        ]}
      />

      {tab === 'devices' && (
        <Card
          className="shrink-0"
          title={<span className="text-[11px] font-normal text-slate-500">اضغط على أي جهاز لعرض البطاقات المسجّلة عليه أو إيقافه</span>}
          refId="FR-ATT-10"
          dense
          footer={
            <div className="flex items-center justify-between gap-2">
              <RowCount n={devicesQuery.data?.total_row_count ?? 0} label="جهاز" />
              <Pager page={page} limit={limit} totalRowCount={devicesQuery.data?.total_row_count ?? 0} onPage={setPage} />
            </div>
          }
        >
          <DataTable
            cols={cols}
            rows={rows}
            rowKey={(r) => r.serial}
            selectedKey={badgesOpen ? selected?.serial : undefined}
            onRowClick={(r) => { setSelectedSerial(r.serial); setBadgesOpen(true) }}
            rowTone={(r) => (r.retired_at ? 'muted' : undefined)}
            totals={devicesQuery.data?.totals}
            totalRowCount={devicesQuery.data?.total_row_count}
            footer
            countLabel="جهاز"
            empty={devicesQuery.isError ? 'تعذّر تحميل السجل — أعد المحاولة' : 'لا أجهزة مطابقة'}
          />
        </Card>
      )}

      {tab === 'unresolved' && (
        <Card title={<span className="text-[11px] font-normal text-slate-500">بطاقات ظهرت على الأجهزة ولم تُسند إلى أي موظف — بصماتها معلّقة حتى تُسند</span>} refId="FR-ATT-10" className="min-h-[260px] flex-1" bodyClass="min-h-0 overflow-auto space-y-2">
          {sightings.length === 0 && <p className="text-[11px] text-slate-400 text-center py-6">لا توجد بطاقات معلّقة — تم إسناد الكل</p>}
          {sightings.map((u) => {
            const siteId = u.site_id
            const candidateList = siteId ? persons.filter((p) => p.sites.includes(siteId)).slice(0, 4) : []
            return (
              <div key={u.id} className="border border-amber-200 bg-amber-50/50 rounded p-2 flex items-center gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5"><Code className="font-bold">{u.raw_badge}</Code><Badge tone="slate" mono>{u.device_serial}</Badge></div>
                  <div className="text-[10px] text-slate-500">أول ظهور <Code>{fmtDate(u.first_seen_at)}</Code> · آخر ظهور <Code>{fmtDate(u.last_seen_at)}</Code> · <Num value={u.punch_count} kind="int" /> بصمة</div>
                </div>
                <div className="flex items-center gap-1.5 mr-auto">
                  <Select value={candidates[u.id] ?? ''} onChange={(e) => setCandidates((prev) => ({ ...prev, [u.id]: e.target.value }))} className="text-[11px] py-1">
                    <option value="">اختر موظفاً مرشّحاً…</option>
                    {candidateList.map((c) => <option key={c.id} value={c.id}>{c.name_ar} — {c.master_job_number ?? '—'}</option>)}
                  </Select>
                  <Button variant="primary" disabled={!candidates[u.id]} onClick={() => flash('يُستكمل إسناد البطاقة من شاشة E-4 «البطاقات المجهولة»')}>إسناد</Button>
                </div>
              </div>
            )
          })}
        </Card>
      )}

      {badgesOpen && selected && (
        <DeviceBadgesDialog
          key={selected.serial}
          device={selected}
          site={siteFilter || undefined}
          onClose={() => setBadgesOpen(false)}
          onRetire={() => { setRetireReason(''); setBadgesOpen(false); setRetireOpen(true) }}
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="إضافة جهاز بصمة جديد"
        icon={<ScanLine className="w-4 h-4" />}
        refId="FR-ATT-10"
        footer={<><Button variant="secondary" onClick={() => setModalOpen(false)}>إلغاء</Button><Button variant="primary" disabled={createDevice.isPending} onClick={submitDevice}>حفظ وربط بالموقع</Button></>}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="الرقم التسلسلي" required><Input numeric value={form.serial} onChange={(e) => setForm((f) => ({ ...f, serial: e.target.value }))} placeholder="SITE-DEV-0X" /></Field>
          <Field label="اسم الجهاز" hint="إن تُرك فارغاً يُسمّى بموضعه الفعلي"><Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="جهاز البوابة الرئيسية" /></Field>
          <Field label="الموديل" required><Input value={form.model} onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))} placeholder="ZKTeco iClock-880" /></Field>
          <Field label="الموقع — ربط الرقم التسلسلي بالموقع" required refId="FR-ATT-10">
            <Select value={formSiteId} onChange={(e) => setForm((f) => ({ ...f, siteId: e.target.value }))}>
              {sites.map((s) => <option key={s.id} value={s.id}>{s.name_ar}{s.geo_label ? ` — ${s.geo_label}` : ''}</option>)}
            </Select>
          </Field>
          <Field label="الموضع الفعلي" required><Input value={form.location} onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))} placeholder="البوابة الرئيسية" /></Field>
          <Field label="مصدر إسناد البطاقة">
            <Select value={form.source} onChange={(e) => setForm((f) => ({ ...f, source: e.target.value as BadgeSource }))}>
              <option value="device">الجهاز نفسه</option>
              <option value="hr_system">نظام الموارد البشرية</option>
              <option value="manual_upload">رفع يدوي</option>
            </Select>
          </Field>
          <Field label="جدولة السحب (دقيقة)" hint="كل كم دقيقة يُسحب الجهاز آلياً">
            <Input numeric type="number" min={5} max={60} value={form.poll} onChange={(e) => setForm((f) => ({ ...f, poll: Number(e.target.value) || 15 }))} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={retireOpen}
        onClose={() => setRetireOpen(false)}
        title={selected ? `إيقاف الجهاز ${selected.name} — الرقم التسلسلي ${selected.serial}` : 'إيقاف الجهاز'}
        icon={<XCircle className="w-4 h-4" />}
        refId="INV-10"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setRetireOpen(false); setBadgesOpen(true) }}>إلغاء</Button>
            <Button variant="danger" disabled={retireReason.trim().length < 3 || retireDevice.isPending} onClick={confirmRetire}>تأكيد الإيقاف</Button>
          </>
        }
      >
        <p className="text-xs text-slate-600 leading-relaxed">
          الإيقاف تغيير حالة لا حذف (INV-10): يبقى الرقم التسلسلي فعّالاً وتحلّل بصماته إلى موقعه كما كانت، والسبب المسجّل هو ما يفسّر لاحقاً صمت الجهاز بعد هذا التاريخ.
        </p>
        <Field label="سبب الإيقاف" required hint="ثلاثة أحرف على الأقل — يُحفظ مع القيد">
          <Textarea value={retireReason} onChange={(e) => setRetireReason(e.target.value)} placeholder="مثال: استُبدل الجهاز بموديل أحدث" />
        </Field>
      </Modal>
    </Page>
  )
}

const BADGES_PAGE_LIMIT = 50

/**
 * «البطاقات المسجّلة على …» — one device's enrolled badges, paged. Its own component so the
 * read (`GET /devices/badges?device=…&page=…&limit=50`) is sent only while the dialog is
 * mounted, and the page resets with the device (`key={serial}` at the call site).
 */
function DeviceBadgesDialog({ device, site, onClose, onRetire }: {
  device: DeviceRow
  site: string | undefined
  onClose: () => void
  onRetire: () => void
}) {
  const [page, setPage] = useState(1)
  const badgesQuery = useDeviceBadges({ site, device: device.serial, page, limit: BADGES_PAGE_LIMIT })
  const badges = [...(badgesQuery.data?.rows ?? [])]
  const total = badgesQuery.data?.total_row_count ?? 0

  const badgeCols: Col<DeviceBadgeRow>[] = [
    { key: 'badge', header: 'البطاقة', render: (b) => <Code className="font-bold">{b.value}</Code> },
    {
      // `job_title_ar` is null when the man holds no live contract at THIS device's site —
      // a badge outliving the contract that justified it, which is a state worth seeing and
      // not a gap to paper over (`DeviceBadgeRow.job_title_ar`'s own note).
      key: 'emp', header: 'الموظف',
      render: (b) => (<div><div className="font-bold text-slate-800">{b.person_name_ar}</div><div className="text-[10px] text-slate-500"><Code>{b.master_job_number ?? '—'}</Code>{b.job_title_ar ? ` — ${b.job_title_ar}` : ' — لا عقد ساري في هذا الموقع'}</div></div>),
    },
    { key: 'from', header: 'من تاريخ', render: (b) => <Code>{fmtDate(b.valid_from)}</Code> },
    { key: 'to', header: 'إلى تاريخ', render: (b) => b.valid_to ? <Code>{fmtDate(b.valid_to)}</Code> : <Badge tone="emerald">ساري</Badge> },
  ]

  return (
    <Modal
      open
      onClose={onClose}
      width="max-w-3xl"
      title={<span>البطاقات المسجّلة على {device.name} <Code className="text-slate-300">(الرقم التسلسلي: {device.serial})</Code></span>}
      icon={<UserCheck2 className="w-4 h-4" />}
      refId="FR-ATT-10"
      footer={
        <>
          <RowCount n={total} label="بطاقة" />
          <Pager page={page} limit={BADGES_PAGE_LIMIT} totalRowCount={total} onPage={setPage} />
          <div className="flex-1" />
          {!device.retired_at && (
            <Button variant="danger" icon={<XCircle className="w-3.5 h-3.5" />} onClick={onRetire}>إيقاف الجهاز</Button>
          )}
          <Button variant="secondary" onClick={onClose}>إغلاق</Button>
        </>
      }
    >
      {device.retired_at && (
        <Callout tone="slate" title="جهاز متقاعد">
          أُوقف بتاريخ <Code>{fmtDate(device.retired_at)}</Code>{device.notes ? ` — ${device.notes}` : ''}. يبقى في السجل: بصماته السابقة واللاحقة تحلّل إلى موقعه كما كانت (INV-10).
        </Callout>
      )}
      <DataTable
        cols={badgeCols}
        rows={badges}
        rowKey={(b) => b.id}
        stickyHead={false}
        empty={badgesQuery.isError ? 'تعذّر تحميل البطاقات — أعد المحاولة' : badgesQuery.isPending ? 'جارٍ التحميل…' : 'لا بطاقات مسجّلة على هذا الجهاز'}
      />
    </Modal>
  )
}
