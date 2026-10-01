import { lazy, type LazyExoticComponent, type ComponentType } from 'react'

export type Device = 'desktop' | 'touch' | 'dual'
export type ModuleKey = 'admin' | 'employee' | 'roster' | 'attendance' | 'payroll' | 'billing' | 'portal'

export type ScreenDef = {
  id: string
  /**
   * The permission code that gates this screen in the sidebar (spec §5): the API is
   * the security boundary, this is the menu keeping its promise. Shape is
   * `<module>.<entity>.<action>` (a read screen is `.action = read`), matching the
   * `api/test/authz/matrix.ts` permission surface. A READ screen is gated on the read
   * code even when it also writes: the sidebar answers «may this person open it», the
   * API answers «may this person do that», and gating the menu on a write code hides
   * the screen from everybody who may only look at it.
   *
   * P0-T11 INVENTED 74 OF THESE for screens whose modules did not exist yet, and phase
   * 0 carried it forward as «each phase should correct its own screens' codes as the
   * matrix grows» (`STATUS.md`). Phase 2 corrected its twelve: ten of them named a
   * permission NO ROLE HOLDS — `org.holiday.manage`, `rostering.*.manage`,
   * `rostering.matloub.read`, `rostering.yearly_plan.read`, `rostering.flip.run`,
   * `rostering.special_month.manage`, `rostering.client_declaration.manage` — while
   * the landed controllers guard `rostering.holiday.read`, `.pattern.read`,
   * `.projection.read`, `.flip.preview`, `.special_period.read` and `.declaration.read`.
   * `api/test/authz/screen-permissions.spec.ts` now fails on any P0/P1/P2 screen whose
   * code is not in the matrix, so this cannot drift back.
   */
  permission: string
  /**
   * A second code that ALSO opens the screen (PD-34's OR, as the routes do): N-1 is
   * `workflow.notification.read` for staff and `portals.client.view` for the external
   * realm, which can hold no `workflow.*` code (PD-454). The sidebar and the gate accept
   * either; the api's screen-permissions spec checks both against the matrix.
   */
  alsoPermission?: string
  /**
   * E-2 only: the file page has no meaning without a person id, so it is never a
   * destination in its own right — E-1's table (and the merge/onboarding flows that
   * also hand it an id) are. Keeping it out of `navTree()` keeps it out of the sidebar
   * without touching its route, which E-1's row click and F3 lookup still target.
   */
  hideFromNav?: boolean
  titleAr: string
  summary: string
  module: ModuleKey
  group: string
  device: Device
  phase: string
  icon: string
  path: string
  component: LazyExoticComponent<ComponentType<any>>
}

export const MODULES: Record<ModuleKey, { label: string; icon: string; accent: string }> = {
  admin:      { label: 'الإدارة والإعدادات', icon: 'Settings',     accent: 'slate' },
  employee:   { label: 'الموظفون والعقود',   icon: 'Users',        accent: 'blue' },
  roster:     { label: 'الروستر والمطلوب',   icon: 'CalendarRange', accent: 'purple' },
  attendance: { label: 'الدوام والحضور',     icon: 'Fingerprint',  accent: 'emerald' },
  payroll:    { label: 'الرواتب والصرف',     icon: 'Banknote',     accent: 'amber' },
  billing:    { label: 'الفوترة والربحية',   icon: 'ReceiptText',  accent: 'orange' },
  portal:     { label: 'البوابات والتقارير', icon: 'LayoutDashboard', accent: 'cyan' },
}

const p = (m: ModuleKey, f: string) => lazy(() => import(`../pages/${m}/${f}.tsx`))

