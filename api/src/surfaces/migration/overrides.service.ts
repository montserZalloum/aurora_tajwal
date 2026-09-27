import { NotFoundException } from '@nestjs/common'
import {
  DOMAIN_ERROR_CODES,
  DomainError,
  SCOPE_LEVELS,
  SameActor,
  type RuleKind,
  type StandingOverrideMigrationResponse,
  type StandingOverrideMigrationRow,
  standingOverrideMigrationRowSchema,
} from '@tajwal/contracts'
import { ulid } from 'ulid'
import { createAuditWriter, createOverrideService, type Override } from '../../kernel/audit/index.js'
import {
  createAuthService,
  requireReason,
  scoped,
  type ScopeContext,
} from '../../kernel/iam/index.js'
import { createRuleSetService, createTemplateRegistry, type RuleRow } from '../../kernel/rules/index.js'
import { inTransaction, type Tx } from '../../platform/db/tx.js'
import type { StandingOverrideMigrationService } from './index.js'
import {
  forbiddenError,
  migrationScope,
  validationError,
  type MigrationWriteContext,
} from './support.js'

type ResolvedRegisterRow = {
  input: StandingOverrideMigrationRow
  rowNumber: number
  personId: string
  employmentContractId: string | null
  reasonCodeId: string
}

type CurrentRule = { kind: RuleKind; priority: number; template_id: string }

/** Standing-register import and second-person approval (Phase 8 spec §2.8, R-16). */
export function createStandingOverrideMigrationService(): StandingOverrideMigrationService {
  return {
    async migrate(rows, ctx) {
      const actionReason = requireReason(ctx.reason, 'audit.override.migrate')
      const scope = migrationScope(ctx)
      const legalEntityId = migrationEntity(ctx, scope)
      if (rows.length === 0) throw validationError('the standing-override register has no rows')

      return inTransaction(async (tx) => {
        const resolved: ResolvedRegisterRow[] = []
        for (const [index, candidate] of rows.entries()) {
          const input = standingOverrideMigrationRowSchema.parse(candidate)
          validateRegisterRow(input, index + 1)
          const person = await resolvePerson(tx, input, index + 1, legalEntityId, scope)
          const employmentContractId = await currentPrimaryContract(
            tx,
            person.personId,
            index + 1,
            input.job_number,
            legalEntityId,
            scope,
          )
          validateIdentityHints(input, person.personId, employmentContractId, index + 1)
          const reasonCodeId = await validateReasonCode(tx, input, index + 1, legalEntityId, scope)
          resolved.push({ input, rowNumber: index + 1, personId: person.personId, employmentContractId, reasonCodeId })
        }

        const ruleRows = resolved.filter(({ input }) => input.rule_kind !== undefined)
        if (ruleRows.length > 0) {
          const auth = createAuthService()
          if (
            !auth.can(scope.principal, 'rules.rule_set.fork') ||
            !auth.can(scope.principal, 'rules.rule.create')
          ) {
            throw forbiddenError(
              'personal-rate migration rows require both rules.rule_set.fork and rules.rule.create',
            )
          }
        }

        const migrationId = ulid()
        const proposals: Array<{ row: ResolvedRegisterRow; override: Override; subjectRef: Record<string, unknown> }> = []
        const followUps: StandingOverrideMigrationResponse['follow_ups'] = []
        const overrideService = createOverrideService()

        for (const row of resolved) {
          const subjectRef = {
            person_id: row.personId,
            ...(row.employmentContractId ? { employment_contract_id: row.employmentContractId } : {}),
            migration: { kind: row.input.reason_code },
          }
          const override = await overrideService.propose({
            subjectRef,
            computedValue: row.input.computed_value,
            appliedValue: row.input.applied_value,
            moneyEffect: row.input.money_effect ?? null,
            reasonCodeId: row.reasonCodeId,
            note: row.input.note ?? undefined,
            proposedBy: ctx.actorId,
            legalEntityId,
            sourceRef: row.input.source_ref,
            migrationId,
          })
          proposals.push({ row, override, subjectRef })

          if (row.input.follow_up === 'identity.contract.amend') {
            if (!row.employmentContractId) {
              throw validationError('a base-rate follow-up needs one current primary employment contract', {
                row: row.rowNumber,
                job_number: row.input.job_number,
              })
            }
            followUps.push({
              source_ref: row.input.source_ref,
              person_id: row.personId,
              employment_contract_id: row.employmentContractId,
              follow_up: 'identity.contract.amend',
            })
          }
        }

        if (ruleRows.length > 0) {
          await draftPersonRules(ruleRows, legalEntityId, scope, ctx, tx)
        }

        await createAuditWriter().writeMany(proposals.map(({ row, override, subjectRef }) => ({
          actorId: ctx.actorId,
          legalEntityId,
          actorRole: ctx.actorRole,
          realm: ctx.realm,
          entityType: 'override',
          entityId: override.id,
          action: 'import' as const,
          before: null,
          after: {
            migration_id: migrationId,
            status: 'proposed',
            source_ref: row.input.source_ref,
            subject_ref: subjectRef,
          },
          reason: actionReason,
          reasonCodeId: override.reasonCodeId,
          ip: ctx.ip ?? null,
          station: ctx.station ?? null,
          requestId: ctx.requestId,
        })))

        return {
          migration_id: migrationId,
          created: proposals.length,
          unexplained: resolved.filter(({ input }) => input.reason_code === 'MIG-UNEXPLAINED').length,
          follow_ups: followUps,
        }
      })
    },

    async approve(migrationId, ctx, reason) {
      const actionReason = requireReason(reason || ctx.reason, 'audit.override.approve')
      const scope = migrationScope(ctx)
      const legalEntityId = migrationEntity(ctx, scope)

      return inTransaction(async (tx) => {
        const query = scoped({
          text: `SELECT id, status, proposed_by
                   FROM "override"
                  WHERE migration_id = $1 AND legal_entity_id = $2`,
          values: [migrationId, legalEntityId],
        }, scope, { legal_entity: 'legal_entity_id' })
        const { rows } = await tx.query<{
          id: string
          status: Override['status']
          proposed_by: string
        }>(`${query.text} ORDER BY id FOR UPDATE`, query.values)

        if (rows.length === 0) {
          throw new NotFoundException(`override migration ${migrationId} does not exist`)
        }
        if (rows.some((row) => row.proposed_by === ctx.actorId)) {
          throw new SameActor({ subjectId: migrationId, actorId: ctx.actorId })
        }

        const proposedRows = rows.filter((row) => row.status === 'proposed')
        if (proposedRows.length === 0) {
          throw new DomainError({
            code: DOMAIN_ERROR_CODES.ValidationFailed,
            status: 409,
            messageAr: 'تمت معالجة كل التجاوزات في هذا الترحيل مسبقاً',
            messageEn: 'the migration has no override rows left in proposed status',
            details: { migration_id: migrationId, statuses: [...new Set(rows.map((row) => row.status))] },
          })
        }

        const overrides = createOverrideService()
        for (const row of proposedRows) {
          await overrides.approve(row.id, ctx.actorId, actionReason, legalEntityId)
          await overrides.apply(row.id, ctx.actorId, legalEntityId)
        }

        return { migration_id: migrationId, approved: proposedRows.length }
      })
    },
  }
}

