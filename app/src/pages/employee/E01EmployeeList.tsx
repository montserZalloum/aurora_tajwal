import { useEffect, useMemo, useRef, useState } from 'react'
import { TESTIDS } from '../../testids'
import { useNavigate } from 'react-router-dom'
import { Users, Search, AlertTriangle, ArrowLeft, Info, Layers, GitMerge } from 'lucide-react'
import { Page, Control, ControlSelect } from '../../ui/Page'
import { Card, KpiCard, Callout } from '../../ui/Card'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, type Tone } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Drawer } from '../../ui/Modal'
import { useTags } from '../../api/tags'
import {
  usePersonByJobNumber, usePersons, useSiteCatalogue,
  PERSON_STATUS_AR,
  type PersonListRow, type PersonStatus,
} from '../../api/identity'
import { messageOf } from '../../lib/api-errors'
import { SCREENS, type ScreenDef } from '../../nav/screens'
import { usePage } from '../../api/query-plumbing'
import { OPTION_PAGE } from '../../api/query-plumbing'
import { useMe } from '../../api/auth'

/**
 * E-1 «سجل الموظفين» — wired to `GET /api/persons` (spec §5).
 *
 * Three things this screen is, and none of them is "a table of people":
 *
 *   The search box is the SERVER's. `q` matches a job number by prefix, a national id
 *   EXACTLY and a name by CONTAINS — three OR'ed clauses in one WHERE, over a column
 *   (`national_id`) the list projection deliberately does not send. A browser filtering
 *   the rows it already drew cannot reproduce that, and the name is a FILTER and never
 *   a join key: case A5 is two live men behind one identical name string, and both of
 *   them come back (INV-8).
 *
 *   The count is the server's, over the whole filtered set and not the page (INV-9).
 *
 *   F3 focuses the box (DS-55) and Enter looks the number up through
 *   `GET /persons/by-job-number/{n}` — the one endpoint that FOLLOWS the merge
 *   redirect, so a number printed on paper the client is still holding lands on the
 *   survivor rather than on a 404 (FR-EMP-5).
 */

/** The four ways a man's attendance is counted, as the customer writes them. */
const ATT_TYPES = ['شهري', 'شفتات', 'يوميات', 'مقطوع'] as const

const ATT_TONE: Record<string, Tone> = {
  'شهري': 'blue', 'شفتات': 'purple', 'يوميات': 'amber', 'مقطوع': 'emerald',
}

const STATUS_TONE: Record<PersonStatus, Tone> = {
  draft: 'slate', probation: 'amber', active: 'emerald', suspended: 'red', archived: 'slate',
}

/** `person.status` is an English closed set; none of the five is a word to show an
 *  Arabic-speaking HR officer (DS-50, PRD §6.0(4)). */
const STATUS_OPTIONS: PersonStatus[] = ['active', 'probation', 'suspended', 'archived', 'draft']

const E2_PATH = SCREENS.find((entry) => entry.id === 'E-2')?.path ?? '/employee/file'
const E3_PATH = SCREENS.find((entry) => entry.id === 'E-3')?.path ?? '/employee/contracts'

/** How long the box waits before it asks. `GET /persons` writes ONE audited read per
 *  REQUEST (§2.7, §7.3): a box that queries per character turns «who looked this man
 *  up?» into five rows of noise per lookup, in the one table an investigation reads. */
const SEARCH_DEBOUNCE_MS = 300