export const SCREENS: ScreenDef[] = [
  // ── A — Administration & configuration (20) ────────────────────────────────
  { id: 'A-1', permission: 'org.client.read', titleAr: 'العملاء والعقود التجارية', summary: 'العميل، مدة العقد، قائمة الأسعار، قالب الفاتورة، الاعتراف بالعطل، وجه الشهر الخاص للفوترة — كيان مؤرَّخ', module: 'admin', group: 'العملاء والمواقع', device: 'desktop', phase: 'P1', icon: 'Briefcase', path: '/admin/clients', component: p('admin', 'A01Clients') },
  { id: 'A-2', permission: 'org.site.read', titleAr: 'المواقع والأقسام', summary: 'الموقع، البروفايل، الموقع الجغرافي؛ تواريخ فتح وإغلاق القسم، علم خارج العقد الأساسي، تجاوز السعر', module: 'admin', group: 'العملاء والمواقع', device: 'desktop', phase: 'P1', icon: 'MapPinned', path: '/admin/sites', component: p('admin', 'A02Sites') },
  { id: 'A-3', permission: 'org.work_package.read', titleAr: 'حزم العمل وأوامر الشراء', summary: 'العميل، العقد، رقم أمر الشراء، الفترة (FR-BIL-9)', module: 'admin', group: 'العملاء والمواقع', device: 'desktop', phase: 'P1', icon: 'PackageOpen', path: '/admin/work-packages', component: p('admin', 'A03WorkPackages') },
  { id: 'A-4', permission: 'org.price_list.read', titleAr: 'قوائم الأسعار', summary: 'المسمى الفوتري × الدرجة × صنف الساعة ← السعر، مؤرَّخ بالسريان', module: 'admin', group: 'العملاء والمواقع', device: 'desktop', phase: 'P1', icon: 'Tags', path: '/admin/price-lists', component: p('admin', 'A04PriceLists') },
  { id: 'A-5', permission: 'lookups.job_title.read', titleAr: 'المسميات الوظيفية والدرجات', summary: 'المسمى، الدرجة، هل هو مسمى فوتري، الرواتب المؤرَّخة (FR-EMP-6)', module: 'admin', group: 'المرجعيات', device: 'desktop', phase: 'P1', icon: 'IdCard', path: '/admin/job-titles', component: p('admin', 'A05JobTitles') },
  { id: 'A-6', permission: 'lookups.lookup.read', titleAr: 'القوائم المرجعية', summary: 'الجنسيات، أنواع العقود، البنوك (قائمة لا نص حر)، شركات الصرافة، أنواع البدلات، فئات التسويات، البنود غير العمالية، أسباب الضمان الاجتماعي، أسباب السلف', module: 'admin', group: 'المرجعيات', device: 'desktop', phase: 'P1', icon: 'List', path: '/admin/lookups', component: p('admin', 'A06Lookups') },
  { id: 'A-7', permission: 'payroll.leave.manage_types', titleAr: 'أنواع الإجازات', summary: 'الاستحقاق، التراكم، الترحيل والانتهاء، جدول الشرائح، السقف، التوثيق، احتساب الراحة، المنح المباشر (FR-PAY-15)', module: 'admin', group: 'المرجعيات', device: 'desktop', phase: 'P5', icon: 'CalendarOff', path: '/admin/leave-types', component: p('admin', 'A07LeaveTypes') },
  { id: 'A-8', permission: 'rostering.holiday.read', titleAr: 'تقويم العطل الرسمية', summary: 'السنة، التواريخ، البلوك، الطول؛ الاعتراف بالعطلة لكل عميل (BR-22, FR-FRI-11)', module: 'admin', group: 'المرجعيات', device: 'desktop', phase: 'P2', icon: 'CalendarDays', path: '/admin/holidays', component: p('admin', 'A08Holidays') },
  { id: 'A-9', permission: 'rules.rule_set.read', titleAr: 'إصدارات مجموعات القواعد', summary: 'قائمة الإصدارات، الحالة، مدى السريان، الفرق عن السابق، تقرير التشغيل الجاف، التفعيل', module: 'admin', group: 'محرّك القواعد', device: 'desktop', phase: 'P0', icon: 'GitBranch', path: '/admin/rule-sets', component: p('admin', 'A09RuleSets') },
  { id: 'A-10', permission: 'rules.rule.update', titleAr: 'محرّر القواعد', summary: 'بنّاء الاستهداف (الطبقة 1) + الأولوية (الطبقة 2) + القالب والمعاملات (الطبقة 3)', module: 'admin', group: 'محرّك القواعد', device: 'desktop', phase: 'P0', icon: 'SlidersHorizontal', path: '/admin/rule-editor', component: p('admin', 'A10RuleEditor') },
  { id: 'A-11', permission: 'rules.site_profile.read', titleAr: 'بروفايلات المواقع', summary: 'أربعة بروفايلات جاهزة؛ استنساخ وتعديل (الضمانة الرابعة §4.4)', module: 'admin', group: 'محرّك القواعد', device: 'desktop', phase: 'P0', icon: 'Layers', path: '/admin/site-profiles', component: p('admin', 'A11SiteProfiles') },
  { id: 'A-12', permission: 'rules.completeness_check.run', titleAr: 'اكتمال الإعدادات', summary: 'الفجوات والالتباسات والافتراضات الناقصة وانعكاس العلاوات — كل بند موصول بمحرّره، وحاجب للإقفال (§4.6)', module: 'admin', group: 'محرّك القواعد', device: 'desktop', phase: 'P0', icon: 'ShieldAlert', path: '/admin/completeness', component: p('admin', 'A12Completeness') },
  { id: 'A-13', permission: 'iam.user_account.read', titleAr: 'المستخدمون والأدوار والصلاحيات', summary: 'مصفوفة الأدوار، نطاق البيانات، ظهور الحقول (§4.9)', module: 'admin', group: 'الوصول والحوكمة', device: 'desktop', phase: 'P1', icon: 'UserCog', path: '/admin/users', component: p('admin', 'A13Users') },
  { id: 'A-14', permission: 'workflow.approval_chain.read', titleAr: 'سلاسل الاعتماد', summary: 'المحطات لكل عميل/قسم، تفعيل اعتماد العميل، المعتمدون المزدوجون والدوّارون (FR-WFL-1/2)', module: 'admin', group: 'الوصول والحوكمة', device: 'desktop', phase: 'P6', icon: 'Workflow', path: '/admin/approval-chains', component: p('admin', 'A14ApprovalChains') },
  { id: 'A-15', permission: 'attendance.device.manage', titleAr: 'أجهزة البصمة والتسجيل', summary: 'سجل الأجهزة، ربط الرقم التسلسلي بالموقع، مصدر إسناد البطاقة (FR-ATT-10)', module: 'admin', group: 'الأجهزة والدوام', device: 'desktop', phase: 'P3', icon: 'ScanLine', path: '/admin/devices', component: p('admin', 'A15Devices') },
  { id: 'A-16', permission: 'tags.tag.read', titleAr: 'التاغات (الوسوم)', summary: 'كتالوج التاغات، على ماذا ينطبق كل تاغ، العضوية الحالية (§4.1)', module: 'admin', group: 'محرّك القواعد', device: 'desktop', phase: 'P0', icon: 'Tag', path: '/admin/tags', component: p('admin', 'A16Tags') },
  { id: 'A-17', permission: 'attendance.ot_authorisation.manage', titleAr: 'تفويضات العمل الإضافي', summary: 'النطاق، الفترة، سقف الساعات، الوثيقة المرفقة، السبب، المفوِّض؛ وقائمة غير المفوَّض (FR-ATT-6)', module: 'admin', group: 'الأجهزة والدوام', device: 'desktop', phase: 'P3', icon: 'FileCheck2', path: '/admin/ot-authorisations', component: p('admin', 'A17OtAuthorisations') },
  { id: 'A-18', permission: 'iam.external.read', titleAr: 'المستخدمون الخارجيون والتفويضات', summary: 'دعوات ممثلي العميل، تواريخ إعادة التحقق، الكفيل، إنهاء الوصول؛ التفويضات بنطاقها وتواريخها', module: 'admin', group: 'الوصول والحوكمة', device: 'desktop', phase: 'P1 / P6', icon: 'UserPlus', path: '/admin/external-users', component: p('admin', 'A18ExternalUsers') },
  { id: 'A-19', permission: 'workflow.queue_sla.read', titleAr: 'مدد الطوابير والتصعيد', summary: 'لكل نوع طابور: المهلة، جهة التصعيد، هل يحجب الإقفال؛ ولكل محطة: زمن الدوران ودور التصعيد (§5.6)', module: 'admin', group: 'الوصول والحوكمة', device: 'desktop', phase: 'P6', icon: 'AlarmClock', path: '/admin/queue-slas', component: p('admin', 'A19QueueSlas') },
  { id: 'A-20', permission: 'attendance.travel_matrix.manage', titleAr: 'مصفوفة أزمنة التنقّل', summary: 'أزواج المواقع ← أدنى دقائق تنقّل، تغذّي فحص الاستحالة الجغرافية (FR-ATT-5)', module: 'admin', group: 'الأجهزة والدوام', device: 'desktop', phase: 'P3', icon: 'Route', path: '/admin/travel-matrix', component: p('admin', 'A20TravelMatrix') },
  // R2-008 (PD-570): `reason_code` (migration 0004) had a read/create API and a
  // permission pair since phase 0, and no screen — PRD.md:1249/:2095 list reason
  // codes among the lookups "managed from their own screens", but A-06 itself
  // documents that reason codes are NOT one of its seven lookup tabs ("لها مصادرها
  // الخاصة"). A-21 is that own screen: every domain the product's `useReasonCodes()`
  // call sites actually read from, in one place, list + create only (the API has no
  // edit/archive route to wire). PD-571 (owner, 27 Sep 2026): A-21 stays the dedicated
  // editor for OT-authorisation reasons; the `ss` and `advance` domains moved to A-6.
  { id: 'A-21', permission: 'audit.reason_code.read', titleAr: 'رموز الأسباب', summary: 'كتالوج الأسباب المُغلق عبر كل النطاقات — تعديل الدوام، التسويات، الاستقطاعات، الإقفال، الفوترة، دمج الهويات، الرواتب، سير العمل، والعمل الإضافي؛ عرض وإضافة فقط (0004)', module: 'admin', group: 'المرجعيات', device: 'desktop', phase: 'P0', icon: 'MessageSquareText', path: '/admin/reason-codes', component: p('admin', 'A21ReasonCodes') },

  // ── E — Employee & contracts (10) ──────────────────────────────────────────
  { id: 'E-1', permission: 'identity.person.read', titleAr: 'سجل الموظفين', summary: 'الرقم الوظيفي الموحد، الاسم، المواقع، النوع، الحالة — F3 بحث بالرقم الوظيفي', module: 'employee', group: 'ملفات الموظفين', device: 'desktop', phase: 'P1', icon: 'Users', path: '/employee/list', component: p('employee', 'E01EmployeeList') },
  { id: 'E-2', permission: 'identity.person.read', hideFromNav: true, titleAr: 'ملف الموظف', summary: 'الهوية، الرقم الوطني، الجنسية، تاريخ التعيين، بيانات الصرف، أجر التأمين المسجّل، إعفاء البصمة، التاغات والوثائق', module: 'employee', group: 'ملفات الموظفين', device: 'desktop', phase: 'P1', icon: 'UserSquare2', path: '/employee/file', component: p('employee', 'E02EmployeeFile') },
  { id: 'E-3', permission: 'identity.contract.read', titleAr: 'ربط وإدارة العقود المتعددة', summary: 'كل العقود المتزامنة جنباً إلى جنب: المدد، الرواتب، أسعار البيع، أنواع الدوام، أهلية الإضافي؛ وتحذيرات التداخل', module: 'employee', group: 'ملفات الموظفين', device: 'desktop', phase: 'P1', icon: 'GitMerge', path: '/employee/contracts', component: p('employee', 'E03ContractLinking') },
  { id: 'E-4', permission: 'identity.unresolved_badge.read', titleAr: 'ربط معرّفات البصمة', summary: 'البطاقة × الجهاز/الموقع ← الرقم الوظيفي مع فترات الصلاحية؛ والبطاقات غير المحلولة', module: 'employee', group: 'الهوية والربط', device: 'desktop', phase: 'P1', icon: 'Fingerprint', path: '/employee/id-mapping', component: p('employee', 'E04IdMapping') },
  { id: 'E-5', permission: 'identity.merge.read', titleAr: 'دمج السجلات المكرّرة', summary: 'أزواج المرشحين (لا مطابقة بالاسم وحده أبداً)، معاينة ما سينتقل، التنفيذ بسبب موثّق', module: 'employee', group: 'الهوية والربط', device: 'desktop', phase: 'P1', icon: 'Combine', path: '/employee/duplicates', component: p('employee', 'E05DuplicateMerge') },
  { id: 'E-6', permission: 'identity.person.read', titleAr: 'الحساب المالي للموظف', summary: 'السلفة الحالية، السلف القديمة، الرصيد، رصيد الأمانات، أرصدة الإجازات', module: 'employee', group: 'ملفات الموظفين', device: 'desktop', phase: 'P1', icon: 'Wallet', path: '/employee/financial-account', component: p('employee', 'E06FinancialAccount') },
  { id: 'E-7', permission: 'identity.onboarding.read', titleAr: 'التسجيل الميداني', summary: 'صور الوثائق ← ملف مؤقت ← مساعدة OCR ← الاعتماد', module: 'employee', group: 'الحشد والميدان', device: 'touch', phase: 'P1', icon: 'Camera', path: '/employee/field-onboarding', component: p('employee', 'E07FieldOnboarding') },
  { id: 'E-8', permission: 'identity.mobilization.read', titleAr: 'كشف المباشرات (الحشد الجماعي)', summary: 'الاسم، الرقم الوطني، الهوية/الجواز، المهنة والدرجة، الأجر اليومي، تاريخ المباشرة، الجاهزية، الملاحظات', module: 'employee', group: 'الحشد والميدان', device: 'touch', phase: 'P1', icon: 'ClipboardList', path: '/employee/mobilization', component: p('employee', 'E08Mobilization') },
  { id: 'E-9', permission: 'payroll.opening_balance.manage', titleAr: 'الأرصدة الافتتاحية', summary: 'تاريخ الأساس؛ خطط السلف بأقساطها المرحّلة وغير المرحّلة، المحتجز غير المسنَد، الأمانات، الإجازات بمرساها، أجر التأمين، تاريخ التعيين — مع مطابقة على مستوى الخطة', module: 'employee', group: 'الهوية والربط', device: 'desktop', phase: 'P8', icon: 'Scale', path: '/employee/opening-balances', component: p('employee', 'E09OpeningBalances') },
  { id: 'E-10', permission: 'payroll.eos.read', titleAr: 'نهاية الخدمة', summary: 'احتساب الخدمة من تاريخ التعيين، آخر أجر، القالب المطبَّق، الاستحقاق حتى التاريخ، تسوية الإنهاء', module: 'employee', group: 'ملفات الموظفين', device: 'desktop', phase: 'P5', icon: 'DoorOpen', path: '/employee/end-of-service', component: p('employee', 'E10EndOfService') },

  // ── R — Rostering (11) ─────────────────────────────────────────────────────
  { id: 'R-1', permission: 'rostering.shift_type.read', titleAr: 'أنواع الشفتات', summary: 'النافذة، هل يعبر منتصف الليل، الساعات الاسمية، لحظة التسليم', module: 'roster', group: 'تعريف الروستر', device: 'desktop', phase: 'P2', icon: 'Clock', path: '/roster/shift-types', component: p('roster', 'R01ShiftTypes') },
  { id: 'R-2', permission: 'rostering.cycle.read', titleAr: 'تعريفات الدورات', summary: 'الطول، يوم الحد، تسلسل الشفتات (ثابت/متبادل)، قاعدة يوم الانتقال', module: 'roster', group: 'تعريف الروستر', device: 'desktop', phase: 'P2', icon: 'RefreshCw', path: '/roster/cycles', component: p('roster', 'R02Cycles') },
  { id: 'R-3', permission: 'rostering.pattern.read', titleAr: 'سجل الأنماط', summary: 'مُنطَّق بالموقع/القسم والفترة؛ مولَّد مقابل مؤلَّف؛ كاشف التكرار', module: 'roster', group: 'تعريف الروستر', device: 'desktop', phase: 'P2', icon: 'Grid3x3', path: '/roster/patterns', component: p('roster', 'R03Patterns') },
  { id: 'R-4', permission: 'rostering.pattern.read', titleAr: 'الخطة السنوية (الفوسفات)', summary: 'عرض خطة 403 يوم؛ توليد الشرائح الشهرية؛ إظهار انقسامات يوم الحد', module: 'roster', group: 'التخطيط والإسناد', device: 'desktop', phase: 'P2', icon: 'CalendarRange', path: '/roster/yearly-plan', component: p('roster', 'R04YearlyPlan') },
  { id: 'R-5', permission: 'rostering.assignment.read', titleAr: 'خط زمن الإسنادات', summary: 'لكل موظف، مقاطع مؤرَّخة على شريط تقويمي؛ السحب للتقسيم؛ التعارضات محجوبة', module: 'roster', group: 'التخطيط والإسناد', device: 'desktop', phase: 'P2', icon: 'GanttChartSquare', path: '/roster/assignments', component: p('roster', 'R05AssignmentTimeline') },
  { id: 'R-6', permission: 'rostering.flip.preview', titleAr: 'قلب الروستر — تغيير دائم للنمط', summary: 'تغيير دائم لنمط الموظف أو القسم أو الموقع من تاريخ السريان فصاعداً: النمط الجديد، قاعدة يوم الانتقال، السبب؛ معاينة المطلوب وأثر الأجر والكشوف ذات الاعتماد المكتمل أو الجاري التي قد تتأثر', module: 'roster', group: 'التخطيط والإسناد', device: 'touch', phase: 'P2', icon: 'Repeat', path: '/roster/flip', component: p('roster', 'R06Flip') },
  { id: 'R-12', permission: 'rostering.coverage_exception.read', titleAr: 'استثناء تغطية مؤقت', summary: 'موظف يغطي شفت زميل غائب مع شفته ثم يأخذ راحة تعويضية ويعود إلى دورته تلقائياً — إعادة توزيع لساعات الروستر نفسها بعد اعتماد شخص آخر، لا عمل إضافي ولا تغيير للنمط', module: 'roster', group: 'التخطيط والإسناد', device: 'desktop', phase: 'P2', icon: 'Handshake', path: '/roster/coverage-exceptions', component: p('roster', 'R12CoverageExceptions') },
  { id: 'R-7', permission: 'rostering.projection.read', titleAr: 'عرض المطلوب', summary: 'لكل شخص/شهر، مشتق، مع تفصيل المقاطع المنتجة له — للقراءة فقط بحكم البناء؛ يعرض المطلوب وساعات الروستر جنباً إلى جنب', module: 'roster', group: 'المطلوب والفروقات', device: 'desktop', phase: 'P2', icon: 'Sigma', path: '/roster/matloub', component: p('roster', 'R07Matloub') },
  { id: 'R-8', permission: 'rostering.special_period.read', titleAr: 'الأشهر الخاصة', summary: 'الشهر، النمط، القيمة أو النسبة، وجه الرواتب، وجه الفوترة', module: 'roster', group: 'المطلوب والفروقات', device: 'desktop', phase: 'P2', icon: 'CalendarClock', path: '/roster/special-months', component: p('roster', 'R08SpecialMonths') },
  { id: 'R-9', permission: 'rostering.declaration.read', titleAr: 'إعلان روستر العميل', summary: 'خطة العميل المستوردة (D/N/OFF، «12*2») وربطها بالأنماط الداخلية', module: 'roster', group: 'المطلوب والفروقات', device: 'desktop', phase: 'P2', icon: 'FileInput', path: '/roster/client-declaration', component: p('roster', 'R09ClientDeclaration') },
  { id: 'R-10', permission: 'rostering.variance.read', titleAr: 'فروقات الروستر', summary: 'التغطية المعلنة من العميل مقابل تغطية الروستر الفعلية، مسعّرة (BR-24)', module: 'roster', group: 'المطلوب والفروقات', device: 'desktop', phase: 'P2', icon: 'Diff', path: '/roster/variance', component: p('roster', 'R10Variance') },
  { id: 'R-11', permission: 'rostering.transition_day.read', titleAr: 'أيام الانتقال', summary: 'صفوف تجاوز يوم الانتقال التي ولّدها القلب: التاريخ، النمط الخارج والداخل، الساعات، القاعدة المطبّقة — مولَّدة وللقراءة فقط', module: 'roster', group: 'التخطيط والإسناد', device: 'desktop', phase: 'P2', icon: 'ArrowLeftRight', path: '/roster/transition-days', component: p('roster', 'R11TransitionDays') },

  // ── T — Attendance (14) ────────────────────────────────────────────────────
  { id: 'T-1', permission: 'attendance.attendance_record.manage', titleAr: 'شبكة الدوام الشهرية (موظف × يوم)', summary: 'أكثر شاشة استخداماً في النظام. رأس ثابت، عمود اسم مجمَّد، خلايا مضغوطة؛ تلوين دلالي، علامة التعديل اليدوي، علم المصدر — F2 لإدخال الدوام', module: 'attendance', group: 'الكشوف', device: 'dual', phase: 'P3', icon: 'Table2', path: '/attendance/monthly-grid', component: p('attendance', 'T01MonthlyGrid') },
  { id: 'T-2', permission: 'attendance.attendance_record.manage', titleAr: 'كشف الدوام اليومي للقسم', summary: 'قسم واحد، يوم واحد؛ التعبئة المقترحة محمّلة مسبقاً؛ تعديل الاستثناءات فقط؛ التوقيع', module: 'attendance', group: 'الكشوف', device: 'touch', phase: 'P3', icon: 'CalendarCheck', path: '/attendance/daily-sheet', component: p('attendance', 'T02DailySheet') },
  { id: 'T-16', permission: 'workflow.approval.read', titleAr: 'صندوق الاعتماد', summary: 'الكشوف المعادة والمنتظرة، مسار الاعتماد، الإرجاع، الإعادة، السجل والاعتماد الجماعي', module: 'attendance', group: 'الكشوف', device: 'desktop', phase: 'P6', icon: 'Inbox', path: '/attendance/approval-inbox', component: p('attendance', 'T16ApprovalInbox') },
  { id: 'T-3', permission: 'attendance.attendance_record.manage', titleAr: 'كشف الدوام الأسبوعي للقسم', summary: 'نفس اليومي، بمدى أسبوع', module: 'attendance', group: 'الكشوف', device: 'touch', phase: 'P3', icon: 'CalendarRange', path: '/attendance/weekly-sheet', component: p('attendance', 'T03WeeklySheet') },
  { id: 'T-4', permission: 'attendance.attendance_record.read', titleAr: 'شهر الموظف الواحد', summary: 'شخص واحد عبر كل عقوده؛ التقسيم لكل عقد ظاهر', module: 'attendance', group: 'الكشوف', device: 'dual', phase: 'P3', icon: 'UserCheck', path: '/attendance/employee-month', component: p('attendance', 'T04EmployeeMonth') },
  { id: 'T-5', permission: 'attendance.import.run', titleAr: 'وحدة استيراد البصمة', summary: 'قائمة الدفعات، المصدر، النافذة، أعداد الصفوف، المحجوز، تقرير التنظيف، إعادة التشغيل', module: 'attendance', group: 'البصمة والتنظيف', device: 'desktop', phase: 'P3', icon: 'Import', path: '/attendance/import', component: p('attendance', 'T05ImportConsole') },
  { id: 'T-15', permission: 'attendance.import_template.read', titleAr: 'إدارة قوالب الاستيراد', summary: 'قوالب النظام والمخصصة، الإصدارات، الربط المرئي، وتنزيل نماذج الملفات', module: 'attendance', group: 'البصمة والتنظيف', device: 'desktop', phase: 'P3', icon: 'FileCog', path: '/attendance/import-templates', component: p('attendance', 'T15ImportTemplates') },
  { id: 'T-6', permission: 'attendance.punch.manage', titleAr: 'فاحص البصمات', summary: 'البصمات الخام لشخص/يوم، قرارات الاقتران، الثواني الدقيقة، الإصلاح المطبَّق ومن طبّقه', module: 'attendance', group: 'البصمة والتنظيف', device: 'desktop', phase: 'P3', icon: 'Search', path: '/attendance/punch-inspector', component: p('attendance', 'T06PunchInspector') },
  { id: 'T-7', permission: 'attendance.queue.manage', titleAr: 'إجراءات تحت التحقق', summary: 'عشرون نوع طابور: غير مقترن، يتيم، >20 ساعة، إسناد ملتبس، بطاقة مجهولة، تكرار عبر الكشوف، إضافي غير مفوَّض، استحالة جغرافية… مؤرَّخة بمواعيد استحقاق وتصعيد', module: 'attendance', group: 'البصمة والتنظيف', device: 'dual', phase: 'P3', icon: 'ListChecks', path: '/attendance/queues', component: p('attendance', 'T07ReviewQueues') },
  { id: 'T-8', permission: 'attendance.adjustment.create', titleAr: 'إدخال التعديلات والتجاوزات', summary: 'من ← إلى، رمز السبب، الملاحظة، فحص السقف، الفاعل', module: 'attendance', group: 'التعديلات والتوقيع', device: 'touch', phase: 'P3', icon: 'PenLine', path: '/attendance/adjustments', component: p('attendance', 'T08Adjustments') },
  { id: 'T-9', permission: 'attendance.signed_sheet.read', titleAr: 'الكشف اليومي الموقَّع', summary: 'مولَّد بقالب العميل، بخانتَي توقيع الطرفين (FR-ATT-7)', module: 'attendance', group: 'التعديلات والتوقيع', device: 'touch', phase: 'P3', icon: 'FileSignature', path: '/attendance/signed-sheet', component: p('attendance', 'T09SignedSheet') },
  { id: 'T-10', permission: 'attendance.attendance_record.manage', titleAr: 'الالتقاط دون اتصال', summary: 'سطح عمل المشرف حيث «ما فيها بث»: قسم اليوم، التعبئة المقترحة، تعديل الاستثناءات، التوقيع — يعمل كاملاً دون اتصال', module: 'attendance', group: 'الميدان والمزامنة', device: 'touch', phase: 'P3', icon: 'CloudOff', path: '/attendance/offline-capture', component: p('attendance', 'T10OfflineCapture') },
  { id: 'T-11', permission: 'attendance.sync_status.read', titleAr: 'حالة المزامنة والبيانات المرجعية', summary: 'عمق الصادر، آخر مزامنة ناجحة، عمر شريحة الروستر المخزّنة مع تحذير التقادم، التعارضات بانتظار المراجعة', module: 'attendance', group: 'الميدان والمزامنة', device: 'touch', phase: 'P3', icon: 'RefreshCcwDot', path: '/attendance/sync-status', component: p('attendance', 'T11SyncStatus') },
  { id: 'T-12', permission: 'attendance.device_health.read', titleAr: 'صحة الأجهزة', summary: 'لكل جهاز: آخر سحب ناجح، بصمات آخر 24 ساعة، الإخفاقات، تنبيهات الصمت', module: 'attendance', group: 'الميدان والمزامنة', device: 'desktop', phase: 'P3', icon: 'HardDrive', path: '/attendance/device-health', component: p('attendance', 'T12DeviceHealth') },
  { id: 'T-13', permission: 'attendance.roster_mismatch.read', titleAr: 'تعارض الروستر مع الدوام', summary: 'مقارنة ثلاثية: النمط المسنَد مقابل روستر العميل المعلن مقابل البصمات الفعلية، بسماحية قابلة للضبط', module: 'attendance', group: 'الميدان والمزامنة', device: 'desktop', phase: 'P3', icon: 'AlertTriangle', path: '/attendance/roster-mismatch', component: p('attendance', 'T13RosterMismatch') },
  { id: 'T-14', permission: 'attendance.roster_mismatch.read', titleAr: 'الروستر مقابل الفعلي', summary: 'مقارنة الروستر بالفعلي على مستويين: القسم (كل العقود، ساعات الروستر يوماً بيوم مقابل الفعلي، خلايا الانحراف مظلَّلة) والموظف (شهر واحد، صفّان متقابلان لكل عقد)؛ محور الأيام من اليسار إلى اليمين', module: 'attendance', group: 'الميدان والمزامنة', device: 'desktop', phase: 'P3', icon: 'GitCompare', path: '/attendance/roster-vs-actual', component: p('attendance', 'T14RosterVsActual') },

  // ── P — Payroll (13) ───────────────────────────────────────────────────────
  { id: 'P-1', permission: 'payroll.period.read', titleAr: 'لوحة الدورة الشهرية', summary: 'الأقسام × الأشهر، حالة الإقفال، أعداد الطوابير الحاجبة، تنبيه اليوم المستهدف', module: 'payroll', group: 'الدورة والاحتساب', device: 'dual', phase: 'P5', icon: 'LayoutDashboard', path: '/payroll/cycle-dashboard', component: p('payroll', 'P01CycleDashboard') },
  { id: 'P-2', permission: 'payroll.run.compute', titleAr: 'تشغيل الرواتب', summary: 'الاحتساب، النتائج لكل موظف، قائمة الأخطاء والمحجوبين (صافي سالب، انقطاع الاستمرارية، قاعدة مفقودة)', module: 'payroll', group: 'الدورة والاحتساب', device: 'desktop', phase: 'P5', icon: 'Play', path: '/payroll/run', component: p('payroll', 'P02PayrollRun') },
  { id: 'P-3', permission: 'payroll.run.read', titleAr: 'مقارنة الإصدارات', summary: 'إصدار 1 ↔ 2 ↔ 3، لكل موظف، لكل بند، مع الأسباب', module: 'payroll', group: 'الدورة والاحتساب', device: 'desktop', phase: 'P5', icon: 'GitCompare', path: '/payroll/version-diff', component: p('payroll', 'P03VersionDiff') },
  { id: 'P-4', permission: 'payroll.payslip.read', titleAr: 'قسيمة الراتب (السلب)', summary: 'الأساسي · استحقاق الراحة · بدل العطل · الإضافي بأنواعه · البدلات · الاستقطاعات بحصتَي الضمان · الصافي · باقي السلف — مع «لماذا هذا الرقم؟» على كل بند', module: 'payroll', group: 'الدورة والاحتساب', device: 'desktop', phase: 'P5', icon: 'ReceiptText', path: '/payroll/payslip', component: p('payroll', 'P04Payslip') },
  { id: 'P-5', permission: 'payroll.leave.read', titleAr: 'طلبات الإجازات والأرصدة', summary: 'الطلب، الاعتماد، التوثيق، مؤشر السقف عند الرصيد، الشريحة المطبَّقة', module: 'payroll', group: 'الاستحقاقات', device: 'desktop', phase: 'P5', icon: 'CalendarOff', path: '/payroll/leave', component: p('payroll', 'P05Leave') },
  { id: 'P-6', permission: 'payroll.advance.read', titleAr: 'السلف', summary: 'نافذة الطلب، الطلب، المراجعة (المبلغ قابل للتعديل)، الاعتماد، السند، الأقساط، مطابقة دفتر الأستاذ', module: 'payroll', group: 'الاستحقاقات', device: 'desktop', phase: 'P5', icon: 'HandCoins', path: '/payroll/advances', component: p('payroll', 'P06Advances') },
  { id: 'P-7', permission: 'payroll.settlement_component.write', titleAr: 'التسويات والفروقات', summary: 'فئات مصنّفة، مبالغ ± ، الفترة المستهدفة', module: 'payroll', group: 'الاستحقاقات', device: 'desktop', phase: 'P5', icon: 'Scale', path: '/payroll/settlements', component: p('payroll', 'P07Settlements') },
  { id: 'P-8', permission: 'payroll.ss.read', titleAr: 'تقدير الضمان الاجتماعي', summary: 'الأيام المجمّعة عبر الكشوف، أساس التغطية، تحذير الفارق بين الوعاء والأجر الفعلي، التجاوزات', module: 'payroll', group: 'الاستحقاقات', device: 'desktop', phase: 'P5', icon: 'ShieldCheck', path: '/payroll/social-security', component: p('payroll', 'P08SocialSecurity') },
  { id: 'P-9', permission: 'payroll.cycle.read', titleAr: 'دورة التواريخ الحرة', summary: 'إعلان البدء والانتهاء، الشريحة السكانية، حزم العمل وأوامر الشراء، نموذج الأجر، دفعة السلف، أنصاف الأشهر، تسوية واحدة', module: 'payroll', group: 'الصرف والإقفال', device: 'desktop', phase: 'P5', icon: 'CalendarPlus', path: '/payroll/free-date-cycle', component: p('payroll', 'P09FreeDateCycle') },
  { id: 'P-10', permission: 'disbursement.instruction.read', titleAr: 'الصرف وتعليمات الدفع', summary: 'تعليمات الدفع حسب القناة؛ قائمة «موقف» بأرصدة الأمانات؛ التحقق من الحقول المطلوبة لكل قناة؛ تصدير ملف الدفع', module: 'payroll', group: 'الصرف والإقفال', device: 'desktop', phase: 'P5', icon: 'Banknote', path: '/payroll/disbursement', component: p('payroll', 'P10Disbursement') },
  { id: 'P-11', permission: 'payroll.period.read', titleAr: 'إقفال الفترة', summary: 'اقتراح ← اعتماد، القسم × الشهر، اللقطة، إعادة الفتح بسبب؛ بنود الطوابير الحاجبة مصنّفة مع أصحابها', module: 'payroll', group: 'الصرف والإقفال', device: 'desktop', phase: 'P5', icon: 'Lock', path: '/payroll/close', component: p('payroll', 'P11Close') },
  { id: 'P-12', permission: 'payroll.settlement.read', titleAr: 'تجميع التسوية', summary: 'قسائم الشخص — أنصاف دورة التواريخ الحرة والعقود المتزامنة — مجمّعة في تسوية واحدة؛ TRUNC مرة واحدة؛ تعليمة دفع واحدة', module: 'payroll', group: 'الصرف والإقفال', device: 'desktop', phase: 'P5', icon: 'Combine', path: '/payroll/settlement-assembly', component: p('payroll', 'P12SettlementAssembly') },
  { id: 'P-13', permission: 'payroll.transfer.write', titleAr: 'التحويلات الداخلية', summary: '«نقل» و«على راتبه» كحركات نقل صريحة: المصدر، الهدف، الساعات أو المبلغ، من قرّر، السبب', module: 'payroll', group: 'الصرف والإقفال', device: 'desktop', phase: 'P5', icon: 'ArrowRightLeft', path: '/payroll/transfers', component: p('payroll', 'P13Transfers') },

  // ── B — Billing (6) ────────────────────────────────────────────────────────
  { id: 'B-1', permission: 'billing.billing_line.read', titleAr: 'بنود الفوترة', summary: 'الساعات المصنّفة مسعّرة بأسعار البيع؛ علم القابلية للفوترة؛ القسم المحمَّل بالكلفة', module: 'billing', group: 'الفوترة', device: 'desktop', phase: 'P7', icon: 'ListOrdered', path: '/billing/lines', component: p('billing', 'B01BillingLines') },
  { id: 'B-2', permission: 'billing.invoice.manage', titleAr: 'بنّاء الفواتير', summary: 'لكل عميل/حزمة/فترة؛ مجمّعة بالمسمى؛ بنود غير عمالية؛ معاينة القالب', module: 'billing', group: 'الفوترة', device: 'desktop', phase: 'P7', icon: 'FileText', path: '/billing/invoice-builder', component: p('billing', 'B02InvoiceBuilder') },
  { id: 'B-3', permission: 'billing.non_labor_item.manage', titleAr: 'كتالوج البنود غير العمالية', summary: 'مواد، عدد، آليات، سقالات، حراريات بأسعار العقد', module: 'billing', group: 'الفوترة', device: 'desktop', phase: 'P7', icon: 'Boxes', path: '/billing/non-labor', component: p('billing', 'B03NonLabor') },
  { id: 'B-4', permission: 'billing.profitability.read', titleAr: 'الربحية', summary: 'الإيراد مقابل كلفة نفس العمال لكل عقد/حزمة/فترة، شاملاً فجوة الشهر الخاص وفروقات الروستر', module: 'billing', group: 'التحليل', device: 'desktop', phase: 'P7', icon: 'TrendingUp', path: '/billing/profitability', component: p('billing', 'B04Profitability') },
  { id: 'B-5', permission: 'billing.billing_sheet.read', titleAr: 'كشف الفوترة حسب مصدر التصنيف', summary: 'مصدر تصنيف أيام الفترة ومعاملاته؛ ثلاث فئات ساعات لكل موظف؛ تجميع الكشوف اليومية الموقّعة والفارق المحسوب', module: 'billing', group: 'الفوترة', device: 'desktop', phase: 'P7', icon: 'Rows3', path: '/billing/sheet', component: p('billing', 'B05BillingSheet') },
  { id: 'B-6', permission: 'billing.credit_note.manage', titleAr: 'الإشعارات الدائنة وتعديل الفواتير', summary: 'تصحيحات على فاتورة صادرة: السجل المصدر، البند المعدِّل، رمز السبب، معتمد ثانٍ، الوثيقة الناتجة', module: 'billing', group: 'الفوترة', device: 'desktop', phase: 'P7', icon: 'FileMinus2', path: '/billing/credit-notes', component: p('billing', 'B06CreditNotes') },
  { id: 'B-7', permission: 'billing.quotation.view', titleAr: 'عروض الأسعار', summary: 'قائمة العروض ومحرّر المسوّدات (بنود حسب النوع، منتقي أشخاص لبنود الأشخاص)؛ إرسال ورفض واستبدال؛ القبول يفتح معاينة الصفوف قبل التأكيد', module: 'billing', group: 'الفوترة', device: 'desktop', phase: 'P7', icon: 'FileSignature', path: '/billing/quotations', component: p('billing', 'B07Quotations') },

  // ── C / S / RP / N — Portals & reporting (8) ──────────────────────────────
  { id: 'C-1', permission: 'portals.client.view', titleAr: 'بوابة العميل — الكشف اليومي', summary: 'مُنطَّقة، اعتماد/رفض مع سبب، السجل؛ «اعتماد الكل عدا المؤشَّر» مع ذكر العدد على الزر', module: 'portal', group: 'بوابة العميل', device: 'touch', phase: 'P6', icon: 'Building2', path: '/portal/client-daily', component: p('portal', 'C01ClientDaily') },
  { id: 'C-2', permission: 'portals.client.view', titleAr: 'بوابة العميل — الكشف الشهري', summary: 'نفس اليومي، بمدى شهر', module: 'portal', group: 'بوابة العميل', device: 'touch', phase: 'P6', icon: 'CalendarCheck2', path: '/portal/client-monthly', component: p('portal', 'C02ClientMonthly') },
  { id: 'S-1', permission: 'workflow.employee.view', titleAr: 'بوابة الموظف', summary: 'بياناته، دوامه، قسيمته، رصيد سلفته، طلب إجازة', module: 'portal', group: 'بوابة الموظف', device: 'touch', phase: 'P6', icon: 'Smartphone', path: '/portal/employee', component: p('portal', 'S01EmployeePortal') },
  { id: 'N-1', permission: 'workflow.notification.read', alsoPermission: 'portals.client.view', titleAr: 'مركز الإشعارات', summary: 'الإشعارات داخل النظام هي القناة الوحيدة: الإسنادات، التصعيدات، الرفوضات، تغيّر حالة الإقفال، تنبيهات صمت الأجهزة', module: 'portal', group: 'الإشعارات', device: 'desktop', phase: 'P6', icon: 'Bell', path: '/portal/notifications', component: p('portal', 'N01Notifications') },
  { id: 'RP-1', permission: 'reporting.report_definition.manage', titleAr: 'مصمّم التقارير', summary: 'اختيار الحقول والمرشّحات وتجميع النتائج ومراجعة الإجماليات', module: 'portal', group: 'التقارير', device: 'desktop', phase: 'P8', icon: 'PenTool', path: '/reports/designer', component: p('portal', 'RP1ReportDesigner') },
  { id: 'RP-2', permission: 'reporting.report.run', titleAr: 'مشغّل التقارير والتصدير', summary: 'تشغيل التقارير وجدولتها وتنزيل نتائجها', module: 'portal', group: 'التقارير', device: 'desktop', phase: 'P8', icon: 'Download', path: '/reports/runner', component: p('portal', 'RP2ReportRunner') },
  { id: 'RP-3', permission: 'reporting.exception.read', titleAr: 'سجل الاستثناءات والتجاوزات', summary: 'كل انحراف بفاعله وسببه وفارقه — التقرير الذي يحل محل ~200 خلية غير مرئية', module: 'portal', group: 'التقارير', device: 'desktop', phase: 'P8', icon: 'FileWarning', path: '/reports/exceptions', component: p('portal', 'RP3Exceptions') },
  { id: 'RP-4', permission: 'audit.audit_event.read', titleAr: 'مستكشف سجل التدقيق', summary: 'خط زمن الكيان، قبل/بعد، السبب، الفاعل', module: 'portal', group: 'التقارير', device: 'desktop', phase: 'P8', icon: 'History', path: '/reports/audit', component: p('portal', 'RP4AuditExplorer') },
]

export const SCREEN_BY_ID = Object.fromEntries(SCREENS.map((s) => [s.id, s])) as Record<string, ScreenDef>

/** Sidebar tree: module → group → screens, in declaration order. */
export function navTree() {
  const out: { module: ModuleKey; label: string; icon: string; groups: { label: string; screens: ScreenDef[] }[] }[] = []
  for (const key of Object.keys(MODULES) as ModuleKey[]) {
    const mine = SCREENS.filter((s) => s.module === key && !s.hideFromNav)
    const groups: { label: string; screens: ScreenDef[] }[] = []
    for (const s of mine) {
      let g = groups.find((x) => x.label === s.group)
      if (!g) { g = { label: s.group, screens: [] }; groups.push(g) }
      g.screens.push(s)
    }
    out.push({ module: key, label: MODULES[key].label, icon: MODULES[key].icon, groups })
  }
  return out
}
