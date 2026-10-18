import { createHash } from 'node:crypto'
import { ulid } from 'ulid'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  Money,
  type CreatePaymentFileInput,
  type CreatePaymentFileResponse,
  type PaymentChannel,
  type PaymentFileResponse,
  type RecallPaymentFileInput,
  type VoidPaymentFileInput,
} from '@tajwal/contracts'
import { createAuditWriter } from '../../kernel/audit/index.js'
import { scoped } from '../../kernel/iam/index.js'
import { createLocalVolumeObjectStore } from '../../platform/object-store/index.js'
import { type Tx } from '../../platform/db/tx.js'
import {
  assertNoTransmittedDifferenceForPayrollRuns,
  assertPayrollRunsAllowanceFresh,
} from '../payroll/run/freshness.js'
import type { PaymentFileDownload, PaymentFileService } from './index.js'
import {
  ensureActor,
  FILE_READ_COLUMNS,
  INSTRUCTION_READ_COLUMNS,
  mapFileRow,
  mapInstructionRow,
  run,
  scopeFor,
  type DisbursementWriteContext,
} from './support.js'

/**
 * T13 — `PaymentFileService` (spec §1.7, §2.16; INV-13, INV-9, runbook 4, PD-379).
 *
 * THE FILE QUERY READS `status = 'normal'` ONLY. That is INV-13's whole mechanism: a held or
 * incomplete instruction is invisible to `generate()` BY CONSTRUCTION, not by a filter applied
 * afterwards, and 0510's `payment_instruction_filed_is_normal` is the second rail that makes
 * filing one impossible even if the query ever widened. The file's `scope` NARROWS on the
 * settlement's `period_ref` (the same predicate the P-10 list uses): a file generated for
 * 2026-05 holds May's instructions and nothing from another month, which is why `scope_ref`
 * records the month the file was built for. Generation is also confined to the caller's legal
 * entity (the scoped() predicate).
 *
 * The cost of a transmitted file is a `sha256` of the exact bytes written to the object store
 * (§7 security): a file whose contents can change while its digest stays is not evidence of
 * what a bank received. `instruction_count` and `total` (Money.sum at 2 dp — a SUM, not a
 * truncation) state the row count (INV-9).
 *
 * RECALL (runbook 4) keeps the file row as EVIDENCE of what was transmitted and clears
 * `payment_file_id` on its instructions, which move to «موقف» with a `suspense_balance` row
 * (`source = 'recall'`, `source_ref` = the file id). The money RESURFACES AS فروقات THROUGH
 * that visible suspense balance — the فروقات line itself is a human's P-7 action against the
 * balance, NEVER an automatic line (PD-379). An automatic settlement component would be a money
 * decision nobody made.
 *
 * VOID (E2E-R02-011) is recall's pre-transmission counterpart: a `generated` file is marked
 * `voided` with who/why/when and its instructions are FREED (`payment_file_id = NULL`) so a
 * corrected instruction can be filed again. The row and its bytes stay as history (INV-10);
 * only a generated file voids — a transmitted one is recalled and a terminal one refuses.
 */

function csvField(value: unknown): string {
  const text = value === null || value === undefined ? '' : String(value)
  return `"${text.replaceAll('"', '""')}"`
}

/** One row per instruction, per channel (spec §2.16); money is the 2-dp stored amount. */
function fileContent(
  channel: PaymentChannel,
  instructions: ReadonlyArray<Record<string, unknown>>,
): string {
  const rows = instructions.map((row) => {
    const data = (row['channel_data'] ?? {}) as Record<string, unknown>
    const amount = csvField(row['amount'])
    switch (channel) {
      case 'bank':
        return [csvField(data['bank_id']), csvField(data['iban']), csvField(data['account_name']), amount].join(',')
      case 'cash':
        return [
          csvField(data['voucher_no']),
          csvField(data['cashier_id']),
          csvField(data['signature_key']),
          amount,
        ].join(',')
      case 'exchange_house':
        return [csvField(data['exchange_house']), csvField(data['recipient_reference']), amount].join(',')
      case 'wallet':
        return [csvField(data['provider']), csvField(data['phone']), amount].join(',')
    }
  })
  const header =
    channel === 'bank'
      ? 'bank_id,iban,account_name,amount'
      : channel === 'cash'
        ? 'voucher_no,cashier_id,signature_key,amount'
        : channel === 'exchange_house'
          ? 'exchange_house,recipient_reference,amount'
          : 'provider,phone,amount'
  return `${header}\n${rows.join('\n')}${rows.length > 0 ? '\n' : ''}`
}