function migrationEntity(ctx: MigrationWriteContext, scope: ScopeContext): string {
  const legalEntityId = ctx.legalEntityId ?? scope.principal.legalEntityId
  if (scope.principal.legalEntityId !== legalEntityId) {
    throw forbiddenError('the migration context entity differs from the caller entity')
  }
  return legalEntityId
}

function validateRegisterRow(input: StandingOverrideMigrationRow, rowNumber: number): void {
  if (!input.source_ref.trim()) {
    throw validationError('source_ref is required for every standing-override row', { row: rowNumber })
  }
  const hasRuleKind = input.rule_kind !== undefined
  const hasParameters = input.parameters !== undefined
  if (hasRuleKind !== hasParameters) {
    throw validationError('rule_kind and parameters must be supplied together', {
      row: rowNumber,
      job_number: input.job_number,
    })
  }
  if (input.subject_ref && input.subject_ref.migration.kind !== input.reason_code) {
    throw validationError('subject_ref.migration.kind must match reason_code', {
      row: rowNumber,
      job_number: input.job_number,
    })
  }
  if (input.reason_code === 'MIG-PERSONAL-RATE') {
    if (hasRuleKind === (input.follow_up === 'identity.contract.amend')) {
      throw validationError('a personal-rate row is either a rule draft or a contract follow-up', {
        row: rowNumber,
        job_number: input.job_number,
      })
    }
  } else if (hasRuleKind || input.follow_up !== undefined) {
    throw validationError('rule drafts and contract follow-ups require MIG-PERSONAL-RATE', {
      row: rowNumber,
      job_number: input.job_number,
    })
  }
}

async function resolvePerson(
  tx: Tx,
  input: StandingOverrideMigrationRow,
  rowNumber: number,
  legalEntityId: string,
  scope: ScopeContext,
): Promise<{ personId: string }> {
  const query = scoped({
    text: `SELECT p.id
             FROM person p
            WHERE p.master_job_number = $1
              AND p.legal_entity_id = $2
              AND p.merged_into_person_id IS NULL
              AND p.status <> 'archived'`,
    values: [input.job_number, legalEntityId],
  }, scope, { legal_entity: 'p.legal_entity_id' })
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  if (rows.length !== 1) {
    throw validationError('job number did not resolve to exactly one current person in this entity', {
      row: rowNumber,
      job_number: input.job_number,
    })
  }
  return { personId: rows[0]?.id as string }
}

async function currentPrimaryContract(
  tx: Tx,
  personId: string,
  rowNumber: number,
  jobNumber: string,
  legalEntityId: string,
  scope: ScopeContext,
): Promise<string | null> {
  const query = scoped({
    text: `SELECT c.id
             FROM employment_contract c
            WHERE c.person_id = $1
              AND c.legal_entity_id = $2
              AND c.is_primary = true
              AND c.status IN ('active', 'suspended')
              AND c.effective_from <= $3::date
              AND (c.effective_to IS NULL OR $3::date < c.effective_to)`,
    values: [personId, legalEntityId, scope.asOf],
  }, scope, { legal_entity: 'c.legal_entity_id' })
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  if (rows.length > 1) {
    throw validationError('job number resolves to more than one current primary contract', {
      row: rowNumber,
      job_number: jobNumber,
    })
  }
  return rows[0]?.id ?? null
}