export default function Screen({ screen }: { screen: ScreenDef }) {
  const nav = useNavigate()
  const searchRef = useRef<HTMLInputElement>(null)
  const { page, limit, setPage, resetPage } = usePage()

  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [siteFilter, setSiteFilter] = useState('all')
  const [attFilter, setAttFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [tagFilter, setTagFilter] = useState('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [lookupNumber, setLookupNumber] = useState<string>()
  const committedQuery = useRef('')

  // `identity.contract.read` is E-3's own route permission (`nav/screens.ts`), narrower
  // than what opens this list — a role that can read the register may still lack it, so
  // the drawer's link into E-3 is gated the same way, not shown to a 403.
  const meQuery = useMe()
  const canManageContracts = meQuery.data?.permissions.includes('identity.contract.read') ?? false

  // Reset the page only when the TERM changes. `resetPage` is a new function every time
  // the URL changes (react-router's setSearchParams closes over the current search), so
  // a paging click re-runs this effect — without the guard, 300 ms after «next» the
  // timer fired resetPage() and threw the user back to page 1.
  useEffect(() => {
    const nextQuery = query.trim()
    const timer = window.setTimeout(() => {
      if (committedQuery.current === nextQuery) return
      committedQuery.current = nextQuery
      setDebouncedQuery(nextQuery)
      resetPage()
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [query, resetPage])

  const filters = useMemo(
    () => ({
      q: debouncedQuery || undefined,
      site: siteFilter === 'all' ? undefined : siteFilter,
      attendance_type: attFilter === 'all' ? undefined : attFilter,
      status: statusFilter === 'all' ? undefined : statusFilter,
      tag: tagFilter === 'all' ? undefined : tagFilter,
    }),
    [debouncedQuery, siteFilter, attFilter, statusFilter, tagFilter],
  )

  const register = usePersons({ ...filters, page, limit })
  const sites = useSiteCatalogue()
  const tags = useTags(OPTION_PAGE)
  const lookup = usePersonByJobNumber(lookupNumber)
  const tagNames = useMemo(
    () => new Map((tags.data?.rows ?? []).map((tag) => [tag.code, tag.name_ar])),
    [tags.data],
  )

  /**
   * The box has text the server has not been asked about yet. The register on screen
   * no longer answers the question being typed, so it stops claiming to: showing the
   * previous result set under a new search term is the same lie as showing a stale
   * total under a filter (INV-9), and here the stale rows are people.
   */
  const searchPending = query.trim() !== debouncedQuery

  const rows = useMemo(
    () => (searchPending ? [] : register.data?.rows ?? []),
    [searchPending, register.data],
  )
  const totalRowCount = searchPending ? 0 : register.data?.total_row_count ?? 0

  /** `site_id` is an opaque id on the wire; the names live on `GET /api/sites` and
   *  nowhere else. An id we do not know is an em dash — never a guess, and never the
   *  first row of the catalogue, which would label 1,106 people «سمنترا». */
  const siteNames = useMemo(() => {
    const byId = new Map<string, string>()
    for (const site of sites.data?.rows ?? []) byId.set(site.id, site.name_ar)
    return byId
  }, [sites.data])

  // F3 — DS-55: focus the job-number search box, matching the shell's own hint.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'F3') {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // The F3 lookup opens the FILE, by id. The job number is what the user typed; the id
  // is what the record is — and for a merged number the id that comes back is the
  // SURVIVOR's, never the shell the caller pointed at.
  const openedRef = useRef<string | undefined>(undefined)
  useEffect(() => {
    const person = lookup.data
    if (!person || !lookupNumber) return
    const token = `${lookupNumber}→${person.id}`
    if (openedRef.current === token) return
    openedRef.current = token
    nav(`${E2_PATH}?id=${person.id}`)
  }, [lookup.data, lookupNumber, nav])

  const selected = rows.find((row) => row.id === openId)

  const cols: Col<PersonListRow>[] = [
    {
      key: 'jobNo', header: 'الرقم الوظيفي', sub: 'Master ID', sticky: true, width: '150px',
      render: (p) => (
        <span className="flex items-center gap-1.5">
          {p.master_job_number
            ? <Code className="font-bold">{p.master_job_number}</Code>
            : <span className="text-slate-300">—</span>}
          {p.merged && <Badge tone="purple">مدموج</Badge>}
        </span>
      ),
    },
    { key: 'name', header: 'الاسم', render: (p) => <span className="font-semibold text-slate-800">{p.name_ar}</span> },
    {
      key: 'sites', header: 'المواقع', sub: 'عقود سارية',
      render: (p) => (
        <span className="flex flex-wrap items-center gap-1">
          {p.sites.length === 0 && <span className="text-slate-300">—</span>}
          {p.sites.map((id) => {
            const name = siteNames.get(id)
            return name
              ? <Badge key={id} tone="blue">{name}</Badge>
              : <span key={id} className="text-slate-300">—</span>
          })}
        </span>
      ),
    },
    {
      key: 'att', header: 'نوع الدوام',
      render: (p) => (
        <span className="flex flex-wrap items-center gap-1">
          {p.attendance_types.length === 0 && <span className="text-slate-300">—</span>}
          {p.attendance_types.map((t) => <Badge key={t} tone={ATT_TONE[t] ?? 'slate'}>{t}</Badge>)}
        </span>
      ),
    },
    {
      key: 'status', header: 'الحالة', align: 'center',
      render: (p) => <Badge tone={STATUS_TONE[p.status]}>{PERSON_STATUS_AR[p.status]}</Badge>,
    },
    {
      key: 'tags', header: 'التاغات',
      render: (p) => (
        <span className="flex flex-wrap items-center gap-1">
          {p.tags.length === 0 && <span className="text-slate-300">—</span>}
          {p.tags.slice(0, 2).map((t) => (
            <Badge key={t} tone="slate">
              <span>{tagNames.get(t) ?? '—'}</span> <Code className="text-[9px] text-slate-400">{t}</Code>
            </Badge>
          ))}
          {p.tags.length > 2 && <span className="num text-[9px] text-slate-400">+{p.tags.length - 2}</span>}
        </span>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<Users className="w-4 h-4" />}
      toolbar={
        <>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              data-testid={TESTIDS.e1.search}
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                const typed = query.trim()
                if (typed) setLookupNumber(typed)
              }}
              placeholder="بحث بالاسم أو الرقم الوظيفي أو الرقم الوطني…"
              aria-label="بحث في سجل الموظفين"
              className="fld pr-7 pl-12 w-72"
            />
            <span className="num absolute left-1.5 top-1/2 -translate-y-1/2 text-[9px] font-bold bg-slate-100 text-slate-500 border border-slate-300 rounded px-1 py-0.5">F3</span>
          </div>

          <Control label="الموقع">
            <ControlSelect data-testid={TESTIDS.e1.siteFilter} value={siteFilter} onChange={(e) => { setSiteFilter(e.target.value); resetPage() }}>
              <option value="all">كل المواقع</option>
              {(sites.data?.rows ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.name_ar}</option>
              ))}
            </ControlSelect>
          </Control>

          <Control label="نوع الدوام">
            <ControlSelect data-testid={TESTIDS.e1.attendanceFilter} value={attFilter} onChange={(e) => { setAttFilter(e.target.value); resetPage() }}>
              <option value="all">الكل</option>
              {ATT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </ControlSelect>
          </Control>

          <Control label="الحالة">
            <ControlSelect data-testid={TESTIDS.e1.statusFilter} value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); resetPage() }}>
              <option value="all">الكل</option>
              {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{PERSON_STATUS_AR[s]}</option>)}
            </ControlSelect>
          </Control>

          <Control label="التاغ">
            <ControlSelect data-testid={TESTIDS.e1.tagFilter} value={tagFilter} onChange={(e) => { setTagFilter(e.target.value); resetPage() }}>
              <option value="all">كل التاغات</option>
              {(tags.data?.rows ?? []).map((t) => <option key={t.id} value={t.code}>{t.name_ar}</option>)}
            </ControlSelect>
          </Control>

          <span className="mr-auto text-[11px] text-slate-500">
            <Num value={rows.length} kind="int" className="font-bold text-slate-800" /> من{' '}
            <Num value={totalRowCount} kind="int" className="font-bold text-slate-800" /> موظف
          </span>
          <span className="flex items-center gap-2">
            <RowCount n={totalRowCount} label="موظف" />
            <Pager data-testid={TESTIDS.e1.pager} page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
          </span>
        </>
      }
    >
      {register.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُحمَّل السجل — لا تُعرض أي بيانات بديلة">
          {messageOf(register.error)}
        </Callout>
      )}

      {lookup.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم يُفتح أي ملف">
          {messageOf(lookup.error)}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-2 md:grid-cols-4 gap-2">
        <KpiCard
          label="إجمالي الموظفين"
          value={<Num kind="int" value={totalRowCount} bold />}
          icon={<Users className="w-4 h-4" />}
          tone="blue"
          context="احتسبه الخادم على كامل المجموعة — PRD-INV-9"
        />
        <KpiCard
          label="المعروض في هذه الصفحة"
          value={<Num kind="int" value={rows.length} bold />}
          icon={<Layers className="w-4 h-4" />}
          tone="slate"
          context="صفوف هذه الصفحة فقط"
        />
      </div>

      <Callout
        className="shrink-0"
        tone="slate"
        icon={<Info className="w-4 h-4" />}
        title="فلتر «الموقوف صرفه» مرفوع من هذه الشاشة حتى المرحلة 5"
      >
        «الموقوف صرفه» حالة دفع (FR-PAY-17(b)) يُحتجز فيها الصافي في حساب الأمانات، ولا تُنتج هذه
        المرحلة أي بيانات تجيبها: لا يرسل <Code>GET /persons</Code> هذا الحقل ولا يقبله كفلتر. فلتر
        يسأل عن حقل لا يرسله الخادم يعيد الجميع أو لا أحد، وكلاهما يقول لموظفة الموارد البشرية شيئاً
        عمّن يُصرف له. يعود مع ملف الصرف في المرحلة 5.
      </Callout>

      <Card
        title="سجل الموظفين"
        icon={<Users className="w-3.5 h-3.5" />}
        refId="PRD-INV-9"
        bodyClass="p-0"
        className="flex-1 min-h-0"
      >
        <DataTable rowTestId={TESTIDS.e1.row}
          cols={cols}
          rows={rows}
          rowKey={(p) => p.master_job_number ?? p.id}
          onRowClick={(p) => setOpenId(p.id)}
          selectedKey={openId ?? undefined}
          rowTone={(p) => (p.merged ? 'muted' : p.status === 'suspended' ? 'warn' : undefined)}
          empty={searchPending || register.isPending ? 'جارٍ التحميل…' : 'لا توجد بيانات'}
          totals={register.data?.totals}
          totalRowCount={totalRowCount}
          className="max-h-[68vh]"
        />
      </Card>

      <Drawer
        data-testid={TESTIDS.e1.drawer}
        open={!!selected}
        onClose={() => setOpenId(null)}
        title={selected?.name_ar ?? ''}
        icon={<Users className="w-4 h-4" />}
        footer={
          <>
            {canManageContracts && (
              <Button
                data-testid={TESTIDS.e1.manageContracts}
                variant="secondary"
                icon={<GitMerge className="w-3.5 h-3.5" />}
                onClick={() => selected && nav(`${E3_PATH}?person=${selected.id}`)}
              >
                إدارة العقود
              </Button>
            )}
            <Button
              data-testid={TESTIDS.e1.fullProfile}
              variant="ghost"
              icon={<ArrowLeft className="w-3.5 h-3.5" />}
              onClick={() => selected && nav(`${E2_PATH}?id=${selected.id}`)}
            >
              فتح الملف الكامل
            </Button>
          </>
        }
      >
        {selected && (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              {selected.master_job_number
                ? <Code className="text-sm font-bold">{selected.master_job_number}</Code>
                : <Badge tone="amber">بلا رقم وظيفي بعد</Badge>}
              <Badge tone={STATUS_TONE[selected.status]}>{PERSON_STATUS_AR[selected.status]}</Badge>
              {selected.merged && <Badge tone="purple">مدموج</Badge>}
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="micro">المواقع</div>
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {selected.sites.length === 0 && <span className="text-slate-300">—</span>}
                  {selected.sites.map((id) => {
                    const name = siteNames.get(id)
                    return name
                      ? <Badge key={id} tone="blue">{name}</Badge>
                      : <span key={id} className="text-slate-300">—</span>
                  })}
                </div>
              </div>
              <div>
                <div className="micro">نوع الدوام</div>
                <div className="flex flex-wrap gap-1 mt-0.5">
                  {selected.attendance_types.length === 0 && <span className="text-slate-300">—</span>}
                  {selected.attendance_types.map((t) => (
                    <Badge key={t} tone={ATT_TONE[t] ?? 'slate'}>{t}</Badge>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <div className="micro mb-1">التاغات</div>
              <div className="flex flex-wrap gap-1">
                {selected.tags.length === 0 && <span className="text-slate-300">—</span>}
                {selected.tags.map((t) => (
                  <Badge key={t} tone="slate">
                    <span>{tagNames.get(t) ?? '—'}</span> <Code className="text-[9px] text-slate-400">{t}</Code>
                  </Badge>
                ))}
              </div>
            </div>

            <p className="text-[10px] text-slate-500 leading-relaxed">
              لا يرسل <Code>GET /persons</Code> أي حقل حسّاس في هذه القائمة — لا رقم وطني ولا أجر
              اشتراك. تظهر الحقول المسموح بها لدورك في ملف الموظف نفسه، بحسب إسقاط الخادم (PD-26).
            </p>
          </>
        )}
      </Drawer>
    </Page>
  )
}