const CONTENT_TYPE: Record<PaymentChannel, string> = {
  bank: 'text/csv',
  cash: 'text/csv',
  exchange_house: 'text/csv',
  wallet: 'text/csv',
}

export function createPaymentFileService(): PaymentFileService {
  return {
    async generate(input: CreatePaymentFileInput, ctx): Promise<CreatePaymentFileResponse> {
      const writeCtx = ctx as DisbursementWriteContext
      const scope = scopeFor(writeCtx)
      return run(async (tx) => {
        const instructions = await normalInstructions(tx, input.channel, input.scope, scope)
        // E2E-R02-015: a scope/channel with nothing eligible (already filed, held,
        // incomplete, or simply empty) must not mint a zero-instruction file — the UI
        // disables the control for the same reason, but the server is the rail.
        if (instructions.length === 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا تعليمات مؤهلة للتصدير في هذا النطاق والقناة',
            messageEn:
              `no eligible payment instructions for channel ${input.channel}, scope ${input.scope}; ` +
              'a payment file is never generated empty',
            details: { channel: input.channel, scope: input.scope },
          })
        }
        const { rows: sourceRuns } = await tx.query<{
          payroll_run_id: string
          person_id: string
          period_ref: string
        }>(
          `SELECT DISTINCT p.payroll_run_id, p.person_id, trim(p.period_ref::text) AS period_ref
             FROM settlement s
             JOIN payslip p ON p.id = ANY(s.payslip_ids)
            WHERE s.id = ANY($1::text[])`,
          [instructions.map((row) => String(row['settlement_id']))],
        )
        await assertPayrollRunsAllowanceFresh(
          tx,
          sourceRuns.map((source) => source.payroll_run_id),
          'P-10',
        )
        await assertNoTransmittedDifferenceForPayrollRuns(tx, {
          runIds: sourceRuns.map((source) => source.payroll_run_id),
          subjects: sourceRuns.map((source) => ({
            personId: source.person_id,
            periodRef: source.period_ref,
          })),
          screen: 'P-10',
        })
        const amounts = instructions.map((row) => Money.of(String(row['amount']), 2))
        const total = Money.sum(amounts, 2).toString()
        const id = ulid()
        const bytes = new TextEncoder().encode(fileContent(input.channel, instructions))

        const stored = await createLocalVolumeObjectStore().put({
          bucket: 'payment-files',
          file: {
            bytes,
            contentType: CONTENT_TYPE[input.channel],
            originalName: `payment-file-${id}.csv`,
          },
          uploadedBy: ctx.actorId,
        })

        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(
          `INSERT INTO payment_file
             (id, legal_entity_id, channel, scope_ref, generated_by, storage_key,
              instruction_count, total, status, sha256)
           VALUES ($1, COALESCE($2, default_legal_entity_id()), $3, $4, $5, $6, $7, $8::numeric,
                   'generated', $9)
           RETURNING *`,
          [
            id,
            writeCtx.legalEntityId ?? null,
            input.channel,
            input.scope,
            ctx.actorId,
            stored.key,
            instructions.length,
            total,
            stored.sha256,
          ],
        )
        const fileRow = await lockFile(tx, id, scope)
        const file = mapFileRow(fileRow)

        if (instructions.length > 0) {
          await tx.query(
            `UPDATE payment_instruction SET payment_file_id = $1
              WHERE id = ANY($2::text[]) AND status = 'normal'`,
            [id, instructions.map((row) => String(row['id']))],
          )
        }

        await createAuditWriter().write({
          actorId: ctx.actorId,
          legalEntityId: file.legal_entity_id,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'payment_file',
          entityId: file.id,
          action: 'create',
          before: null,
          after: file as unknown as Record<string, unknown>,
          reason: ctx.reason ?? null,
          reasonCodeId: null,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })

        return { id: file.id, instruction_count: file.instruction_count, total: file.total }
      })
    },

    async export(fileId, ctx): Promise<{ storageKey: string; sha256: string; originalFilename: string | null }> {
      const row = await run(async (tx) => lockFile(tx, fileId, ctx))
      return {
        storageKey: String(row['storage_key']),
        sha256: String(row['sha256']),
        originalFilename: row['original_filename'] === null || row['original_filename'] === undefined
          ? null
          : String(row['original_filename']),
      }
    },

    /**
     * The bytes, with the recorded digest verified BEFORE they leave the server.
     *
     * This is the one route that hands an operator the evidence file a bank received, so
     * the file row's `sha256` — written at generation from the exact bytes put on the
     * volume — is the test the bytes must pass. An object missing from the volume, or
     * bytes whose digest has drifted from that row, is a 409 `PaymentFileUnavailable` and
     * NOT a quiet re-generation: rebuilding the CSV would produce a file that no longer
     * matches the hash the row and the audit trail attest to.
     *
     * The scope read is `lockFile`'s, so a foreign-entity file is the same does-not-exist a
     * missing id is (never a 403). The stored content type comes from the object ledger,
     * the file name from the row the store recorded at upload.
     */
    async download(fileId, ctx): Promise<PaymentFileDownload> {
      const row = await run(async (tx) => lockFile(tx, fileId, ctx))
      const storageKey = String(row['storage_key'])
      const recorded = String(row['sha256'])

      // A voided file is history, not a live file: its bytes remain in the store (evidence
      // that it once existed) but P-10 must not hand them out as if the file still stood.
      if (row['status'] === 'voided') {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.PaymentFileUnavailable,
          status: 409,
          messageAr: 'ملف الدفع ملغى — لا يمكن تنزيله كملف ساري',
          messageEn: `payment file ${fileId} is voided; a voided file is not a live download`,
          details: { file_id: fileId, reason: 'voided' },
        })
      }

      let stored: { bytes: Uint8Array; contentType: string }
      try {
        stored = await createLocalVolumeObjectStore().get(storageKey)
      } catch {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.PaymentFileUnavailable,
          status: 409,
          messageAr: 'ملف الدفع غير متاح — الكائن المخزَّن مفقود ولا يمكن تنزيله',
          messageEn: `payment file ${fileId} is unavailable: stored object ${storageKey} is missing`,
          details: { file_id: fileId, reason: 'missing' },
        })
      }

      const actual = createHash('sha256').update(stored.bytes).digest('hex')
      if (actual !== recorded) {
        throw new DomainError({
          code: DOMAIN_ERROR_CODES.PaymentFileUnavailable,
          status: 409,
          messageAr: 'ملف الدفع غير متاح — بصمة الملف المخزَّن لا تطابق البصمة المسجَّلة',
          messageEn: `payment file ${fileId} is unavailable: stored bytes hash ${actual} does not match recorded ${recorded}`,
          details: { file_id: fileId, reason: 'hash_mismatch' },
        })
      }

      const originalFilename = row['original_filename']
      return {
        bytes: stored.bytes,
        contentType: stored.contentType,
        fileName:
          originalFilename === null || originalFilename === undefined
            ? `payment-file-${fileId}.csv`
            : String(originalFilename),
      }
    },

    async transmit(fileId, ctx): Promise<PaymentFileResponse> {
      const writeCtx = ctx as DisbursementWriteContext
      return run(async (tx) => {
        const file = await lockFile(tx, fileId, scopeFor(writeCtx))
        if (file['status'] !== 'generated') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن إرسال ملف بحالة غير «مُنشأ»',
            messageEn: `payment file ${fileId} is ${String(file['status'])}; only a generated file transmits`,
            details: { status: file['status'] },
          })
        }
        const sourceRunQuery = scoped(
          {
            text: `SELECT DISTINCT p.payroll_run_id, p.person_id,
                          trim(p.period_ref::text) AS period_ref
                     FROM payment_instruction pi
                     JOIN settlement s ON s.id = pi.settlement_id
                     JOIN payslip p ON p.id = ANY(s.payslip_ids)
                    WHERE pi.payment_file_id = $1`,
            values: [fileId],
          },
          scopeFor(writeCtx),
          { legal_entity: 'pi.legal_entity_id' },
        )
        const { rows: sourceRuns } = await tx.query<{
          payroll_run_id: string
          person_id: string
          period_ref: string
        }>(
          sourceRunQuery.text,
          sourceRunQuery.values,
        )
        const sourceRunIds = sourceRuns.map((source) => source.payroll_run_id)
        // Serialize transmit with 1297's input-change update on each frozen source run.
        // If this lock wins first, the transfer commits before the allowance transaction
        // can mark the run and successor freeze will see it. If the input change wins,
        // this waits and the freshness check below refuses the stale file.
        await tx.query(
          `SELECT id FROM payroll_run
            WHERE id = ANY($1::text[])
            ORDER BY id
            FOR UPDATE`,
          [sourceRunIds],
        )
        await assertPayrollRunsAllowanceFresh(
          tx,
          sourceRunIds,
          'P-10',
        )
        await assertNoTransmittedDifferenceForPayrollRuns(tx, {
          runIds: sourceRunIds,
          subjects: sourceRuns.map((source) => ({
            personId: source.person_id,
            periodRef: source.period_ref,
          })),
          screen: 'P-10',
        })
        // E2E-R02-014: a filed instruction is frozen (PD-575) so a newer completed run's
        // refresh never edits its `amount` — it goes stale instead, and `amount <>
        // settlement.net_payable` is exactly that: the file's bytes/hash no longer
        // describe what the settlement now says. Transmitting it would send money the
        // system itself no longer agrees with; void and regenerate is the only way out.
        const { rows: staleRows } = await tx.query<{ n: string }>(
          `SELECT count(*)::text AS n
             FROM payment_instruction pi
             JOIN settlement s ON s.id = pi.settlement_id
            WHERE pi.payment_file_id = $1 AND pi.amount <> s.net_payable`,
          [fileId],
        )
        if (Number(staleRows[0]?.n ?? '0') > 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'ملف الدفع لا يطابق آخر احتساب — ألغِ الملف وأعد التوليد',
            messageEn:
              `payment file ${fileId} no longer matches its instructions' settlements ` +
              '(a newer completed payroll run re-assembled them); void it and regenerate',
            details: { file_id: fileId },
          })
        }
        await tx.query(
         `UPDATE payment_file SET status = 'transmitted', transmitted_at = now()
            WHERE id = $1 RETURNING *`,
          [fileId],
        )
        const updated = mapFileRow(await lockFile(tx, fileId, scopeFor(writeCtx)))
        await auditFile(writeCtx, 'update', updated)
        return { file: updated }
      })
    },

    async recall(fileId, input: RecallPaymentFileInput, ctx): Promise<PaymentFileResponse> {
      const writeCtx = ctx as DisbursementWriteContext
      const scope = scopeFor(writeCtx)
      return run(async (tx) => {
        const file = await lockFile(tx, fileId, scope)
        if (file['status'] !== 'transmitted') {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'لا يمكن استدعاء ملف لم يُرسل بعد',
            messageEn: `payment file ${fileId} is ${String(file['status'])}; only a transmitted file recalls (runbook 4)`,
            details: { status: file['status'] },
          })
        }
        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(
         `UPDATE payment_file
              SET status = 'recalled', recalled_at = now(), recalled_by = $2,
                  recall_reason_code_id = $3
            WHERE id = $1 RETURNING *`,
          [fileId, ctx.actorId, input.reason_code_id],
        )
        const recalled = mapFileRow(await lockFile(tx, fileId, scope))

        const instructions = await fileInstructions(tx, fileId, scope)
        for (const row of instructions) {
          const current = mapInstructionRow(row)
          // E2E-R02-018: a zero-amount row (a file generated before zero-net instructions
          // were excluded) has no money to park — `suspense_balance.amount > 0`. It simply
          // leaves the file and stays a normal instruction.
          if (Money.of(String(current.amount), 2).isZero()) {
            await tx.query('UPDATE payment_instruction SET payment_file_id = NULL WHERE id = $1', [current.id])
            continue
          }
          const suspenseId = ulid()
          await tx.query(
            `INSERT INTO suspense_balance
               (id, legal_entity_id, person_id, amount, reason, source, source_ref)
             VALUES ($1, $2, $3, $4::numeric, 'recall', 'recall', $5)`,
            [suspenseId, current.legal_entity_id, current.person_id, current.amount, fileId],
          )
          // Held, and OUT of the file: `payment_instruction_filed_is_normal` forbids a held
          // instruction in a file, so both move in one UPDATE. The file keeps its count/total.
          await tx.query(
            `UPDATE payment_instruction
                SET status = 'موقف', held_by = $2, held_at = now(),
                    held_reason_code_id = $3, suspense_balance_id = $4, payment_file_id = NULL
              WHERE id = $1`,
            [current.id, ctx.actorId, input.reason_code_id, suspenseId],
          )
        }

        await auditFile(writeCtx, 'update', recalled)
        return { file: recalled }
      })
    },

    /**
     * E2E-R02-011 — cancel a `generated` (not yet transmitted) file.
     *
     * The owner ruling: an instruction inside a generated file must not be edited until its
     * file is voided, because the stored bytes and hash would stop describing the live row.
     * Voiding is the escape hatch: it marks the file `voided` with who/why/when, and FREES
     * its instructions (`payment_file_id = NULL`) so a corrected instruction can be filed
     * again. The file row and its bytes remain as history — never deleted (INV-10).
     *
     * ONLY a `generated` file voids. A `transmitted` file is recalled (runbook 4) — the
     * money is already out and the recall path is what surfaces it — and a `recalled` or
     * `voided` file is already terminal. Each refusal names the path that applies.
     */
    async void(fileId, input: VoidPaymentFileInput, ctx): Promise<PaymentFileResponse> {
      const writeCtx = ctx as DisbursementWriteContext
      const scope = scopeFor(writeCtx)
      return run(async (tx) => {
        const file = await lockFile(tx, fileId, scope)
        if (file['status'] !== 'generated') {
          const status = String(file['status'])
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.BlockingItems,
            status: 409,
            messageAr:
              status === 'transmitted'
                ? 'لا يمكن إلغاء ملف أُرسل — المسار هو الاستدعاء وليس الإلغاء'
                : `لا يمكن إلغاء ملف بحالة «${status}»`,
            messageEn:
              `payment file ${fileId} is ${status}; only a generated file voids ` +
              '(a transmitted file is recalled, E2E-R02-011)',
            details: { status },
          })
        }
        await ensureActor(tx, ctx.actorId, ctx.realm)
        await tx.query(
          `UPDATE payment_file
              SET status = 'voided', voided_at = now(), voided_by = $2, void_reason_code_id = $3
            WHERE id = $1`,
          [fileId, ctx.actorId, input.reason_code_id],
        )
        // Free the instructions so an edited one can be filed again. `payment_file_id IS
        // NULL` is exactly what `normalInstructions` reads, and clearing it cannot trip
        // `payment_instruction_filed_is_normal` (it holds for a NULL file id).
        // E2E-R02-017: a STALE filed instruction (amount frozen while its settlement was
        // refreshed, PD-575) re-syncs to `settlement.net_payable` in the SAME statement —
        // the P5003 trigger compares NEW.amount, so freeing it at the old amount is refused.
        // Voiding is the way out of a stale file: the instruction leaves it at the latest net.
        await tx.query(
          `UPDATE payment_instruction pi
              SET payment_file_id = NULL, amount = s.net_payable
             FROM settlement s
            WHERE pi.payment_file_id = $1 AND s.id = pi.settlement_id`,
          [fileId],
        )
        const voided = mapFileRow(await lockFile(tx, fileId, scope))
        await auditFile(writeCtx, 'update', voided)
        return { file: voided }
      })
    },
  }
}