function validateIdentityHints(
  input: StandingOverrideMigrationRow,
  personId: string,
  employmentContractId: string | null,
  rowNumber: number,
): void {
  if (input.person_id && input.person_id !== personId) {
    throw validationError('person_id does not match the resolved job number', {
      row: rowNumber,
      job_number: input.job_number,
    })
  }
  const hintedContractId = input.employment_contract_id ?? input.subject_ref?.employment_contract_id
  if (hintedContractId && hintedContractId !== employmentContractId) {
    throw validationError('employment_contract_id does not match the resolved current primary contract', {
      row: rowNumber,
      job_number: input.job_number,
    })
  }
  if (input.subject_ref && input.subject_ref.person_id !== personId) {
    throw validationError('subject_ref.person_id does not match the resolved job number', {
      row: rowNumber,
      job_number: input.job_number,
    })
  }
}

async function validateReasonCode(
  tx: Tx,
  input: StandingOverrideMigrationRow,
  rowNumber: number,
  legalEntityId: string,
  scope: ScopeContext,
): Promise<string> {
  const query = scoped({
    text: `SELECT id
             FROM reason_code
            WHERE legal_entity_id = $1 AND domain = 'migration' AND code = $2 AND retired_at IS NULL`,
    values: [legalEntityId, input.reason_code],
  }, scope, { legal_entity: 'legal_entity_id' })
  const { rows } = await tx.query<{ id: string }>(query.text, query.values)
  const reasonCode = rows[0]
  if (!reasonCode || rows.length !== 1 || (input.reason_code_id && input.reason_code_id !== reasonCode.id)) {
    throw validationError('reason_code must identify a live reason in the migration domain', {
      row: rowNumber,
      job_number: input.job_number,
      reason_code: input.reason_code,
    })
  }
  return reasonCode.id
}

async function draftPersonRules(
  rows: ResolvedRegisterRow[],
  legalEntityId: string,
  scope: ScopeContext,
  ctx: MigrationWriteContext,
  tx: Tx,
): Promise<void> {
  const ruleSets = createRuleSetService()
  const active = await ruleSets.activeFor(legalEntityId, scope.asOf)
  const ruleQuery = scoped({
    text: `SELECT r.kind, r.priority, r.template_id
             FROM rule r
             JOIN rule_set s ON s.id = r.rule_set_id
            WHERE r.rule_set_id = $1
              AND s.legal_entity_id = $2
              AND s.kind = 'system'
              AND r.archived_at IS NULL`,
    values: [active.id, legalEntityId],
  }, scope, { legal_entity: 's.legal_entity_id' })
  const { rows: activeRuleRows } = await tx.query<CurrentRule>(
    `${ruleQuery.text} ORDER BY r.sort_order, r.id`,
    ruleQuery.values,
  )
  const templates = createTemplateRegistry()
  const templateByKind = new Map<RuleKind, { templateId: string; priority: number }>()
  for (const row of rows) {
    const kind = row.input.rule_kind as RuleKind
    if (templateByKind.has(kind)) continue
    const base = activeRuleRows.find((candidate) => candidate.kind === kind)
    // A kind missing from the active system set has no rule template to inherit, so draft from its highest registered template version.
    const registeredTemplates = base ? [] : await templates.byKind(kind)
    const template = registeredTemplates.reduce<typeof registeredTemplates[number] | undefined>(
      (latest, candidate) => !latest || candidate.templateVersion > latest.templateVersion ? candidate : latest,
      undefined,
    )
    const templateId = base?.template_id ?? template?.id
    if (!templateId) {
      throw validationError('no registered rule template exists for this personal-rate kind', {
        row: row.rowNumber,
        job_number: row.input.job_number,
        rule_kind: kind,
      })
    }
    templateByKind.set(kind, { templateId, priority: base?.priority ?? 0 })
  }

  const draft = await ruleSets.fork(active.id, ctx.actorId)
  for (const row of rows) {
    const kind = row.input.rule_kind as RuleKind
    const template = templateByKind.get(kind)
    if (!template || !row.input.parameters) {
      throw validationError('personal-rate rule draft is missing its registered parameters', {
        row: row.rowNumber,
        job_number: row.input.job_number,
      })
    }
    const targeting = {
      all: [{ attr: 'person', op: 'in', value: [row.personId] }],
    } as RuleRow['targeting']
    await ruleSets.saveRule(draft.id, {
      id: '',
      kind,
      targeting,
      priority: template.priority,
      scopeLevel: SCOPE_LEVELS.person,
      templateId: template.templateId,
      parameters: row.input.parameters,
      notes: `Standing override migration ${row.input.source_ref}`,
    }, ctx.actorId)
  }
}
