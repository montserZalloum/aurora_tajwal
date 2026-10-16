import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { TESTIDS } from '../../testids'
import {
  GitMerge, PlusCircle, Star, Ban, Edit3, ShieldCheck, DollarSign,
  CalendarRange, Info, AlertTriangle, CheckCircle2, Layers, GanttChartSquare, Coins, History,
} from 'lucide-react'
import { Page, Control } from '../../ui/Page'
import { Card, Callout } from '../../ui/Card'
import { YearStepper } from '../../ui/MonthPicker'
import { currentPeriod, periodParts } from '../../lib/business-date'
import { DataTable, RowCount, type Col } from '../../ui/DataTable'
import { Pager } from '../../ui/Pager'
import { Num, Code } from '../../ui/Num'
import { Badge, RefTag } from '../../ui/Badge'
import { Button, IconButton } from '../../ui/Button'
import { Field, Input, Select, Textarea, Checkbox } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { SearchSelect, type SearchSelectOption } from '../../ui/SearchSelect'
import { cn } from '../../lib/utils'
import { fmtDate } from '../../lib/format'
import { PAY_RATE_KINDS, type PayRateKind } from '@tajwal/contracts'
import {
  PAY_RATE_KIND_AR,
  useAmendContract, useAmendContractAllowance, useCloseContract, useContractAllowances,
  useContractDeviceWorkCodeHistory, useContracts, useContractWorkPackageOptions,
  useCorrectContractDeviceWorkCode, useCreateContract, useCreateContractAllowance, useEndContractAllowance,
  useVoidContractAllowance,
  useExemptConflicts, usePerson, useReasonCodes, useSetPrimaryContract,
  type ContractAllowanceReadRow, type ContractAmendResult, type ContractWarning,
  type EmploymentContractRow,
} from '../../api/identity'
import { useAllDepartments, useClients, useGradesOfTitles, useSites } from '../../api/org'
import { useJobTitles } from '../../api/lookups'
import { useTags } from '../../api/tags'
import { useMe } from '../../api/auth'
import { fieldErrorsOf, messageOf } from '../../lib/api-errors'
import { exemptConflictReasonAr, exemptConflictVerdictAr, exemptRefusalAr } from '../../lib/exempt-conflicts'
import { dayAfter, todayIso } from '../../lib/iso-date'
import { SCREENS, type ScreenDef } from '../../nav/screens'
import {
  CONTRACT_ALLOWANCE_SCOPE_LABEL_AR, CONTRACT_ALLOWANCE_SCOPE_TYPES,
  contractAmendDateError,
  LUMP_SUM_DEFAULT_RATE_KIND, allowanceIsLive, allowanceScopeLabelAr, emptyAddAllowanceForm,
  emptyAllowanceForm, liveAllowances, monthRange, overlapIndicatorFor, overtimeAllowedFor,
  payRateKindFor, payRateKindIsLocked, shapeCorrectionsFor, toAddAllowanceBody, toAllowanceAmendChanges,
  toAllowanceCreateBody, toAmendChanges, toCreateBody,
  type AddForm, type AllowanceAmendForm, type AllowanceEndForm, type AllowanceForm,
} from './E03/logic'
import { usePage } from '../../api/query-plumbing'

const R5_PATH = SCREENS.find((entry) => entry.id === 'R-5')?.path ?? '/roster/assignments'

/**
 * E-3 «ربط وإدارة العقود المتعددة» — the reference implementation for FR-EMP-2, wired
 * to `GET /persons/{id}/contracts?as_of=` and the three dated verbs (spec §5).
 *
 * Many concurrent contracts per person is the NORMAL case, and three things this screen
 * does must never be conflated:
 *
 *   **The 409 is a REFUSAL and renders INLINE ON THE DATES.** Only a same
 *   (site, department, title) overlap is refused, by `employment_contract_no_same_post_overlap`,
 *   and the dates are what is wrong — a form-wide «تعذّر الحفظ» leaves the reviewer to
 *   work out which of eleven inputs the server meant, and the answer is never the rate.
 *
 *   **`warnings[]` is an ADVISORY and does not block the save.** عتويل holds two
 *   contracts at one site with different titles (A2) and زيد a شهري and a يوميات at two
 *   departments (A3). A browser that refuses those has re-implemented a rule the schema
 *   deliberately does not have, and both cases become unsaveable through this screen.
 *
 *   **The amber strip and the row's «عقد متداخل» badge are ONE fact with two lifetimes.**
 *   The strip is the server's answer to THIS save and is gone on the next reload; the
 *   badge comes off `overlaps[]` on every row the read returns, so the man who opens the
 *   file a month later is told the same thing the man who saved it was. The badge is
 *   never computed from `warnings` and never latched in state — a state copy would
 *   survive exactly as long as the strip did and be wrong about every row the operator
 *   did not just write.
 *
 *   **An ordinary amendment is a CLOSE PLUS A SUCCESSOR** out of one transaction, and
 *   the two rows share ZERO days. `effective_from` is the FIRST DAY AT THE NEW VALUE, so
 *   the form derives it from the memo date as memo + 1 and SAYS SO (A8). N-6 adds a
 *   separately selected, reason-required correction from the row's original first day while
 *   that period remains open. It covers only the pay rate, work package and grade; the reason
 *   and old/new values are audited on the same contract.
 *
 * There is deliberately no `PUT /contracts/{id}`. A rate change is `amend`; a deviation
 * from a contract's rate is an `override` with a reason and an approver. The absence of
 * the verb is the refusal (A9, س59).
 */

const ATT_TYPES = ['شهري', 'شفتات', 'يوميات', 'مقطوع'] as const