async function normalInstructions(
  tx: Tx,
  channel: PaymentChannel,
  periodRef: string,
  scope: ReturnType<typeof scopeFor>,
): Promise<Record<string, unknown>[]> {
  const query = scoped(
    {
      text: `SELECT pi.* FROM payment_instruction pi
              JOIN settlement s ON s.id = pi.settlement_id
              WHERE pi.status = 'normal' AND pi.channel = $1 AND pi.payment_file_id IS NULL
                AND s.period_ref = $2
                -- E2E-R02-014 defence in depth: the settlement-refresh hook keeps an
                -- unfiled instruction's amount in lock-step with its settlement, so this
                -- should never exclude anything in practice — but generation itself must
                -- never file a mismatched amount even if that refresh has not run.
                AND pi.amount = s.net_payable
                -- E2E-R02-018: a zero-net person has nothing to pay — a 0.00 row in a bank
                -- file is noise and a 0.00 recall cannot open a suspense balance (amount > 0).
                AND pi.amount > 0`,
      values: [channel, periodRef],
    },
    scope,
    { legal_entity: 'pi.legal_entity_id' },
  )
  const { rows } = await tx.query(query.text, query.values)
  return rows as Record<string, unknown>[]
}

async function fileInstructions(
  tx: Tx,
  fileId: string,
  scope: ReturnType<typeof scopeFor>,
): Promise<Record<string, unknown>[]> {
  const query = scoped(
    {
      text: `SELECT ${INSTRUCTION_READ_COLUMNS}
                   FROM payment_instruction pi
                   JOIN settlement s ON s.id = pi.settlement_id
                   JOIN person p ON p.id = pi.person_id
                   LEFT JOIN user_account held ON held.id = pi.held_by
                   LEFT JOIN user_account released ON released.id = pi.released_by
                   LEFT JOIN payment_file pf ON pf.id = pi.payment_file_id
                  WHERE pi.payment_file_id = $1`,
      values: [fileId],
    },
    scope,
    { legal_entity: 'pi.legal_entity_id' },
  )
  const { rows } = await tx.query(query.text, query.values)
  return rows as Record<string, unknown>[]
}

