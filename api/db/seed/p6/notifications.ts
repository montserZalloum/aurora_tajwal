import { ownerPool } from '../owner-pool.js'
import { userAccountId } from '../p1/keys.js'
import { ANCHOR_NOW, p6Id } from './keys.js'

/**
 * N-1 fixtures (spec §1.4, §2.11, §6; gate.md §3 item 10): one row per
 * `NOTIFICATION_KINDS` value (`packages/contracts/src/workflow/enums.ts`, 0606/0609),
 * addressed to the walk's three users — U-152 (super_admin), U-133 (hr), U-104
 * (payroll_accountant), STATUS.md's dev-walk cast — mixed read/unread.
 *
 * DIRECT ROWS, through the owner pool: these are illustrative UI data for N-1, not the
 * output of a real trigger (the real producers — rejection, escalation, the lifecycle
 * jobs, the delegation service — already write their OWN rows elsewhere in this seed
 * when they run; this module fills in the kinds nothing else triggers, e.g.
 * `assignment`, `sla_breach`, `close_target_alert`, so N-1 has one of every kind to
 * filter on). `notification` is partitioned by `created_at` and append-only by GRANT
 * for the app role (0606) — the owner pool used throughout this seed is unrestricted,
 * same as every other reference table here. `notification_dedupe` is written FIRST,
 * `ON CONFLICT (dedupe_key) DO NOTHING`, the same skip-on-conflict order
 * `notifications/router.ts`'s real `notify()` uses, so a second `pnpm db:seed` adds
 * nothing.
 */

const RECIPIENTS = [userAccountId('U-152'), userAccountId('U-133'), userAccountId('U-104')] as const

type Row = {
  key: string
  kind: string
  severity: 'info' | 'warning' | 'critical'
  recipient: string
  titleAr: string
  bodyAr: string
  entityType: string
  entityId: string
  read: boolean
  ageDays: number
}