const ATT_TONE: Record<string, 'blue' | 'purple' | 'amber' | 'emerald' | 'slate'> = {
  'شهري': 'blue', 'شفتات': 'purple', 'يوميات': 'amber', 'مقطوع': 'emerald',
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const ADD_DATE_ERROR_ID = 'e3-add-effective-from-error'
const ADD_DATE_TO_ERROR_ID = 'e3-add-effective-to-error'
const AMEND_DATE_ERROR_ID = 'e3-amend-effective-from-error'
const AMEND_REASON_ERROR_ID = 'e3-amend-reason-error'
const AMEND_CORRECTION_ERROR_ID = 'e3-amend-correction-error'

const emptyAddForm = (): AddForm => ({
  site_id: '', work_package_id: '', device_work_code: '', department_id: '', job_title_id: '', grade_id: '', attendance_type: 'يوميات',
  pay_rate: '', pay_rate_kind: LUMP_SUM_DEFAULT_RATE_KIND, effective_from: '', effective_to: '',
  overtime_eligible: true, is_primary: false,
  allowance: emptyAddAllowanceForm(),
})

type AmendForm = {
  contract: EmploymentContractRow
  correction_from_start: boolean
  memo_date: string
  effective_from: string
  pay_rate: string
  work_package_id: string | null
  work_package_changed: boolean
  grade_id: string
  grade_changed: boolean
  reason: string
}

type CloseForm = {
  contract: EmploymentContractRow
  effective_to: string
  reason_code_id: string
  note: string
}

type DeviceWorkCodeCorrectionForm = {
  contract: EmploymentContractRow
  device_work_code: string
  reason: string
}

type AllowanceVoidForm = {
  allowance: ContractAllowanceReadRow
  reason: string
}

/**
 * The live allowances of one contract, shown ON its row (E2E-R02-003). The amount stays the
 * string the server sent (INV-5) and renders through `<Num>`; a contract with none shows
 * «—», never a zero. One GET per visible row — the row's allowance is not part of the
 * contract read model (0513 keeps the amount on its own effective-dated table).
 */
function AllowanceCell({ contractId, asOf }: { contractId: string; asOf: string }) {
  const allowances = useContractAllowances(contractId, true)
  const live = liveAllowances(allowances.data?.rows ?? [], asOf)
  if (live.length === 0) return <span className="text-slate-300">—</span>
  return (
    <div className="flex flex-wrap items-center gap-1">
      {live.map((row) => (
        <Badge key={row.id} tone="amber">
          <span>{allowanceScopeLabelAr(row.scope)}</span>
          <Num value={row.amount} />
        </Badge>
      ))}
    </div>
  )
}

export default function Screen({ screen }: { screen: ScreenDef }) {
  const [search] = useSearchParams()
  // The timeline's year opens on the business clock's year and steps freely either way.
  const [year, setYear] = useState(() => periodParts(currentPeriod()).year)
  const personId = search.get('person') ?? search.get('id') ?? undefined

  const [asOf, setAsOf] = useState(() => todayIso())
  const { page, limit, setPage, resetPage } = usePage()

  const person = usePerson(personId)
  const navigate = useNavigate()
  // R-5 is gated on `rostering.assignment.read` — HR can hold contracts without it, and a
  // shortcut that lands on a 403 is not a shortcut.
  const meQuery = useMe()
  const canReadAssignments = meQuery.data?.permissions.includes('rostering.assignment.read') ?? false
  // PD-673 R9 / §12.0b: the data-quality list is `identity.contract.read`, the SAME
  // permission the contract list above already requires — so a caller who can reach
  // E-3 at all may read it, and a caller without it never fires a query that would 403.
  const canReadContracts = meQuery.data?.permissions.includes('identity.contract.read') ?? false
  const canAmendContracts = meQuery.data?.permissions.includes('identity.contract.amend') ?? false
  const contracts = useContracts(personId, asOf, { page, limit })
  /**
   * The exempt VERDICT, dated on the same `asOf` the list beside it is showing, so a
   * row's badge and its contract can never describe two different days. It is the
   * entity-wide report (§12.0b lists the remediation unit, which is the CONTRACT, not the
   * person) narrowed here to the contracts of the person on screen.
   */
  const exemptConflicts = useExemptConflicts(asOf, canReadContracts)
  const conflictByContract = useMemo(
    () => new Map((exemptConflicts.data?.rows ?? []).map((row) => [row.employment_contract_id, row])),
    [exemptConflicts.data],
  )
  const personConflicts = useMemo(
    () => (exemptConflicts.data?.rows ?? []).filter((row) => row.person_id === personId),
    [exemptConflicts.data, personId],
  )
  const reasonCodes = useReasonCodes()
  const [addForm, setAddForm] = useState<AddForm | null>(null)
  const [amendForm, setAmendForm] = useState<AmendForm | null>(null)
  const [deviceWorkCodeCorrectionForm, setDeviceWorkCodeCorrectionForm] = useState<DeviceWorkCodeCorrectionForm | null>(null)
  const [deviceWorkCodeHistoryContract, setDeviceWorkCodeHistoryContract] = useState<EmploymentContractRow | null>(null)
  const sites = useSites({ page: 1, limit: 500 })
  const clients = useClients({ page: 1, limit: 500 })
  const addPackages = useContractWorkPackageOptions(addForm?.site_id, addForm?.effective_from)
  const departments = useAllDepartments({ asOf })
  const jobTitles = useJobTitles()
  const amendPackages = useContractWorkPackageOptions(
    amendForm?.contract.site_id,
    amendForm?.correction_from_start ? amendForm?.contract.effective_from : amendForm?.effective_from,
  )
  const tags = useTags()

  const createContract = useCreateContract(personId)
  const amendContract = useAmendContract(personId)
  const correctDeviceWorkCode = useCorrectContractDeviceWorkCode(personId)
  const deviceWorkCodeHistory = useContractDeviceWorkCodeHistory(
    deviceWorkCodeHistoryContract?.id,
    !!deviceWorkCodeHistoryContract,
  )
  const closeContract = useCloseContract(personId)
  const setPrimary = useSetPrimaryContract(personId)

  // E2E-R02-003 — the recurring allowance verbs, and the state that drives their dialogs.
  const createAllowance = useCreateContractAllowance()
  const amendAllowance = useAmendContractAllowance()
  const endAllowance = useEndContractAllowance()
  const voidAllowance = useVoidContractAllowance()

  const [closeForm, setCloseForm] = useState<CloseForm | null>(null)
  const [reasonMissing, setReasonMissing] = useState(false)
  const [deviceWorkCodeCorrectionReasonMissing, setDeviceWorkCodeCorrectionReasonMissing] = useState(false)
  const [amendCorrectionMissing, setAmendCorrectionMissing] = useState(false)
  const [addAllowanceReasonMissing, setAddAllowanceReasonMissing] = useState(false)

  /** The contract whose allowance manager is open, and its add/amend/end sub-forms. */
  const [allowanceContract, setAllowanceContract] = useState<EmploymentContractRow | null>(null)
  const [allowanceForm, setAllowanceForm] = useState<AllowanceForm | null>(null)
  const [allowanceAmend, setAllowanceAmend] = useState<AllowanceAmendForm | null>(null)
  const [allowanceEnd, setAllowanceEnd] = useState<AllowanceEndForm | null>(null)
  const [allowanceReasonMissing, setAllowanceReasonMissing] = useState(false)
  const [allowanceVoid, setAllowanceVoid] = useState<AllowanceVoidForm | null>(null)
  const [allowanceVoidReasonMissing, setAllowanceVoidReasonMissing] = useState(false)
  const allowances = useContractAllowances(allowanceContract?.id, !!allowanceContract)

  /** The server's own advisory, kept on screen after the modal closes — it names the
   *  OTHER contract, which is the reviewer's next question. */
  const [warnings, setWarnings] = useState<ContractWarning[]>([])
  const [amendResult, setAmendResult] = useState<ContractAmendResult | null>(null)
  /** Set when a contract was created but its add-dialog allowance was refused: the
   *  contract exists, so the message must survive the modal closing. */
  const [allowanceFollowUpError, setAllowanceFollowUpError] = useState<string | null>(null)

  const rows = contracts.data?.rows ?? []
  const totalRowCount = contracts.data?.total_row_count ?? 0
  const gradeTitleIds = Array.from(new Set([
    ...rows.map((contract) => contract.job_title_id),
    ...(addForm?.job_title_id ? [addForm.job_title_id] : []),
    ...(amendForm?.contract.job_title_id ? [amendForm.contract.job_title_id] : []),
  ]))
  const gradeLookup = useGradesOfTitles(gradeTitleIds)
  const gradeLabel = (gradeId: string | null) => {
    if (gradeId === null) return 'بدون درجة'
    const grade = gradeLookup.byId.get(gradeId)
    return grade?.name_ar || grade?.code || gradeId
  }
  const gradeOptionLabel = (gradeId: string) => {
    const grade = gradeLookup.byId.get(gradeId)
    return grade?.name_ar && grade.code !== grade.name_ar ? `${grade.name_ar} — ${grade.code}` : grade?.name_ar || grade?.code || gradeId
  }
  const gradesForTitle = (titleId: string) => Array.from(gradeLookup.byId.values())
    .filter((grade) => grade.job_title_id === titleId && grade.archived_at === null)
    .sort((left, right) => left.sort_order - right.sort_order)
  const contractLabel = (contract: EmploymentContractRow | undefined) => contract
    ? [
        contract.person_name_ar ?? person.data?.name_ar,
        contract.job_title_ar,
        contract.site_name_ar,
        contract.department_name_ar,
        fmtDate(contract.effective_from),
      ].filter(Boolean).join(' · ') || 'عقد عمل'
    : 'عقد عمل'
  const siteOptions = useMemo<SearchSelectOption[]>(
    () => {
      const clientNameById = new Map((clients.data?.rows ?? []).map((client) => [client.id, client.name_ar] as const))
      return (sites.data?.rows ?? []).map((site) => ({
        value: site.id,
        label: site.name_ar,
        hint: clientNameById.get(site.client_id),
      }))
    },
    [clients.data, sites.data],
  )
  const departmentOptions = useMemo<SearchSelectOption[]>(
    () => (departments.data?.rows ?? [])
      .filter((department) => !addForm?.site_id || department.site_id === addForm.site_id)
      .map((department) => ({ value: department.id, label: department.name_ar, hint: `${department.opened_on}${department.closed_on ? `–${department.closed_on}` : ''}` })),
    [addForm, departments.data],
  )
  const jobTitleOptions = useMemo<SearchSelectOption[]>(
    () => (jobTitles.data?.rows ?? []).map((jobTitle) => ({ value: jobTitle.id, label: jobTitle.name_ar })),
    [jobTitles.data],
  )
  const addPackageChoices: SearchSelectOption[] = (addPackages.data?.rows ?? []).map((item) => ({
    value: item.id, label: item.name_ar,
    hint: [item.client_name_ar, item.commercial_contract_code].filter(Boolean).join(' · '),
  }))
  const amendPackageChoices: SearchSelectOption[] = (amendPackages.data?.rows ?? []).map((item) => ({
    value: item.id, label: item.name_ar,
    hint: [item.client_name_ar, item.commercial_contract_code].filter(Boolean).join(' · '),
  }))
  const inheritedPackageId = amendForm?.contract.work_package_id ?? null
  const inheritedPackageChoice = inheritedPackageId
    ? amendPackageChoices.find((option) => option.value === inheritedPackageId)
    : undefined
  const inheritedPackageLabel = amendForm && inheritedPackageId
    ? [
        amendForm.contract.work_package_name_ar ?? inheritedPackageChoice?.label,
        amendForm.contract.work_package_client_name_ar,
        amendForm.contract.work_package_commercial_contract_name,
      ].filter(Boolean).join(' · ') || 'حزمة عمل'
    : ''
  const inheritedGradeId = amendForm?.contract.grade_id ?? null
  const amendGradeOptions = amendForm ? gradesForTitle(amendForm.contract.job_title_id) : []

  useEffect(() => {
    if (!addForm?.work_package_id || !addPackages.data) return
    if (addPackages.data.rows.some((row) => row.id === addForm.work_package_id)) return
    setAddForm((current) => current?.work_package_id === addForm.work_package_id
      ? { ...current, work_package_id: '' }
      : current)
  }, [addForm?.work_package_id, addPackages.data])
  const tagNames = useMemo(
    () => new Map((tags.data?.rows ?? []).map((tag) => [tag.id, tag.name_ar])),
    [tags.data],
  )

  const openAdd = useCallback(() => {
    createContract.reset()
    createAllowance.reset()
    setWarnings([])
    setAllowanceFollowUpError(null)
    setAddAllowanceReasonMissing(false)
    setAddForm(emptyAddForm())
  }, [createContract, createAllowance])

  // DS-55 — the key hints printed on the buttons are live, not decoration.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        openAdd()
      } else if (e.key === 'Escape') {
        setAddForm(null)
        setAmendForm(null)
        setDeviceWorkCodeCorrectionForm(null)
        setDeviceWorkCodeHistoryContract(null)
        setCloseForm(null)
        setAllowanceForm(null)
        setAllowanceAmend(null)
        setAllowanceEnd(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openAdd])

  function openAmend(contract: EmploymentContractRow) {
    amendContract.reset()
    setReasonMissing(false)
    setAmendCorrectionMissing(false)
    setAmendResult(null)
    setAmendForm({
      contract,
      correction_from_start: false,
      memo_date: '',
      effective_from: '',
      pay_rate: '',
      work_package_id: contract.work_package_id,
      work_package_changed: false,
      grade_id: contract.grade_id ?? '',
      grade_changed: false,
      reason: '',
    })
  }

  function openDeviceWorkCodeCorrection(contract: EmploymentContractRow) {
    correctDeviceWorkCode.reset()
    setDeviceWorkCodeCorrectionReasonMissing(false)
    setDeviceWorkCodeCorrectionForm({
      contract,
      device_work_code: contract.device_work_code ?? '',
      reason: '',
    })
  }

  function submitDeviceWorkCodeCorrection() {
    if (!deviceWorkCodeCorrectionForm) return
    const device_work_code = deviceWorkCodeCorrectionForm.device_work_code.trim()
    const reason = deviceWorkCodeCorrectionForm.reason.trim()
    if (!device_work_code || reason.length < 3) {
      setDeviceWorkCodeCorrectionReasonMissing(true)
      return
    }
    setDeviceWorkCodeCorrectionReasonMissing(false)
    correctDeviceWorkCode.mutate(
      {
        contractId: deviceWorkCodeCorrectionForm.contract.id,
        device_work_code,
        reason,
      },
      { onSuccess: () => setDeviceWorkCodeCorrectionForm(null) },
    )
  }

  function openClose(contract: EmploymentContractRow) {
    closeContract.reset()
    setCloseForm({ contract, effective_to: '', reason_code_id: '', note: '' })
  }

  function submitAdd() {
    if (!addForm) return
    if (addForm.allowance.enabled && !addForm.allowance.reason.trim()) {
      setAddAllowanceReasonMissing(true)
      return
    }
    setAddAllowanceReasonMissing(false)
    createContract.mutate(
      toCreateBody({
        ...addForm,
        work_package_id: addPackages.data?.rows.some((row) => row.id === addForm.work_package_id)
          ? addForm.work_package_id
          : '',
      }),
      {
        onSuccess: (result) => {
          setWarnings(result.warnings ?? [])
          // The recurring allowance is a SEPARATE row (PD-371): it is created once the
          // contract exists, over the contract's own window, and never folded into the rate.
          if (addForm.allowance.enabled && addForm.allowance.amount.trim()) {
            createAllowance.mutate(
              {
                contractId: result.contract.id,
                ...toAddAllowanceBody(
                  addForm.allowance,
                  result.contract.effective_from,
                  result.contract.effective_to,
                ),
              },
              {
                onSuccess: () => setAddForm(null),
                // The contract was created, so a refused allowance is kept for the page to
                // show rather than dying with the modal.
                onError: (error) => {
                  setAllowanceFollowUpError(messageOf(error))
                  setAddForm(null)
                },
              },
            )
          } else {
            setAddForm(null)
          }
        },
      },
    )
  }

  function openAllowances(contract: EmploymentContractRow) {
    createAllowance.reset()
    amendAllowance.reset()
    endAllowance.reset()
    voidAllowance.reset()
    setAllowanceReasonMissing(false)
    setAllowanceForm(null)
    setAllowanceAmend(null)
    setAllowanceEnd(null)
    setAllowanceVoid(null)
    setAllowanceVoidReasonMissing(false)
    setAllowanceContract(contract)
  }

  function submitAllowance() {
    if (!allowanceContract || !allowanceForm) return
    if (!allowanceForm.reason.trim()) {
      setAllowanceReasonMissing(true)
      return
    }
    setAllowanceReasonMissing(false)
    createAllowance.mutate(
      { contractId: allowanceContract.id, ...toAllowanceCreateBody(allowanceForm) },
      { onSuccess: () => setAllowanceForm(null) },
    )
  }

  /** The add form opens on the contract's own start — the allowance can only live inside it. */
  function openAllowanceAdd() {
    createAllowance.reset()
    setAllowanceReasonMissing(false)
    setAllowanceForm({
      ...emptyAllowanceForm(),
      valid_from: allowanceContract?.effective_from ?? todayIso(),
    })
  }

  function openAllowanceAmend(allowance: ContractAllowanceReadRow) {
    amendAllowance.reset()
    setAllowanceAmend({
      allowance,
      memo_date: '',
      effective_from: '',
      amount: '',
      reason: '',
    })
  }

  function submitAllowanceAmend() {
    if (!allowanceContract || !allowanceAmend) return
    if (!allowanceAmend.reason.trim()) return
    amendAllowance.mutate(
      {
        contractId: allowanceContract.id,
        allowanceId: allowanceAmend.allowance.id,
        effective_from: allowanceAmend.effective_from,
        changes: toAllowanceAmendChanges(allowanceAmend),
        reason: allowanceAmend.reason.trim(),
      },
      { onSuccess: () => setAllowanceAmend(null) },
    )
  }

  function openAllowanceEnd(allowance: ContractAllowanceReadRow) {
    endAllowance.reset()
    setAllowanceEnd({ allowance, effective_to: '', reason: '' })
  }

  function submitAllowanceEnd() {
    if (!allowanceContract || !allowanceEnd) return
    if (!allowanceEnd.reason.trim()) return
    endAllowance.mutate(
      {
        contractId: allowanceContract.id,
        allowanceId: allowanceEnd.allowance.id,
        effective_to: allowanceEnd.effective_to,
        reason: allowanceEnd.reason.trim(),
      },
      { onSuccess: () => setAllowanceEnd(null) },
    )
  }

  function openAllowanceVoid(allowance: ContractAllowanceReadRow) {
    voidAllowance.reset()
    setAllowanceVoidReasonMissing(false)
    setAllowanceVoid({ allowance, reason: '' })
  }

  function submitAllowanceVoid() {
    if (!allowanceContract || !allowanceVoid) return
    if (!allowanceVoid.reason.trim()) {
      setAllowanceVoidReasonMissing(true)
      return
    }
    setAllowanceVoidReasonMissing(false)
    voidAllowance.mutate(
      {
        contractId: allowanceContract.id,
        allowanceId: allowanceVoid.allowance.id,
        reason: allowanceVoid.reason.trim(),
      },
      { onSuccess: () => setAllowanceVoid(null) },
    )
  }

  function submitAmend() {
    if (!amendForm) return
    if (amendForm.correction_from_start &&
      !amendForm.pay_rate.trim() && !amendForm.work_package_changed && !amendForm.grade_changed) {
      setAmendCorrectionMissing(true)
      return
    }
    setAmendCorrectionMissing(false)
    // PD-44: the server answers `ReasonRequired` either way, but a form that ships the
    // request has walked the operator through a decision the system was never going to
    // accept — and this form is the only place the reason can still be typed without
    // starting over.
    if (!amendForm.reason.trim()) {
      setReasonMissing(true)
      return
    }
    setReasonMissing(false)
    amendContract.mutate(
      {
        contractId: amendForm.contract.id,
        effective_from: amendForm.correction_from_start
          ? amendForm.contract.effective_from
          : amendForm.effective_from,
        changes: toAmendChanges(amendForm),
        reason: amendForm.reason.trim(),
        ...(amendForm.correction_from_start ? { correction_from_start: true as const } : {}),
      },
      {
        onSuccess: (result) => {
          setAmendResult(result)
          setWarnings(result.warnings ?? [])
          setAmendForm(null)
        },
      },
    )
  }

  function submitClose() {
    if (!closeForm) return
    closeContract.mutate(
      {
        contractId: closeForm.contract.id,
        effective_to: closeForm.effective_to,
        reason_code_id: closeForm.reason_code_id,
        note: closeForm.note.trim() || null,
      },
      { onSuccess: () => setCloseForm(null) },
    )
  }

  const addOverlap = createContract.isError ? createContract.error : null
  const addDateInvalid = !!addOverlap
  // The unit the body will actually carry — derived for the three ruled types, the
  // operator's own choice for مقطوع. The label reads from the SAME function the request
  // builder uses, so «أجر لكل يوم» can never disagree with `pay_rate_kind`.
  const addRateKind = addForm
    ? payRateKindFor(addForm.attendance_type, addForm.pay_rate_kind)
    : LUMP_SUM_DEFAULT_RATE_KIND
  const overlappingContractId =
    typeof addOverlap?.details?.overlapping_contract_id === 'string'
      ? addOverlap.details.overlapping_contract_id
      : undefined

  const amendDateError = contractAmendDateError(amendContract.error)

  const primaryContract = rows.find((c) => c.is_primary)
  const activeCount = contracts.data?.totals?.active_count ?? 0

  const contractCols: Col<EmploymentContractRow>[] = [
    {
      /*
       * PD-673 R9 / §12.0b — the per-contract exempt VERDICT, read from the server's own
       * dated predicate rather than recomputed here.
       *
       * It is a COLUMN and not a badge inside an existing cell because the verdict is the
       * answer to «is this contract exempt or attendance-based?», which is the question
       * an HR officer opens E-3 with; buried in a rate cell it would be read only by
       * somebody already looking for it.
       *
       * ONLY a conflict is shown. A contract that passes needs no verdict: its absence of
       * «تعارض» beside its rate already says the rates agree, and printing «معفى» on
       * every passing row would make the exception column unreadable — the same reason a
       * flags column stays empty when nothing is flagged.
       */
      key: 'exempt', header: 'الإعفاء من البصمة', width: '200px',
      render: (c) => {
        const conflict = conflictByContract.get(c.id)
        if (!conflict) return <span className="text-slate-300">—</span>
        return (
          <span
            data-testid={TESTIDS.e3.exemptVerdict}
            data-row-key={c.id}
            className="inline-flex flex-col gap-0.5"
          >
            <span className="text-amber-800 font-semibold">تعارض إعداد</span>
            <span className="text-[10px] text-amber-700">{exemptConflictReasonAr(conflict.reason)}</span>
          </span>
        )
      },
    },
    {
      key: 'primary', header: 'الأساسي', align: 'center', width: '54px',
      render: (c) => (
        <button
          data-testid={TESTIDS.e3.primary}
          data-row-key={c.id}
          type="button"
          aria-pressed={c.is_primary}
          aria-label={c.is_primary ? 'العقد الأساسي الحالي' : 'تعيين هذا العقد كعقد أساسي'}
          onClick={() => setPrimary.mutate({ contractId: c.id })}
          className={cn('transition', c.is_primary ? 'text-amber-500' : 'text-slate-300 hover:text-amber-500')}
        >
          <Star className={cn('w-4 h-4', c.is_primary && 'fill-amber-400')} />
        </button>
      ),
    },
    {
      key: 'id', header: 'العقد', width: '180px',
      render: (c) => {
        // Derived from the row the SERVER just sent, not from `warnings` — which is why
        // it is still here after a reload, and why it is computed per render rather than
        // latched in state.
        const overlap = overlapIndicatorFor(c)
        return (
        <div>
          <div className="flex items-center gap-1.5">
            <span className={cn('font-bold', c.is_primary ? 'text-blue-700' : 'text-slate-700')}>{contractLabel(c)}</span>
            {c.status !== 'active' && <Badge tone="slate">{c.status === 'ended' ? 'منتهٍ' : 'معلّق'}</Badge>}
            {overlap && (
              <span title={overlap.detail} aria-label={`${overlap.label} — ${overlap.detail}`}>
                <Badge tone="amber">
                  <Layers className="w-2.5 h-2.5" />
                  <span>{overlap.label}</span>
                  {overlap.count > 1 && <Num value={overlap.count} kind="int" />}
                </Badge>
              </span>
            )}
          </div>
          {c.supersedes_contract_id && (
            <div className="text-[10px] text-slate-400">يلي {contractLabel(rows.find((candidate) => candidate.id === c.supersedes_contract_id))}</div>
          )}
        </div>
        )
      },
    },
    {
      key: 'att', header: 'نوع الدوام', align: 'center', width: '90px',
      render: (c) => <Badge tone={ATT_TONE[c.attendance_type] ?? 'slate'}>{c.attendance_type}</Badge>,
    },
    {
      key: 'grade', header: 'الدرجة', width: '120px',
      render: (c) => <span data-testid={TESTIDS.e3.contractGrade} data-row-key={c.id}>{gradeLabel(c.grade_id)}</span>,
    },
    {
      key: 'work-package', header: 'حزمة العمل', width: '170px',
      render: (c) => c.work_package_id
        ? <span data-testid={TESTIDS.e3.contractWorkPackage}>{[c.work_package_name_ar, c.work_package_client_name_ar, c.work_package_commercial_contract_name].filter(Boolean).join(' · ') || c.work_package_name_ar || 'حزمة عمل'}</span>
        : <span data-testid={TESTIDS.e3.contractWorkPackage} className="text-slate-400">بدون حزمة عمل — لن يُفوتر هذا العقد</span>,
    },
    {
      key: 'device-work-code', header: 'رمز العمل على الجهاز', width: '150px',
      render: (c) => <span data-testid={TESTIDS.e3.contractDeviceWorkCode} data-row-key={c.id}>{c.device_work_code || '—'}</span>,
    },
    {
      key: 'rate', header: 'ريت أجر الموظف', sub: 'Pay Rate', align: 'end', width: '120px',
      render: (c) => (
        <div>
          {c.pay_rate === undefined
            ? <span className="text-slate-300">—</span>
            : <Num value={c.pay_rate} bold />}
          <div className="text-[10px] text-slate-400">أجر لكل {PAY_RATE_KIND_AR[c.pay_rate_kind] ?? '—'}</div>
          {shapeCorrectionsFor(c).pay_rate_kind && (
            <div className="text-[10px] text-amber-700">وحدة قديمة — تُصحَّح عند التعديل</div>
          )}
        </div>
      ),
    },
    {
      key: 'bill', header: 'ريت الفوترة', sub: 'Billing', align: 'end', width: '120px',
      render: (c) => (
        c.billing_rate === undefined || c.billing_rate === null
          ? <span className="text-slate-300">—</span>
          : <Num value={c.billing_rate} tone="good" bold />
      ),
    },
    {
      key: 'range', header: 'فترة السريان', align: 'center', width: '140px',
      render: (c) => (
        <div>
          <Code className="font-bold text-slate-800">{fmtDate(c.effective_from)}</Code>
          <div className="text-[10px] text-slate-400">
            {c.effective_to ? <>إلى <Code>{fmtDate(c.effective_to)}</Code></> : 'مستمر — بلا نهاية'}
          </div>
        </div>
      ),
    },
    {
      key: 'ot', header: 'العمل الإضافي', align: 'center', width: '100px',
      render: (c) => <Badge tone={c.overtime_eligible ? 'emerald' : 'slate'}>{c.overtime_eligible ? 'مفعّل' : 'غير خاضع'}</Badge>,
    },
    {
      key: 'tags', header: 'تاغات العقد',
      render: (c) => (
        <span className="flex flex-wrap items-center gap-1">
          {c.tags.length === 0 && <span className="text-slate-300">—</span>}
          {c.tags.map((t) => (
            <Badge key={t} tone="slate">
              <span>{tagNames.get(t) ?? '—'}</span>
            </Badge>
          ))}
        </span>
      ),
    },
    {
      // E2E-R02-003: the contract's live recurring allowances, beside its rate — separate
      // from it, never folded in.
      key: 'allowances', header: 'البدلات', sub: 'Allowances', width: '160px',
      render: (c) => <AllowanceCell contractId={c.id} asOf={asOf} />,
    },
    {
      key: 'actions', header: 'إجراءات', align: 'center', width: '175px',
      render: (c) => (
        <div className="flex items-center justify-center gap-1">
          {canReadAssignments && (
            <IconButton
              icon={<GanttChartSquare className="w-3.5 h-3.5" />}
              onClick={() => navigate(`${R5_PATH}?${new URLSearchParams({ person: c.person_id, contract: c.id }).toString()}`)}
              aria-label="إسنادات هذا العقد على الروستر"
              title="إسنادات هذا العقد على الروستر"
            />
          )}
          <IconButton data-testid={TESTIDS.e3.allowances} data-row-key={c.id} icon={<Coins className="w-3.5 h-3.5" />} onClick={() => openAllowances(c)} aria-label="بدلات العقد المتكررة" title="بدلات العقد المتكررة" />
          {canAmendContracts && <IconButton data-testid={TESTIDS.e3.correctDeviceWorkCode} data-row-key={c.id} icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openDeviceWorkCodeCorrection(c)} aria-label="تصحيح رمز العمل على الجهاز" title="تصحيح رمز العمل على الجهاز" />}
          <IconButton data-testid={TESTIDS.e3.deviceWorkCodeHistory} data-row-key={c.id} icon={<History className="w-3.5 h-3.5" />} onClick={() => setDeviceWorkCodeHistoryContract(c)} aria-label="سجل تصحيح رمز العمل على الجهاز" title="سجل تصحيح رمز العمل على الجهاز" />
          <IconButton data-testid={TESTIDS.e3.amend} data-row-key={c.id} icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openAmend(c)} aria-label="تعديل العقد بتاريخ سريان" title="تعديل العقد بتاريخ سريان" />
          <IconButton data-testid={TESTIDS.e3.close} data-row-key={c.id} icon={<Ban className="w-3.5 h-3.5" />} onClick={() => openClose(c)} aria-label="إنهاء العقد بتاريخ" title="إنهاء العقد بتاريخ" disabled={c.status !== 'active'} />
        </div>
      ),
    },
  ]

  return (
    <Page
      screen={screen}
      icon={<GitMerge className="w-4 h-4" />}
      actions={
        <div className="flex items-center gap-2">
          {canReadAssignments && personId && (
            <Button
              variant="secondary"
              icon={<GanttChartSquare className="w-3.5 h-3.5" />}
              onClick={() => navigate(`${R5_PATH}?${new URLSearchParams({ person: personId }).toString()}`)}
            >
              إسنادات الروستر
            </Button>
          )}
          <Button data-testid={TESTIDS.e3.addContract} variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} shortcut="Ctrl+N" onClick={openAdd}>
            إضافة عقد جديد
          </Button>
        </div>
      }
      toolbar={
        <>
          <Control label="كما في تاريخ">
            <input
              data-testid={TESTIDS.e3.asOf}
              type="date"
              value={asOf}
              onChange={(e) => { setAsOf(e.target.value); resetPage() }}
              className="num text-xs font-bold bg-transparent border-0 focus:ring-0 focus:outline-none text-slate-800 p-0"
            />
          </Control>
          <div className="h-6 w-px bg-slate-200 mx-1" />
          <div className="min-w-0 flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-800 text-xs">{person.data?.name_ar ?? 'ملف الموظف'}</span>
            {person.data?.master_job_number && <Code className="text-slate-500">{person.data.master_job_number}</Code>}
            <Badge tone="emerald"><Num value={activeCount} kind="int" /> عقود سارية في هذا التاريخ</Badge>
          </div>
        </>
      }
    >
      {contracts.isError && (
        <Callout className="shrink-0" tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم تُحمَّل العقود">
          {messageOf(contracts.error)}
        </Callout>
      )}

      {allowanceFollowUpError && (
        <Callout
          className="shrink-0"
          tone="red"
          icon={<AlertTriangle className="w-4 h-4" />}
          title="حُفظ العقد، لكن رُفض البدل"
        >
          {allowanceFollowUpError} — افتح «بدلات العقد» على الصفّ لإعادة المحاولة.
        </Callout>
      )}

      {warnings.length > 0 && (
        <Callout
          className="shrink-0"
          tone="amber"
          icon={<AlertTriangle className="w-4 h-4" />}
          title="تنبيه من الخادم — حُفظ العقد"
          right={<RefTag>FR-EMP-2</RefTag>}
        >
          <div className="space-y-1">
            {warnings.map((w, i) => (
              <div key={`${w.contract_id}-${i}`} className="flex flex-wrap items-center gap-1.5">
                <span>{w.message_ar}</span>
                <span className="font-bold">{contractLabel(rows.find((candidate) => candidate.id === w.contract_id))}</span>
              </div>
            ))}
          </div>
        </Callout>
      )}

      {amendResult && (
        <Callout
          className="shrink-0"
          tone="emerald"
          icon={<CheckCircle2 className="w-4 h-4" />}
          title={'corrected' in amendResult
            ? 'اعتُمد التصحيح من بداية العقد'
            : 'اعتُمد التعديل — صفّان بتاريخين، بلا يوم مشترك'}
          right={<RefTag>{'corrected' in amendResult ? 'N-6 / FR-EMP-6' : 'FR-EMP-6 / DD-9'}</RefTag>}
        >
          {'corrected' in amendResult ? (
            <div className="space-y-1">
              <div className="font-bold">{contractLabel(amendResult.corrected)}</div>
              <div className="text-[11px]">
                تم تصحيح العقد نفسه من <Code>{fmtDate(amendResult.corrected.effective_from)}</Code>.
                القيمة المسجلة قبل التصحيح: {' '}
                {amendResult.before.pay_rate === undefined
                  ? <span className="text-slate-300">—</span>
                  : <Num value={amendResult.before.pay_rate} bold />}
                {' '}والقيمة بعده: {' '}
                {amendResult.corrected.pay_rate === undefined
                  ? <span className="text-slate-300">—</span>
                  : <Num value={amendResult.corrected.pay_rate} bold />}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="border border-emerald-200 rounded p-2 bg-white/60">
                <div className="micro">العقد المُغلق</div>
                <div className="font-bold">{contractLabel(amendResult.closed)}</div>
                <div className="text-[11px]">
                  بالقيمة{' '}
                  {amendResult.closed.pay_rate === undefined
                    ? <span className="text-slate-300">—</span>
                    : <Num value={amendResult.closed.pay_rate} bold />}{' '}
                  حتى <Code>{amendResult.closed.effective_to ? fmtDate(amendResult.closed.effective_to) : '—'}</Code>
                </div>
              </div>
              <div className="border border-emerald-200 rounded p-2 bg-white/60">
                <div className="micro">العقد الجديد</div>
                <div className="font-bold">{contractLabel(amendResult.successor)}</div>
                <div className="text-[11px]">
                  بالقيمة{' '}
                  {amendResult.successor.pay_rate === undefined
                    ? <span className="text-slate-300">—</span>
                    : <Num value={amendResult.successor.pay_rate} bold />}{' '}
                  من <Code>{fmtDate(amendResult.successor.effective_from)}</Code>
                </div>
              </div>
            </div>
          )}
        </Callout>
      )}

      <div className="shrink-0 grid grid-cols-1 lg:grid-cols-3 gap-3">
        <Callout tone="amber" icon={<GitMerge className="w-4 h-4" />} title="العقود المتزامنة هي الحالة الطبيعية" right={<RefTag>FR-EMP-2 / FR-EMP-16</RefTag>}>
          يُحتسب الأجر والفوترة لكل عقد على حدة. الخادم وحده يقرر ما يُرفض: تطابق (الموقع، القسم،
          المسمى) في فترة متداخلة يُرفض بـ 409 على حقول التاريخ، وما هو أوسع من ذلك يُحفظ ويعود مع
          تنبيه كهرماني يسمّي العقد الآخر.
        </Callout>
        <Callout tone="blue" icon={<ShieldCheck className="w-4 h-4" />} title="حتمية العقد الأساسي" right={<RefTag>PRD-INV-20 / BR-9c</RefTag>}>
          تُقتطع اشتراكات الضمان الاجتماعي وأقساط السلف من العقد الأساسي المحدد بنجمة
          ({contractLabel(primaryContract)}) حصراً، ويمنع النظام تكرار الخصم على أي عقد ثانوي.
        </Callout>
        <Callout tone="slate" icon={<DollarSign className="w-4 h-4" />} title="التسعير المزدوج" right={<RefTag>BR-15 / FR-BIL-1</RefTag>}>
          تُحسب الرواتب وفق ريت العامل الداخلي، وتصدر الفواتير وفق ريت الفوترة المعتمد لكل عقد —
          وكلاهما نصّ عشري كما أرسله الخادم، بلا أي تقريب في المتصفح (INV-5).
        </Callout>
      </div>

      <Card
        className="shrink-0"
        title="قائمة العقود المرتبطة بالموظف"
        icon={<GitMerge className="w-3.5 h-3.5" />}
        refId="PRD-INV-9"
        bodyClass="p-0"
        footer={
          <span className="flex items-center justify-between gap-2">
            <RowCount n={totalRowCount} label="عقد" />
            <span className="flex items-center gap-2">
              <Pager data-testid={TESTIDS.e3.pager} page={page} limit={limit} totalRowCount={totalRowCount} onPage={setPage} />
              <span className="text-[10px] text-slate-500 flex items-center gap-1">
              <Star className="w-3 h-3 text-amber-500 fill-amber-500" /> العقد الأساسي المعتمد للاستقطاعات المركزية
              </span>
            </span>
          </span>
        }
      >
        <DataTable rowTestId={TESTIDS.e3.row}
          cols={contractCols}
          rows={rows}
          rowKey={(c) => c.id}
          rowTone={(c) => (c.status !== 'active' ? 'muted' : c.is_primary ? 'info' : undefined)}
          totals={contracts.data?.totals}
          totalRowCount={totalRowCount}
          className="max-h-[42vh]"
          empty={contracts.isPending ? 'جارٍ التحميل…' : 'لا يوجد أي عقد ساري في هذا التاريخ'}
        />
      </Card>

      {/*
        PD-673 R9 / §12.0b **Detect** — the remediation list, on the one screen whose
        unit is the CONTRACT. It lives here rather than on a new read screen because
        §12.0b's remedy is «clear the flag, or move THIS contract to monthly fixed pay»:
        both halves are actions on the two pages this one links to, and a list of
        contracts with no way to act on them is a report nobody opens twice.

        The COUNT comes from the server's own `total_row_count` and never from
        `rows.length`, because the report is unpaged by design (a data-quality list
        truncated by a client page size is a list you fix half of).
      */}
      {canReadContracts && (
        <Card
          className="shrink-0"
          title="تعارضات إعداد الإعفاء من البصمة"
          icon={<AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
          refId="PD-673"
          bodyClass="p-0"
          footer={<RowCount n={exemptConflicts.data?.total_row_count ?? 0} label="تعارض" />}
        >
          {exemptConflicts.isError ? (
            <div className="p-3">
              <Callout tone="red" title="تعذّر تحميل قائمة التعارضات">
                {messageOf(exemptConflicts.error)}
              </Callout>
            </div>
          ) : personConflicts.length === 0 ? (
            <p className="p-3 text-sm text-slate-500" data-testid={TESTIDS.e3.exemptConflictsEmpty}>
              {exemptConflicts.isPending
                ? 'جارٍ الفحص…'
                : 'لا يوجد تعارض في إعداد الإعفاء من البصمة لهذا الموظف في التاريخ المحدد.'}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100" data-testid={TESTIDS.e3.exemptConflicts}>
              {personConflicts.map((row) => (
                <li
                  key={row.employment_contract_id}
                  data-testid={TESTIDS.e3.exemptConflictRow}
                  data-row-key={row.employment_contract_id}
                  className="px-3 py-2 text-sm flex flex-col gap-0.5"
                >
                  <span className="font-semibold text-amber-900">
                    {exemptConflictVerdictAr(row.reason)}
                  </span>
                  <span className="text-xs text-slate-600">
                    وحدة الأجر المعتمدة: {PAY_RATE_KIND_AR[row.pay_rate_kind] ?? 'غير محددة'} —
                    ساري من {fmtDate(row.effective_from)}
                    {row.effective_to ? ` إلى ${fmtDate(row.effective_to)}` : ''}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    المعالجة: امسح علامة «معفى من البصمة» من ملف الموظف، أو انقل هذا العقد إلى أجر شهري
                    ثابت تحت سياسة الإعفاء بالراتب الثابت.
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card className="shrink-0" title="المخطط الزمني للعقود" icon={<CalendarRange className="w-3.5 h-3.5" />} refId="§6.2" actions={<YearStepper value={year} onChange={setYear} />}>
        <div className="space-y-2">
          {/* PRD §6.0(3): the month axis stays LTR — Jan leftmost, ascending rightwards. */}
          <div dir="ltr" className="grid grid-cols-12 gap-1 text-[10px] text-center font-semibold text-slate-500 pb-1 border-b border-slate-100">
            {MONTHS_SHORT.map((m, i) => (
              <div key={m} className="num">{m} {String(i + 1).padStart(2, '0')}</div>
            ))}
          </div>
          <div className="space-y-2 pt-1">
            {rows.length === 0 && (
              <div className="text-[11px] text-slate-400 text-center py-3">لا يوجد عقد لعرضه على المحور الزمني</div>
            )}
            {rows.map((c) => {
              const [s, e] = monthRange(c.effective_from, c.effective_to, year)
              return (
                <div key={c.id} className="flex items-center gap-2">
                  <div className="w-40 text-[10px] font-bold text-slate-600 truncate">{contractLabel(c)}</div>
                  <div dir="ltr" className="flex-1 grid grid-cols-12 gap-1 h-5 bg-slate-50 rounded p-0.5 border border-slate-200">
                    <div
                      dir="rtl"
                      className={cn(
                        'text-white text-[9px] rounded flex items-center justify-center font-bold px-2 truncate',
                        c.status !== 'active' ? 'bg-slate-400' : c.is_primary ? 'bg-blue-500/90' : 'bg-amber-500/90',
                      )}
                      style={{ gridColumn: `${s} / ${e + 1}` }}
                    >
                      {c.is_primary ? 'العقد الأساسي' : 'عقد ثانوي'} — {c.attendance_type}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          <div className="text-[10px] text-slate-500 bg-slate-50 p-1.5 rounded border border-slate-200 flex items-center gap-1.5 mt-2">
            <Info className="w-3 h-3 text-slate-400 shrink-0" />
            المدى نصف مفتوح <Code>[from, to)</Code>: العقد المُغلق في تاريخ ما لا يشترك ولو بيوم واحد
            مع الإصدار التالي له المفتوح في التاريخ نفسه.
          </div>
        </div>
      </Card>

      {/* ── add a contract ─────────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.addDialog}
        open={!!addForm}
        onClose={() => setAddForm(null)}
        title="إضافة عقد عمل تشغيلي جديد"
        icon={<PlusCircle className="w-4 h-4 text-blue-400" />}
        footer={
          <>
            <span className="text-[10px] text-slate-500 ml-auto">التداخل يقرّره الخادم — لا يُرفض شيء في المتصفح.</span>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAddForm(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.submitAdd} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAdd} disabled={createContract.isPending}>
              تثبيت العقد
            </Button>
          </>
        }
      >
        {addForm && (
          <>
            {createContract.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم حفظ العقد">
                <div className="space-y-1">
                  {/* PD-673 R9 / §12.0b — the same refusal E-2 shows, chosen BY CODE. A
                      flagged person cannot be given a daily/hourly contract, and the two-step
                      remedy (clear the flag on the person, then save the contract) is the ONLY
                      route: this codebase's contract writes cannot also clear the flag in one
                      request (`fingerprint-exempt-write-guard.ts` records that stopped item). */}
                  <div>{exemptRefusalAr(createContract.error) ?? messageOf(createContract.error)}</div>
                  {overlappingContractId && (
                    <div className="flex items-center gap-1.5">
                      <span>العقد المتداخل:</span>
                      <span className="font-bold">{contractLabel(rows.find((candidate) => candidate.id === overlappingContractId))}</span>
                    </div>
                  )}
                </div>
              </Callout>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Field label="الموقع" required>
                <SearchSelect data-testid={TESTIDS.e3.site} value={addForm.site_id} onChange={(site_id) => setAddForm({ ...addForm, site_id, department_id: '', work_package_id: '' })} options={siteOptions} aria-label="الموقع" emptyLabel="اختر الموقع" />
              </Field>
              <Field label="القسم">
                <SearchSelect data-testid={TESTIDS.e3.department} value={addForm.department_id} onChange={(department_id) => setAddForm({ ...addForm, department_id })} options={departmentOptions} aria-label="القسم" emptyLabel="اختر القسم" />
              </Field>
              <Field label="المسمى الوظيفي" required>
                <SearchSelect data-testid={TESTIDS.e3.jobTitle} value={addForm.job_title_id} onChange={(job_title_id) => setAddForm({ ...addForm, job_title_id, grade_id: '' })} options={jobTitleOptions} aria-label="المسمى الوظيفي" emptyLabel="اختر المسمى" />
              </Field>
            </div>

            <Field label="الدرجة" hint="اختياري — اترك «بدون درجة» ليُسعَّر العقد من خانة كل الدرجات في A-4">
              <Select data-testid={TESTIDS.e3.grade} value={addForm.grade_id} disabled={!addForm.job_title_id}
                onChange={(e) => setAddForm({ ...addForm, grade_id: e.target.value })}>
                <option value="">بدون درجة — يُسعَّر من خانة كل الدرجات</option>
                {gradesForTitle(addForm.job_title_id).map((grade) => (
                  <option key={grade.id} value={grade.id}>{gradeOptionLabel(grade.id)}</option>
                ))}
              </Select>
            </Field>

            <Field label="حزمة العمل" hint="اختياري — تُعرض الحزم السارية للعميل والموقع في تاريخ السريان">
              <Select data-testid={TESTIDS.e3.workPackage} value={addForm.work_package_id}
                onChange={(e) => setAddForm({ ...addForm, work_package_id: e.target.value })}>
                <option value="">بدون حزمة عمل</option>
                {addPackageChoices.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}{option.hint ? ` · ${option.hint}` : ''}</option>
                ))}
              </Select>
              {addPackages.isError
                ? <span data-testid={TESTIDS.e3.workPackageError} className="block text-[10px] text-red-600">تعذّر تحميل حزم العمل</span>
                : !addForm.work_package_id && <span data-testid={TESTIDS.e3.workPackageHint} className="block text-[10px] text-amber-700">بدون حزمة عمل لن يُفوتر هذا العقد</span>}
            </Field>

            <Field label="رمز العمل على الجهاز" hint="اختياري — يربط بصمة العامل بالعقد الصحيح">
              <Input
                data-testid={TESTIDS.e3.deviceWorkCode}
                value={addForm.device_work_code}
                onChange={(e) => setAddForm({ ...addForm, device_work_code: e.target.value })}
                maxLength={60}
              />
            </Field>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-blue-50/50 border border-blue-200 rounded p-2 space-y-2">
                <span className="text-[10px] font-bold text-blue-900 block">طرف الموظف والراتب</span>
                <Field label="نوع الدوام" required>
                  <Select
                    data-testid={TESTIDS.e3.attendanceType}
                    value={addForm.attendance_type}
                    onChange={(e) => {
                      const attendance_type = e.target.value
                      // مقطوع is never eligible, and the server refuses the pair. Clearing
                      // it HERE means the box the operator ticked visibly unticks itself
                      // instead of the save coming back 422 about a box that still looks on.
                      setAddForm({
                        ...addForm,
                        attendance_type,
                        overtime_eligible:
                          addForm.overtime_eligible && overtimeAllowedFor(attendance_type),
                      })
                    }}
                  >
                    {ATT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </Select>
                </Field>
                <Field
                  label={`ريت أجر الموظف (JOD/${PAY_RATE_KIND_AR[addRateKind] ?? '—'})`}
                  required
                  hint="نصّ عشري كما يخزّنه العمود — لا يُحوَّل إلى رقم في المتصفح"
                >
                  <Input data-testid={TESTIDS.e3.payRate} numeric value={addForm.pay_rate} onChange={(e) => setAddForm({ ...addForm, pay_rate: e.target.value })} />
                </Field>
                {/* The three the client ruled denominate themselves and the label says so.
                    مقطوع he was never asked about, so the operator states it rather than
                    the form guessing — the guess is what put `monthly` in one file and
                    `ساعة` in another. */}
                {!payRateKindIsLocked(addForm.attendance_type) && (
                  <Field label="وحدة الأجر" required hint="«مقطوع» لم يُحسم بعد — حدّدها بنفسك">
                    <Select
                      data-testid={TESTIDS.e3.payRateKind}
                      value={addForm.pay_rate_kind}
                      aria-label="وحدة الأجر"
                      onChange={(e) => setAddForm({ ...addForm, pay_rate_kind: e.target.value as PayRateKind })}
                    >
                      {PAY_RATE_KINDS.map((k) => (
                        <option key={k} value={k}>{PAY_RATE_KIND_AR[k] ?? k}</option>
                      ))}
                    </Select>
                  </Field>
                )}
              </div>
              <div className="bg-purple-50/50 border border-purple-200 rounded p-2 space-y-2">
                <span className="text-[10px] font-bold text-purple-900 block">أهلية العمل الإضافي</span>
                <Checkbox
                  data-testid={TESTIDS.e3.overtimeEligible}
                  label="مؤهل للعمل الإضافي"
                  checked={addForm.overtime_eligible}
                  disabled={!overtimeAllowedFor(addForm.attendance_type)}
                  onChange={(e) => setAddForm({ ...addForm, overtime_eligible: e.target.checked })}
                />
                {!overtimeAllowedFor(addForm.attendance_type) && (
                  <div className="text-[10px] text-purple-900">
                    «{addForm.attendance_type}» مبلغ متفق عليه عن العمل لا عن الساعات، فلا عمل إضافي عليه.
                  </div>
                )}
                <div className="text-[10px] text-slate-500 pt-2 border-t border-purple-200">
                  سعر البيع للعميل لا يُدخَل من هنا: هو في العقد التجاري وقائمة الأسعار (A-1، A-4)،
                  ويراه فريق العقود والمالية.
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <Field label="ساري من تاريخ" required>
                <Input
                  data-testid={TESTIDS.e3.effectiveFrom}
                  type="date"
                  numeric
                  value={addForm.effective_from}
                  onChange={(e) => {
                    const effective_from = e.target.value
                    setAddForm({
                      ...addForm,
                      effective_from,
                    })
                  }}
                  aria-invalid={addDateInvalid ? 'true' : undefined}
                  aria-describedby={addDateInvalid ? ADD_DATE_ERROR_ID : undefined}
                  className={cn(addDateInvalid && 'border-red-400 bg-red-50/60')}
                />
                {addDateInvalid && (
                  <span id={ADD_DATE_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                    {messageOf(createContract.error)}
                    {overlappingContractId ? ` — ${contractLabel(rows.find((candidate) => candidate.id === overlappingContractId))}` : ''}
                  </span>
                )}
              </Field>
              <Field label="ساري إلى تاريخ (اختياري)">
                <Input
                  data-testid={TESTIDS.e3.effectiveTo}
                  type="date"
                  numeric
                  value={addForm.effective_to}
                  onChange={(e) => setAddForm({ ...addForm, effective_to: e.target.value })}
                  aria-invalid={addDateInvalid ? 'true' : undefined}
                  aria-describedby={addDateInvalid ? ADD_DATE_TO_ERROR_ID : undefined}
                  className={cn(addDateInvalid && 'border-red-400 bg-red-50/60')}
                />
                {addDateInvalid && (
                  <span id={ADD_DATE_TO_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                    الفترة هي ما رفضه الخادم — عدّل التواريخ أو القسم أو المسمى.
                  </span>
                )}
              </Field>
              <div className="flex items-center pt-4">
                <Checkbox
                  data-testid={TESTIDS.e3.isPrimary}
                  label={<span className="flex items-center gap-1"><Star className="w-3 h-3 text-amber-500" /> تعيين كعقد أساسي</span>}
                  checked={addForm.is_primary}
                  onChange={(e) => setAddForm({ ...addForm, is_primary: e.target.checked })}
                />
              </div>
            </div>

            {/* E2E-R02-003 — the recurring allowance the contract carries. Optional, and
                created as its own row over the contract's window; it is never added to the
                rate above, because payroll prices the two as separate lines (PD-371). */}
            <div className="bg-amber-50/60 border border-amber-200 rounded p-2 space-y-2">
              <Checkbox
                data-testid={TESTIDS.e3.addAllowanceToggle}
                label={<span className="flex items-center gap-1"><Coins className="w-3 h-3 text-amber-600" /> بدل متكرر على هذا العقد (اختياري — لا يُدمج مع الأجر الأساسي)</span>}
                checked={addForm.allowance.enabled}
                onChange={(e) => setAddForm({ ...addForm, allowance: { ...addForm.allowance, enabled: e.target.checked } })}
              />
              {addForm.allowance.enabled && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <Field label="نوع البدل" required>
                      <Select
                        data-testid={TESTIDS.e3.addAllowanceScope}
                        value={addForm.allowance.scope}
                        onChange={(e) => setAddForm({ ...addForm, allowance: { ...addForm.allowance, scope: e.target.value as AddForm['allowance']['scope'] } })}
                      >
                        {CONTRACT_ALLOWANCE_SCOPE_TYPES.map((scope) => (
                          <option key={scope} value={scope}>{CONTRACT_ALLOWANCE_SCOPE_LABEL_AR[scope]}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="مبلغ البدل (JOD/شهر)" required hint="يُسعَّر حسب نوعه — ولا يُضاف إلى الأجر الأساسي">
                      <Input
                        data-testid={TESTIDS.e3.addAllowanceAmount}
                        numeric
                        value={addForm.allowance.amount}
                        onChange={(e) => setAddForm({ ...addForm, allowance: { ...addForm.allowance, amount: e.target.value } })}
                      />
                    </Field>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    <Field label="ملاحظة">
                      <Input
                        data-testid={TESTIDS.e3.addAllowanceNote}
                        value={addForm.allowance.note}
                        onChange={(e) => setAddForm({ ...addForm, allowance: { ...addForm.allowance, note: e.target.value } })}
                      />
                    </Field>
                    <Field label="السبب" required hint="سجّل لماذا يُمنح هذا البدل — يُحفظ في محضر التدقيق">
                      <Input
                        data-testid={TESTIDS.e3.addAllowanceReason}
                        value={addForm.allowance.reason}
                        onChange={(e) => {
                          setAddForm({ ...addForm, allowance: { ...addForm.allowance, reason: e.target.value } })
                          if (e.target.value.trim()) setAddAllowanceReasonMissing(false)
                        }}
                        aria-invalid={addAllowanceReasonMissing ? 'true' : undefined}
                        className={cn(addAllowanceReasonMissing && 'border-red-400 bg-red-50/60')}
                      />
                      {addAllowanceReasonMissing && (
                        <span className="block text-[10px] text-red-600 mt-0.5">السبب إلزامي عند إضافة بدل.</span>
                      )}
                    </Field>
                  </div>
                  {createAllowance.isError && (
                    <span className="block text-[10px] text-red-600">{messageOf(createAllowance.error)}</span>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </Modal>

      {/* ── amend: close plus successor ────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.amendDialog}
        open={!!amendForm}
        onClose={() => setAmendForm(null)}
        title={amendForm ? `تعديل العقد: ${contractLabel(amendForm.contract)}` : 'تعديل العقد'}
        icon={<Edit3 className="w-4 h-4 text-blue-400" />}
        refId={amendForm?.correction_from_start ? 'N-6 / FR-EMP-6' : 'FR-EMP-6 / DD-9'}
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAmendForm(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.submitAmend} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAmend} disabled={amendContract.isPending}>
              اعتماد التعديل
            </Button>
          </>
        }
      >
        {amendForm && (
          <>
            <Checkbox
              data-testid={TESTIDS.e3.correctRateFromStart}
              checked={amendForm.correction_from_start}
              onChange={(event) => {
                const correction_from_start = event.target.checked
                setAmendCorrectionMissing(false)
                setAmendForm({
                  ...amendForm,
                  correction_from_start,
                  memo_date: '',
                  effective_from: correction_from_start ? amendForm.contract.effective_from : '',
                  work_package_changed: false,
                  grade_changed: false,
                })
              }}
              label="تصحيح من بداية العقد"
            />

            {amendForm.correction_from_start ? (
              <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="تصحيح موثّق من بداية العقد">
                يصحّح الأجر أو حزمة العمل أو الدرجة في العقد نفسه من يوم بدايته الأصلي، مع تسجيل القيم
                والسبب واسم منفّذه. لا يُقبل إذا كانت الفترة مطروحة للإقفال أو مقفلة؛ بعد الإقفال يُستخدم
                مسار الفروقات.
              </Callout>
            ) : (
              <Callout tone="blue" icon={<Info className="w-4 h-4" />} title="التعديل إغلاق وخلَف">
                يُدفع يوم المذكرة بالأجر القديم، فيبدأ سريان القيمة الجديدة في اليوم التالي للمذكرة
                (DD-9). يُغلق العقد الحالي في ذلك التاريخ ويُفتح خلَفه فيه، فلا يشتركان بيوم واحد.
              </Callout>
            )}

            {amendContract.isError && amendContract.error.code !== 'PeriodProposed' && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم التعديل">
                {exemptRefusalAr(amendContract.error) ?? messageOf(amendContract.error)}
                {/* The reasons no box below can carry (`changes`, `pay_rate_kind`): without
                    them the operator reads only the envelope's generic «فشل التحقق». */}
                {fieldErrorsOf(amendContract.error)
                  .filter((entry) => !entry.path.endsWith('effective_from'))
                  .map((entry) => (
                    <div key={`${entry.path}:${entry.code ?? ''}`}>{entry.message_ar ?? entry.message_en}</div>
                  ))}
              </Callout>
            )}

            {!amendForm.correction_from_start && Object.keys(shapeCorrectionsFor(amendForm.contract)).length > 0 && (
              <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="يُصحَّح العقد مع هذا التعديل">
                {shapeCorrectionsFor(amendForm.contract).pay_rate_kind && (
                  <div>
                    هذا العقد محفوظ بأجر لكل «{PAY_RATE_KIND_AR[amendForm.contract.pay_rate_kind]}»، وعقد
                    «{amendForm.contract.attendance_type}» أجره لكل
                    «{PAY_RATE_KIND_AR[shapeCorrectionsFor(amendForm.contract).pay_rate_kind!]}».
                  </div>
                )}
                {shapeCorrectionsFor(amendForm.contract).overtime_eligible === false && (
                  <div>عقد «{amendForm.contract.attendance_type}» غير مؤهل للعمل الإضافي.</div>
                )}
                <div>العقد الجديد يُحفظ صحيحاً، ويكفي ذلك وحده للتعديل ولو بقي الريت كما هو.</div>
              </Callout>
            )}

            {amendForm.correction_from_start ? (
              <Field label="أول يوم للتصحيح — بداية العقد الأصلية" required>
                <Input
                  data-testid={TESTIDS.e3.amendEffectiveFrom}
                  type="date"
                  numeric
                  value={amendForm.contract.effective_from}
                  readOnly
                  aria-invalid={amendDateError ? 'true' : undefined}
                  aria-describedby={amendDateError ? AMEND_DATE_ERROR_ID : undefined}
                  className={cn(amendDateError && 'border-red-400 bg-red-50/60')}
                />
                {amendDateError && (
                  <span id={AMEND_DATE_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                    {amendDateError.message_ar ?? amendDateError.message_en ?? ''}
                  </span>
                )}
              </Field>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <Field label="تاريخ المذكرة" hint="التاريخ المكتوب على المذكرة — لا تاريخ السريان">
                  <Input
                    data-testid={TESTIDS.e3.amendMemoDate}
                    type="date"
                    numeric
                    value={amendForm.memo_date}
                    onChange={(e) =>
                      setAmendForm({
                        ...amendForm,
                        memo_date: e.target.value,
                        effective_from: dayAfter(e.target.value),
                      })
                    }
                  />
                </Field>
                <Field label="أول يوم بالقيمة الجديدة (تاريخ السريان)" required>
                  <Input
                    data-testid={TESTIDS.e3.amendEffectiveFrom}
                    type="date"
                    numeric
                    value={amendForm.effective_from}
                    onChange={(e) => setAmendForm({ ...amendForm, effective_from: e.target.value })}
                    aria-invalid={amendDateError ? 'true' : undefined}
                    aria-describedby={amendDateError ? AMEND_DATE_ERROR_ID : undefined}
                    className={cn(amendDateError && 'border-red-400 bg-red-50/60')}
                  />
                  {amendDateError && (
                    <span id={AMEND_DATE_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                      {amendDateError.message_ar ?? amendDateError.message_en ?? ''}
                    </span>
                  )}
                </Field>
              </div>
            )}

            <>
                <Field
                  label="حزمة العمل"
                  hint={amendForm.correction_from_start
                    ? 'الحزمة المختارة تصبح سارية من بداية العقد'
                    : 'اتركها كما هي ليرثها العقد الخلف؛ اختر «بدون حزمة عمل» لمسحها'}
                >
              <Select data-testid={TESTIDS.e3.amendWorkPackage} value={amendForm.work_package_id ?? ''}
                onChange={(e) => {
                  const work_package_id = e.target.value || null
                  setAmendCorrectionMissing(false)
                  setAmendForm({
                    ...amendForm,
                    work_package_id,
                    work_package_changed: work_package_id !== (amendForm.contract.work_package_id ?? null),
                  })
                }}>
                <option value="">بدون حزمة عمل</option>
                {inheritedPackageId && (
                  <option value={inheritedPackageId}>
                    {inheritedPackageLabel}{!inheritedPackageChoice ? ' (الحالية — غير متاحة للاختيار الجديد)' : ''}
                  </option>
                )}
                {amendPackageChoices.filter((option) => option.value !== inheritedPackageId).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}{option.hint ? ` · ${option.hint}` : ''}</option>
                ))}
              </Select>
              {amendPackages.isError
                ? <span data-testid={TESTIDS.e3.amendWorkPackageError} className="block text-[10px] text-red-600">تعذّر تحميل حزم العمل</span>
                : !amendForm.work_package_id && <span data-testid={TESTIDS.e3.amendWorkPackageHint} className="block text-[10px] text-amber-700">بدون حزمة عمل لن يُفوتر هذا العقد</span>}
                </Field>

                <Field
                  label="الدرجة"
                  hint={amendForm.correction_from_start
                    ? 'الدرجة المختارة تصبح سارية من بداية العقد'
                    : 'اترك الدرجة كما هي ليرثها العقد الخلف؛ اختر «بدون درجة» لمسحها'}
                >
              <Select data-testid={TESTIDS.e3.amendGrade} value={amendForm.grade_id}
                onChange={(e) => {
                  const grade_id = e.target.value || null
                  setAmendCorrectionMissing(false)
                  setAmendForm({
                    ...amendForm,
                    grade_id: grade_id ?? '',
                    grade_changed: grade_id !== amendForm.contract.grade_id,
                  })
                }}>
                <option value="">بدون درجة — يُسعَّر من خانة كل الدرجات</option>
                {inheritedGradeId && !amendGradeOptions.some((grade) => grade.id === inheritedGradeId) && (
                  <option value={inheritedGradeId}>{gradeOptionLabel(inheritedGradeId)} (الدرجة الحالية)</option>
                )}
                {amendGradeOptions.map((grade) => (
                  <option key={grade.id} value={grade.id}>{gradeOptionLabel(grade.id)}</option>
                ))}
              </Select>
                </Field>
            </>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field
                label={amendForm.correction_from_start ? 'الأجر الصحيح من بداية العقد' : 'ريت أجر الموظف الجديد'}
                hint={amendForm.correction_from_start
                  ? 'غيّر الأجر أو حزمة العمل أو الدرجة؛ السبب إلزامي وسيُسجّل في التدقيق'
                  : 'اتركه فارغاً إذا لم يتغيّر'}
                required={false}
              >
                <Input
                  data-testid={TESTIDS.e3.amendPayRate}
                  numeric
                  value={amendForm.pay_rate}
                  onChange={(e) => {
                    setAmendForm({ ...amendForm, pay_rate: e.target.value })
                    if (e.target.value.trim()) setAmendCorrectionMissing(false)
                  }}
                />
              </Field>
              <Callout tone="slate" icon={<Info className="w-4 h-4" />} title="سعر البيع ليس من هنا">
                ريت الفوترة للعميل يُدار من العقد التجاري وقائمة الأسعار (A-1، A-4)، ولا يُعدَّل من ملف
                الموظف. التعديل هنا لا يمسّه.
              </Callout>
            </div>
            {amendCorrectionMissing && (
              <span id={AMEND_CORRECTION_ERROR_ID} data-testid={TESTIDS.e3.amendCorrectionError} className="block text-[10px] text-red-600 mt-1">
                غيّر الأجر أو حزمة العمل أو الدرجة قبل اعتماد التصحيح.
              </span>
            )}

            <Field label="السبب" required hint="التعديل إجراء حسّاس يُسجَّل في محضر التدقيق (spec §7)">
              <Textarea
                data-testid={TESTIDS.e3.amendReason}
                value={amendForm.reason}
                onChange={(e) => {
                  setAmendForm({ ...amendForm, reason: e.target.value })
                  if (e.target.value.trim()) setReasonMissing(false)
                }}
                aria-invalid={reasonMissing ? 'true' : undefined}
                aria-describedby={reasonMissing ? AMEND_REASON_ERROR_ID : undefined}
                className={cn(reasonMissing && 'border-red-400 bg-red-50/60')}
              />
              {reasonMissing && (
                <span id={AMEND_REASON_ERROR_ID} className="block text-[10px] text-red-600 mt-0.5">
                  {amendForm.correction_from_start
                    ? 'السبب إلزامي، وسيُحفظ مع القيمة السابقة والجديدة في محضر التدقيق.'
                    : 'السبب إلزامي — «لماذا تغيّر أجر هذا الرجل؟» سؤال يُسأل بعد سنة.'}
                </span>
              )}
            </Field>
          </>
        )}
      </Modal>

      {/* ── administrative device work-code correction ────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.correctDeviceWorkCodeDialog}
        open={!!deviceWorkCodeCorrectionForm}
        onClose={() => setDeviceWorkCodeCorrectionForm(null)}
        title={deviceWorkCodeCorrectionForm ? `تصحيح رمز العمل على الجهاز: ${contractLabel(deviceWorkCodeCorrectionForm.contract)}` : 'تصحيح رمز العمل على الجهاز'}
        icon={<Edit3 className="w-4 h-4 text-blue-500" />}
        refId="FR-EMP-15 / §5.1"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setDeviceWorkCodeCorrectionForm(null)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.e3.submitDeviceWorkCodeCorrection}
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              onClick={submitDeviceWorkCodeCorrection}
              disabled={correctDeviceWorkCode.isPending}
            >
              حفظ التصحيح
            </Button>
          </>
        }
      >
        {deviceWorkCodeCorrectionForm && (
          <div className="space-y-3">
            <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="تصحيح إداري موثّق على العقد نفسه">
              يسجّل النظام الرمز السابق والجديد واسم المنفّذ والوقت والسبب. لا يتغيّر تاريخ العقد أو الأجر،
              وتبقى الفترات المغلقة والرواتب المثبتة محمية. قد يعاد إسناد السجلات غير المحسومة في الفترات المفتوحة.
            </Callout>
            {correctDeviceWorkCode.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم التصحيح">
                {messageOf(correctDeviceWorkCode.error)}
                {fieldErrorsOf(correctDeviceWorkCode.error).map((entry) => (
                  <div key={`${entry.path}:${entry.code ?? ''}`}>{entry.message_ar ?? entry.message_en}</div>
                ))}
              </Callout>
            )}
            <Field label="رمز العمل الجديد على الجهاز" required hint="يُستخدم الرمز أولاً عند إسناد البصمات إلى عقود العامل">
              <Input
                data-testid={TESTIDS.e3.correctDeviceWorkCodeValue}
                value={deviceWorkCodeCorrectionForm.device_work_code}
                onChange={(e) => setDeviceWorkCodeCorrectionForm({ ...deviceWorkCodeCorrectionForm, device_work_code: e.target.value })}
                aria-invalid={!deviceWorkCodeCorrectionForm.device_work_code.trim() ? 'true' : undefined}
              />
            </Field>
            <Field label="سبب التصحيح" required hint="اكتب السبب بالعربية؛ سيظهر في سجل العقد ومحضر التدقيق">
              <Textarea
                data-testid={TESTIDS.e3.correctDeviceWorkCodeReason}
                value={deviceWorkCodeCorrectionForm.reason}
                onChange={(e) => {
                  setDeviceWorkCodeCorrectionForm({ ...deviceWorkCodeCorrectionForm, reason: e.target.value })
                  if (e.target.value.trim().length >= 3) setDeviceWorkCodeCorrectionReasonMissing(false)
                }}
                aria-invalid={deviceWorkCodeCorrectionReasonMissing ? 'true' : undefined}
              />
              {deviceWorkCodeCorrectionReasonMissing && (
                <span className="block text-[10px] text-red-600 mt-0.5">سبب التصحيح مطلوب، اكتب سبباً واضحاً بالعربية.</span>
              )}
            </Field>
          </div>
        )}
      </Modal>

      {/* ── readable audit history for the contract's device work code ── */}
      <Modal
        data-testid={TESTIDS.e3.deviceWorkCodeHistoryDialog}
        open={!!deviceWorkCodeHistoryContract}
        onClose={() => setDeviceWorkCodeHistoryContract(null)}
        title={deviceWorkCodeHistoryContract ? `سجل رمز العمل على الجهاز: ${contractLabel(deviceWorkCodeHistoryContract)}` : 'سجل رمز العمل على الجهاز'}
        icon={<History className="w-4 h-4 text-slate-500" />}
        refId="سجل تدقيق العقد"
        footer={<Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setDeviceWorkCodeHistoryContract(null)}>إغلاق</Button>}
      >
        {deviceWorkCodeHistory.isLoading ? (
          <div className="text-sm text-slate-500">جارٍ تحميل سجل التصحيحات…</div>
        ) : deviceWorkCodeHistory.isError ? (
          <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر تحميل السجل">
            {messageOf(deviceWorkCodeHistory.error)}
          </Callout>
        ) : (deviceWorkCodeHistory.data?.rows.length ?? 0) === 0 ? (
          <div data-testid={TESTIDS.e3.deviceWorkCodeHistory} className="rounded-lg border border-slate-200 p-3 text-sm text-slate-500">
            لا توجد تصحيحات سابقة لرمز العمل على الجهاز.
          </div>
        ) : (
          <ol data-testid={TESTIDS.e3.deviceWorkCodeHistory} className="space-y-2">
            {deviceWorkCodeHistory.data!.rows.map((entry) => (
              <li key={entry.audit_id} className="rounded-lg border border-slate-200 p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2 font-semibold">
                  <span>الرمز السابق:</span><Code>{entry.previous_code ?? '—'}</Code>
                  <span>الرمز الجديد:</span><Code>{entry.new_code ?? '—'}</Code>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {entry.actor_display_name ?? entry.actor_id ?? 'مستخدم'} · {new Date(entry.corrected_at).toLocaleString('ar-JO')}
                </div>
                <p className="mt-1 text-slate-700">{entry.reason}</p>
              </li>
            ))}
          </ol>
        )}
      </Modal>

      {/* ── close a contract ───────────────────────────────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.closeDialog}
        open={!!closeForm}
        onClose={() => setCloseForm(null)}
        title={closeForm ? `إنهاء العقد: ${contractLabel(closeForm.contract)}` : 'إنهاء العقد'}
        icon={<Ban className="w-4 h-4 text-red-400" />}
        refId="PD-39 / INV-10"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setCloseForm(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.confirmClose} variant="danger" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitClose} disabled={closeContract.isPending}>
              تأكيد الإنهاء
            </Button>
          </>
        }
      >
        {closeForm && (
          <>
            <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="الإنهاء صفّ بتاريخ، لا حذف">
              تاريخ الإغلاق هو <strong>أول يوم لا يكون فيه العقد سارياً</strong> (PD-39): «انتهى مع
              تموز» تعني <Code>2026-07-01</Code> لا <Code>2026-06-30</Code>. لا حذف نهائي في النظام
              (INV-10) — يبقى الصفّ بتاريخه.
            </Callout>

            {closeContract.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم الإنهاء">
                {messageOf(closeContract.error)}
              </Callout>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field label="تاريخ الإغلاق (أول يوم غير ساري)" required>
                <Input data-testid={TESTIDS.e3.closeDate} type="date" numeric value={closeForm.effective_to} onChange={(e) => setCloseForm({ ...closeForm, effective_to: e.target.value })} />
              </Field>
              <Field label="السبب" required hint="رمز من دليل الأسباب — لا نصّ حر، حتى تبقى الأسباب قابلة للعدّ">
                <Select data-testid={TESTIDS.e3.closeReason} value={closeForm.reason_code_id} onChange={(e) => setCloseForm({ ...closeForm, reason_code_id: e.target.value })}>
                  <option value="">— اختر سبباً —</option>
                  {(reasonCodes.data?.rows ?? []).map((r) => (
                    <option key={r.id} value={r.id}>{r.name_ar}</option>
                  ))}
                </Select>
              </Field>
            </div>

            <Field label="ملاحظة">
              <Textarea data-testid={TESTIDS.e3.closeNote} value={closeForm.note} onChange={(e) => setCloseForm({ ...closeForm, note: e.target.value })} />
            </Field>
          </>
        )}
      </Modal>

      {/* ── recurring allowances (E2E-R02-003) ─────────────────────────── */}
      <Modal
        data-testid={TESTIDS.e3.allowancesDialog}
        open={!!allowanceContract}
        onClose={() => setAllowanceContract(null)}
        title={allowanceContract ? `بدلات العقد: ${contractLabel(allowanceContract)}` : 'بدلات العقد'}
        icon={<Coins className="w-4 h-4 text-amber-500" />}
        refId="§2.8 / PD-371"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAllowanceContract(null)}>إغلاق</Button>
            <Button data-testid={TESTIDS.e3.addAllowance} variant="primary" icon={<PlusCircle className="w-3.5 h-3.5" />} onClick={allowanceForm ? () => setAllowanceForm(null) : openAllowanceAdd}>
              {allowanceForm ? 'إلغاء الإضافة' : 'إضافة بدل'}
            </Button>
          </>
        }
      >
        {allowanceContract && (
          <>
            <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="البدل مبلغ منفصل عن الأجر الأساسي">
              يُحفظ البدل صفّاً مستقلاً بتاريخ سريان (PD-371)، فلا يُدمج مع الأجر الأساسي، ويظهر في
              السلب كبندٍ خاص. «عام» يُحتسب بنسبة أيام العمل، و«شخصي» و«بحسب الغرض» مبلغ ثابت.
            </Callout>

            {allowances.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="لم تُحمَّل البدلات">
                {messageOf(allowances.error)}
              </Callout>
            )}

            {(createAllowance.isError || amendAllowance.isError || endAllowance.isError || voidAllowance.isError) && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="رفض الخادم العملية">
                {messageOf(createAllowance.error ?? amendAllowance.error ?? endAllowance.error ?? voidAllowance.error)}
              </Callout>
            )}

            <div className="border border-slate-200 rounded overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 text-[10px]">
                  <tr>
                    <th className="text-right p-2">النوع</th>
                    <th className="text-right p-2">المبلغ</th>
                    <th className="text-right p-2">السريان</th>
                    <th className="text-right p-2">ملاحظة</th>
                    <th className="text-center p-2">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {(allowances.data?.rows ?? []).length === 0 && (
                    <tr><td colSpan={5} className="p-3 text-center text-slate-400">
                      {allowances.isPending ? 'جارٍ التحميل…' : 'لا يوجد بدل على هذا العقد'}
                    </td></tr>
                  )}
                  {(allowances.data?.rows ?? []).map((row) => {
                    const live = allowanceIsLive(row, asOf)
                    return (
                      <tr key={row.id} data-testid={TESTIDS.e3.allowanceRow} data-row-key={row.id} className={cn('border-t border-slate-100', !live && 'text-slate-400')}>
                        <td className="p-2">
                          <Badge tone={live ? 'amber' : 'slate'}>{allowanceScopeLabelAr(row.scope)}</Badge>
                          {row.voided_at !== null
                            ? <span className="text-[10px] mr-1">ملغى</span>
                            : !live && <span className="text-[10px] mr-1">منتهٍ</span>}
                        </td>
                        <td className="p-2"><Num value={row.amount} bold /></td>
                        <td className="p-2">
                          <Code>{fmtDate(row.valid_from)}</Code>
                          {' — '}
                          {row.valid_to ? <Code>{fmtDate(row.valid_to)}</Code> : 'مستمر'}
                        </td>
                        <td className="p-2 text-[11px]">
                          {row.void_reason
                            ? <span>سبب الإلغاء: {row.void_reason}</span>
                            : row.note ?? '—'}
                        </td>
                        <td className="p-2">
                          <div className="flex items-center justify-center gap-1">
                            <IconButton data-testid={TESTIDS.e3.allowanceAmend} data-row-key={row.id} icon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openAllowanceAmend(row)} aria-label="تعديل البدل بتاريخ سريان" title="تعديل البدل بتاريخ سريان" disabled={!live} />
                            <IconButton data-testid={TESTIDS.e3.allowanceEnd} data-row-key={row.id} icon={<Ban className="w-3.5 h-3.5" />} onClick={() => openAllowanceEnd(row)} aria-label="إنهاء البدل بتاريخ" title="إنهاء البدل بتاريخ" disabled={!live} />
                            {row.voided_at === null && (
                              <IconButton data-testid={TESTIDS.e3.allowanceVoid} data-row-key={row.id} icon={<Ban className="w-3.5 h-3.5" />} onClick={() => openAllowanceVoid(row)} aria-label="إلغاء البدل" title="إلغاء البدل" disabled={voidAllowance.isPending} />
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {allowanceForm && (
              <div className="border border-amber-200 bg-amber-50/50 rounded p-2 space-y-2">
                <span className="text-[10px] font-bold text-amber-900 block">بدل جديد</span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <Field label="نوع البدل" required>
                    <Select data-testid={TESTIDS.e3.allowanceScope} value={allowanceForm.scope} onChange={(e) => setAllowanceForm({ ...allowanceForm, scope: e.target.value as AllowanceForm['scope'] })}>
                      {CONTRACT_ALLOWANCE_SCOPE_TYPES.map((scope) => (
                        <option key={scope} value={scope}>{CONTRACT_ALLOWANCE_SCOPE_LABEL_AR[scope]}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="المبلغ (JOD)" required>
                    <Input data-testid={TESTIDS.e3.allowanceAmount} numeric value={allowanceForm.amount} onChange={(e) => setAllowanceForm({ ...allowanceForm, amount: e.target.value })} />
                  </Field>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <Field label="ساري من تاريخ" required>
                    <Input data-testid={TESTIDS.e3.allowanceFrom} type="date" numeric value={allowanceForm.valid_from} onChange={(e) => setAllowanceForm({ ...allowanceForm, valid_from: e.target.value })} />
                  </Field>
                  <Field label="ساري إلى تاريخ (اختياري)">
                    <Input data-testid={TESTIDS.e3.allowanceTo} type="date" numeric value={allowanceForm.valid_to} onChange={(e) => setAllowanceForm({ ...allowanceForm, valid_to: e.target.value })} />
                  </Field>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <Field label="ملاحظة">
                    <Input data-testid={TESTIDS.e3.allowanceNote} value={allowanceForm.note} onChange={(e) => setAllowanceForm({ ...allowanceForm, note: e.target.value })} />
                  </Field>
                  <Field label="السبب" required>
                    <Input
                      data-testid={TESTIDS.e3.allowanceReason}
                      value={allowanceForm.reason}
                      onChange={(e) => {
                        setAllowanceForm({ ...allowanceForm, reason: e.target.value })
                        if (e.target.value.trim()) setAllowanceReasonMissing(false)
                      }}
                      aria-invalid={allowanceReasonMissing ? 'true' : undefined}
                      className={cn(allowanceReasonMissing && 'border-red-400 bg-red-50/60')}
                    />
                    {allowanceReasonMissing && (
                      <span className="block text-[10px] text-red-600 mt-0.5">السبب إلزامي عند إضافة بدل.</span>
                    )}
                  </Field>
                </div>
                <div className="flex justify-end">
                  <Button data-testid={TESTIDS.e3.submitAllowance} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAllowance} disabled={createAllowance.isPending}>
                    حفظ البدل
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </Modal>

      {/* amend an allowance: close plus successor (DD-9) */}
      <Modal
        data-testid={TESTIDS.e3.allowanceAmendDialog}
        open={!!allowanceAmend}
        onClose={() => setAllowanceAmend(null)}
        title={allowanceAmend ? `تعديل البدل: ${allowanceScopeLabelAr(allowanceAmend.allowance.scope)}` : 'تعديل البدل'}
        icon={<Edit3 className="w-4 h-4 text-blue-400" />}
        refId="FR-EMP-6 / DD-9"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAllowanceAmend(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.submitAllowanceAmend} variant="primary" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAllowanceAmend} disabled={amendAllowance.isPending}>
              اعتماد التعديل
            </Button>
          </>
        }
      >
        {allowanceAmend && (
          <>
            <Callout tone="blue" icon={<Info className="w-4 h-4" />} title="التعديل إغلاق وخلَف، لا تحرير في مكانه">
              يُغلق البدل الحالي في تاريخ السريان ويُفتح بدل جديد بالمبلغ الجديد في اليوم نفسه،
              فلا يشتركان بيوم واحد (DD-9).
            </Callout>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field label="تاريخ المذكرة" hint="التاريخ المكتوب على المذكرة — لا تاريخ السريان">
                <Input
                  data-testid={TESTIDS.e3.allowanceAmendMemoDate}
                  type="date"
                  numeric
                  value={allowanceAmend.memo_date}
                  onChange={(e) => setAllowanceAmend({ ...allowanceAmend, memo_date: e.target.value, effective_from: dayAfter(e.target.value) })}
                />
              </Field>
              <Field label="أول يوم بالمبلغ الجديد" required>
                <Input
                  data-testid={TESTIDS.e3.allowanceAmendEffectiveFrom}
                  type="date"
                  numeric
                  value={allowanceAmend.effective_from}
                  onChange={(e) => setAllowanceAmend({ ...allowanceAmend, effective_from: e.target.value })}
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field label="المبلغ الجديد" hint={`الحالي ${allowanceAmend.allowance.amount}`}>
                <Input data-testid={TESTIDS.e3.allowanceAmendAmount} numeric value={allowanceAmend.amount} onChange={(e) => setAllowanceAmend({ ...allowanceAmend, amount: e.target.value })} />
              </Field>
              <Field label="السبب" required>
                <Textarea
                  data-testid={TESTIDS.e3.allowanceAmendReason}
                  value={allowanceAmend.reason}
                  onChange={(e) => setAllowanceAmend({ ...allowanceAmend, reason: e.target.value })}
                />
              </Field>
            </div>
          </>
        )}
      </Modal>

      {/* end an allowance: a dated close (PD-39) */}
      <Modal
        data-testid={TESTIDS.e3.allowanceEndDialog}
        open={!!allowanceEnd}
        onClose={() => setAllowanceEnd(null)}
        title={allowanceEnd ? `إنهاء البدل: ${allowanceScopeLabelAr(allowanceEnd.allowance.scope)}` : 'إنهاء البدل'}
        icon={<Ban className="w-4 h-4 text-red-400" />}
        refId="PD-39"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAllowanceEnd(null)}>إلغاء</Button>
            <Button data-testid={TESTIDS.e3.confirmAllowanceEnd} variant="danger" icon={<CheckCircle2 className="w-3.5 h-3.5" />} onClick={submitAllowanceEnd} disabled={endAllowance.isPending}>
              تأكيد الإنهاء
            </Button>
          </>
        }
      >
        {allowanceEnd && (
          <>
            <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="الإنهاء صفّ بتاريخ، لا حذف">
              تاريخ الإنهاء هو أول يوم لا يكون فيه البدل سارياً (PD-39). يبقى الصفّ بتاريخه للتاريخ.
            </Callout>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <Field label="تاريخ الإنهاء (أول يوم غير ساري)" required>
                <Input data-testid={TESTIDS.e3.allowanceEndDate} type="date" numeric value={allowanceEnd.effective_to} onChange={(e) => setAllowanceEnd({ ...allowanceEnd, effective_to: e.target.value })} />
              </Field>
              <Field label="السبب" required>
                <Textarea data-testid={TESTIDS.e3.allowanceEndReason} value={allowanceEnd.reason} onChange={(e) => setAllowanceEnd({ ...allowanceEnd, reason: e.target.value })} />
              </Field>
            </div>
          </>
        )}
      </Modal>

      <Modal
        data-testid={TESTIDS.e3.allowanceVoidDialog}
        open={!!allowanceVoid}
        onClose={() => setAllowanceVoid(null)}
        title={allowanceVoid ? 'إلغاء بدل ' + allowanceScopeLabelAr(allowanceVoid.allowance.scope) : 'إلغاء بدل'}
        icon={<Ban className="w-4 h-4 text-red-400" />}
        refId="تصحيح موثّق"
        footer={
          <>
            <Button data-testid={TESTIDS.dialog.cancel} variant="secondary" onClick={() => setAllowanceVoid(null)}>إلغاء</Button>
            <Button
              data-testid={TESTIDS.e3.confirmAllowanceVoid}
              variant="danger"
              icon={<CheckCircle2 className="w-3.5 h-3.5" />}
              onClick={submitAllowanceVoid}
              disabled={voidAllowance.isPending || !allowanceVoid?.reason.trim()}
            >
              تأكيد إلغاء البدل
            </Button>
          </>
        }
      >
        {allowanceVoid && (
          <>
            <Callout tone="amber" icon={<Info className="w-4 h-4" />} title="إلغاء البدل من بدايته">
              لن يدخل هذا البدل في احتساب الرواتب. إذا سبق احتسابه في شهر تمت تسويته أو إقفاله،
              لا يمكن إلغاؤه؛ أنهِه بتاريخ لاحق.
            </Callout>
            {voidAllowance.isError && (
              <Callout tone="red" icon={<AlertTriangle className="w-4 h-4" />} title="تعذّر إلغاء البدل">
                {messageOf(voidAllowance.error)}
              </Callout>
            )}
            <div className="rounded border border-slate-200 bg-slate-50 p-2 text-xs">
              <span>{allowanceScopeLabelAr(allowanceVoid.allowance.scope)}</span>
              {' — '}
              <Num value={allowanceVoid.allowance.amount} />
              {' — من '}
              <Code>{fmtDate(allowanceVoid.allowance.valid_from)}</Code>
            </div>
            <Field label="سبب الإلغاء" required hint="يُحفظ السبب مع الإلغاء في محضر التدقيق">
              <Textarea
                data-testid={TESTIDS.e3.allowanceVoidReason}
                value={allowanceVoid.reason}
                onChange={(e) => {
                  setAllowanceVoid({ ...allowanceVoid, reason: e.target.value })
                  if (e.target.value.trim()) setAllowanceVoidReasonMissing(false)
                }}
                aria-invalid={allowanceVoidReasonMissing ? 'true' : undefined}
              />
              {allowanceVoidReasonMissing && (
                <span className="block text-[10px] text-red-600 mt-0.5">سبب الإلغاء إلزامي.</span>
              )}
            </Field>
          </>
        )}
      </Modal>
    </Page>
  )
}