async function lockFile(
  tx: Tx,
  fileId: string,
  scope: ReturnType<typeof scopeFor>,
): Promise<Record<string, unknown>> {
  const query = scoped(
    {
      text: `SELECT ${FILE_READ_COLUMNS}
               FROM payment_file pf
               LEFT JOIN stored_object so ON so.key = pf.storage_key
               LEFT JOIN user_account generated ON generated.id = pf.generated_by
               LEFT JOIN user_account recalled ON recalled.id = pf.recalled_by
               LEFT JOIN user_account voided ON voided.id = pf.voided_by
              WHERE pf.id = $1`,
      values: [fileId],
    },
    scope,
    { legal_entity: 'pf.legal_entity_id' },
  )
  const { rows } = await tx.query(`${query.text} FOR UPDATE OF pf`, query.values)
  const row = rows[0]
  if (!row) throw new Error(`payment file ${fileId} does not exist`)
  return row as Record<string, unknown>
}

async function auditFile(
  ctx: DisbursementWriteContext,
  action: 'create' | 'update',
  after: ReturnType<typeof mapFileRow>,
): Promise<void> {
  await createAuditWriter().write({
    actorId: ctx.actorId,
    legalEntityId: after.legal_entity_id,
    actorRole: ctx.actorRole,
    realm: ctx.realm,
    entityType: 'payment_file',
    entityId: after.id,
    action,
    before: null,
    after: after as unknown as Record<string, unknown>,
    reason: ctx.reason ?? null,
    reasonCodeId: after.void_reason_code_id ?? after.recall_reason_code_id,
    ip: ctx.ip ?? null,
    station: ctx.station ?? null,
    requestId: ctx.requestId,
  })
}