const ROWS: Row[] = [
  {
    key: 'assignment-1',
    kind: 'assignment',
    severity: 'info',
    recipient: RECIPIENTS[0],
    titleAr: 'بند جديد في طابورك',
    bodyAr: 'دخل عنصر جديد إلى محطة الموارد البشرية ويحتاج مراجعة.',
    entityType: 'approval_station',
    entityId: p6Id('notification_entity', 'assignment-1'),
    read: true,
    ageDays: 6,
  },
  {
    key: 'escalation-1',
    kind: 'escalation',
    severity: 'warning',
    recipient: RECIPIENTS[0],
    titleAr: 'تصعيد — تجاوز مهلة المحطة',
    bodyAr: 'تجاوز عنصر مهلة الاعتماد المحددة وتم تصعيده إلى رئيس القسم.',
    entityType: 'attendance_record',
    entityId: p6Id('notification_entity', 'escalation-1'),
    read: false,
    ageDays: 1,
  },
  {
    key: 'rejection-1',
    kind: 'rejection',
    severity: 'warning',
    recipient: RECIPIENTS[1],
    titleAr: 'رفض اعتماد يوم عمل',
    bodyAr: 'رُفض يوم عمل واحد بسبب خطأ إدخال — القيد يعود محطة واحدة للخلف بلا تعديل للساعات.',
    entityType: 'attendance_record',
    entityId: p6Id('notification_entity', 'rejection-1'),
    read: true,
    ageDays: 4,
  },
  {
    key: 'close-state-1',
    kind: 'close_state_change',
    severity: 'info',
    recipient: RECIPIENTS[2],
    titleAr: 'تغيّر حالة إقفال قسم',
    bodyAr: 'انتقلت حالة إقفال الدورة من «مفتوح» إلى «مقترح للإقفال».',
    entityType: 'accounting_period',
    entityId: p6Id('notification_entity', 'close-state-1'),
    read: false,
    ageDays: 2,
  },
  {
    key: 'device-silent-1',
    kind: 'device_silent',
    severity: 'warning',
    recipient: RECIPIENTS[0],
    titleAr: 'جهاز بصمة صامت',
    bodyAr: 'لم يُسحب أي بصمة من هذا الجهاز منذ أكثر من اثنتي عشرة ساعة.',
    entityType: 'device',
    entityId: p6Id('notification_entity', 'device-silent-1'),
    read: false,
    ageDays: 1,
  },
  {
    key: 'sla-breach-1',
    kind: 'sla_breach',
    severity: 'critical',
    recipient: RECIPIENTS[1],
    titleAr: 'تجاوز مهلة محطة الاعتماد',
    bodyAr: 'تجاوز يوم عمل مهلة 24 ساعة عند محطة المشرف دون قرار.',
    entityType: 'attendance_record',
    entityId: p6Id('notification_entity', 'sla-breach-1'),
    read: false,
    ageDays: 0,
  },
  {
    key: 'reverification-due-1',
    kind: 'reverification_due',
    severity: 'warning',
    recipient: RECIPIENTS[2],
    titleAr: 'اقتراب موعد إعادة التحقق',
    bodyAr: 'تبقّى سبعة أيام على موعد إعادة التحقق من حساب ممثل خارجي.',
    entityType: 'user_account',
    entityId: p6Id('notification_entity', 'reverification-due-1'),
    read: true,
    ageDays: 7,
  },
  {
    key: 'reverification-lapsed-1',
    kind: 'reverification_lapsed',
    severity: 'critical',
    recipient: RECIPIENTS[0],
    titleAr: 'انتهاء صلاحية التحقق — تم تعليق الحساب',
    bodyAr: 'تجاوز حساب ممثل خارجي موعد إعادة التحقق ولم يُجدَّد، فتم تعليقه.',
    entityType: 'user_account',
    entityId: p6Id('notification_entity', 'reverification-lapsed-1'),
    read: false,
    ageDays: 3,
  },
  {
    key: 'delegation-started-1',
    kind: 'delegation_started',
    severity: 'info',
    recipient: RECIPIENTS[1],
    titleAr: 'بدأ تفويض جديد',
    bodyAr: 'بدأ تفويض «التعدين — شفت A» من المشرف إلى زميله للأسبوع القادم.',
    entityType: 'delegation',
    entityId: p6Id('notification_entity', 'delegation-started-1'),
    read: false,
    ageDays: 0,
  },
  {
    key: 'delegation-ended-1',
    kind: 'delegation_ended',
    severity: 'info',
    recipient: RECIPIENTS[2],
    titleAr: 'انتهى تفويض',
    bodyAr: 'انتهت مدة تفويض تغطية سابق في قسم الإنتاج.',
    entityType: 'delegation',
    entityId: p6Id('notification_entity', 'delegation-ended-1'),
    read: true,
    ageDays: 10,
  },
  {
    key: 'client-pending-1',
    kind: 'client_approval_pending',
    severity: 'warning',
    recipient: RECIPIENTS[1],
    titleAr: 'اعتمادات عميل بانتظار المراجعة',
    bodyAr: 'تجاوزت اعتمادات JPMC المعلّقة مهلة محطة العميل.',
    entityType: 'client_approval',
    entityId: p6Id('notification_entity', 'client-pending-1'),
    read: false,
    ageDays: 2,
  },
  {
    key: 'batch-completed-1',
    kind: 'batch_completed',
    severity: 'info',
    recipient: RECIPIENTS[2],
    titleAr: 'اكتملت دفعة اعتماد',
    bodyAr: 'اعتمدت دفعة واحدة عدداً من أيام العمل باستثناء الأيام المؤشَّرة.',
    entityType: 'approval_batch',
    entityId: p6Id('notification_entity', 'batch-completed-1'),
    read: true,
    ageDays: 5,
  },
  {
    key: 'close-target-1',
    kind: 'close_target_alert',
    severity: 'warning',
    recipient: RECIPIENTS[2],
    titleAr: 'اقتراب يوم استهداف الإقفال',
    bodyAr: 'اقترب يوم استهداف إقفال الدورة الشهرية ولم يُقترح الإقفال بعد.',
    entityType: 'accounting_period',
    entityId: p6Id('notification_entity', 'close-target-1'),
    read: false,
    ageDays: 1,
  },
  {
    key: 'invitation-1',
    kind: 'invitation',
    severity: 'info',
    recipient: RECIPIENTS[0],
    titleAr: 'دعوة ممثل خارجي جديد',
    bodyAr: 'تمت دعوة مديرة حسابات سمنترا كمسؤولة عملاء خارجية جديدة.',
    entityType: 'user_account',
    entityId: p6Id('notification_entity', 'invitation-1'),
    read: true,
    ageDays: 8,
  },
  {
    key: 'contract-expired-1',
    kind: 'contract_expired',
    severity: 'warning',
    recipient: RECIPIENTS[0],
    titleAr: 'انتهاء عقد تجاري',
    bodyAr: 'انتهى عقد تجاري وعُلِّقت حسابات ممثليه الخارجيين المرتبطة به.',
    entityType: 'commercial_contract',
    entityId: p6Id('notification_entity', 'contract-expired-1'),
    read: false,
    ageDays: 3,
  },
]

export async function loadNotifications(): Promise<void> {
  for (const row of ROWS) {
    const dedupeKey = `p6-seed:${row.key}`
    const notificationId = p6Id('notification', row.key)
    const { rowCount } = await ownerPool().query(
      `INSERT INTO notification_dedupe (dedupe_key, notification_id, created_at)
       VALUES ($1, $2, $3::timestamptz - make_interval(days => $4::int))
       ON CONFLICT (dedupe_key) DO NOTHING`,
      [dedupeKey, notificationId, ANCHOR_NOW, row.ageDays],
    )
    if ((rowCount ?? 0) === 0) continue
    await ownerPool().query(
      `INSERT INTO notification
         (id, legal_entity_id, recipient_user_id, kind, severity, title_ar, body_ar,
          entity_type, entity_id, link, created_at, read_at, dedupe_key, source_ref)
       SELECT $1, default_legal_entity_id(), $2, $3, $4, $5, $6, $7, $8, NULL,
              $9::timestamptz - make_interval(days => $10::int),
              CASE WHEN $11 THEN $9::timestamptz - make_interval(days => $10::int) + interval '1 hour' ELSE NULL END,
              $12, '{"source":"p6-seed"}'::jsonb
       ON CONFLICT (id, created_at) DO NOTHING`,
      [
        notificationId,
        row.recipient,
        row.kind,
        row.severity,
        row.titleAr,
        row.bodyAr,
        row.entityType,
        row.entityId,
        ANCHOR_NOW,
        row.ageDays,
        row.read,
        dedupeKey,
      ],
    )
  }
}
