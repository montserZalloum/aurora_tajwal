import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import type { PoolClient } from 'pg'
import {
  RESERVED_REASON_DEFINITIONS,
  reservedReasonIdFor,
} from '../../../src/kernel/audit/reserved-reasons.js'
import { ownerPool } from '../../setup.js'

const MIGRATION = new URL('../../../db/migrations/1210_reason_code_system_keys.sql', import.meta.url)

async function buildPreMigrationShape(client: PoolClient) {
  await client.query(`
    CREATE TEMP TABLE legal_entity (id text PRIMARY KEY, is_default boolean NOT NULL DEFAULT false);
    CREATE TEMP TABLE reason_code (
      id text PRIMARY KEY, legal_entity_id text NOT NULL, domain text NOT NULL, code text NOT NULL,
      name_ar text NOT NULL, name_en text, requires_note boolean NOT NULL DEFAULT false,
      requires_approval boolean NOT NULL DEFAULT false, retired_at timestamptz
    );
    CREATE UNIQUE INDEX reason_code_domain_code_key ON reason_code (legal_entity_id, domain, code);
    CREATE TEMP TABLE "override" (
      id text PRIMARY KEY, reason_code_id text NOT NULL, subject_ref jsonb NOT NULL, status text NOT NULL
    );
    CREATE TEMP TABLE suspense_balance (
      id text PRIMARY KEY, legal_entity_id text NOT NULL, reason text NOT NULL, source text NOT NULL
    );
    INSERT INTO legal_entity (id, is_default) VALUES ('entity-old', true), ('entity-empty', false);
  `)
}

it('runs migration 1210 against the legacy table shape and asserts its backfill and refusal paths', async () => {
  const migration = await readFile(MIGRATION, 'utf8')
  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')
    await client.query('SET LOCAL search_path = pg_temp, public')

    await client.query('SAVEPOINT successful_backfill')
    await buildPreMigrationShape(client)
    for (const [index, reason] of RESERVED_REASON_DEFINITIONS.entries()) {
      await client.query(
        `INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar, requires_note, requires_approval)
         VALUES ($1, 'entity-old', $2, $3, $4, $5, $6)`,
        [`historical-${index}`, reason.domain, reason.code, reason.nameAr, reason.requiresNote, reason.requiresApproval],
      )
    }
    await client.query(`
      INSERT INTO "override" (id, reason_code_id, subject_ref, status)
      VALUES ('carry', 'historical-2', '{"person_id":"person-1","period_ref":"2026-05"}', 'proposed'),
             ('absorb', 'historical-3', '{"person_id":"person-2","period_ref":"2026-05"}', 'approved');
      INSERT INTO suspense_balance (id, legal_entity_id, reason, source)
      VALUES ('opening', 'entity-old', 'MIG-EXEMPT', 'opening_held'),
             ('payment-hold', 'entity-old', 'MIG-HOLD', 'payment_file_hold');
    `)
    await client.query(migration)

    const keys = await client.query<{ legal_entity_id: string; system_key: string; id: string }>(
      'SELECT legal_entity_id, system_key, id FROM reason_code ORDER BY legal_entity_id, system_key',
    )
    expect(keys.rows.filter((row) => row.legal_entity_id === 'entity-old')).toHaveLength(14)
    expect(keys.rows.filter((row) => row.legal_entity_id === 'entity-empty')).toHaveLength(14)
    for (const entityId of ['entity-old', 'entity-empty']) {
      for (const reason of RESERVED_REASON_DEFINITIONS) {
        expect(keys.rows.find((row) => row.legal_entity_id === entityId && row.system_key === reason.key)?.id)
          .toBe(entityId === 'entity-old' ? `historical-${RESERVED_REASON_DEFINITIONS.indexOf(reason)}` : reservedReasonIdFor(entityId, reason.key))
      }
    }
    const decisions = await client.query<{ id: string; decision: string }>(
      `SELECT id, subject_ref->>'negative_net_decision' AS decision FROM "override" ORDER BY id`,
    )
    expect(decisions.rows).toEqual([
      { id: 'absorb', decision: 'employer_absorbs' },
      { id: 'carry', decision: 'carry_forward' },
    ])
    const suspense = await client.query<{ id: string; reason_code_id: string | null; reason: string }>(
      'SELECT id, reason_code_id, reason FROM suspense_balance ORDER BY id',
    )
    expect(suspense.rows.find((row) => row.id === 'opening')).toMatchObject({ id: 'opening', reason: 'MIG-EXEMPT' })
    expect(suspense.rows.find((row) => row.id === 'opening')?.reason_code_id)
      .toBe(keys.rows.find((row) => row.legal_entity_id === 'entity-old' && row.system_key === 'migration.exempt')?.id)
    expect(suspense.rows.find((row) => row.id === 'payment-hold')).toMatchObject({
      id: 'payment-hold', reason: 'MIG-HOLD', reason_code_id: null,
    })
    const legacyColumns = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema LIKE 'pg_temp_%' AND table_name = 'reason_code'`,
    )
    expect(legacyColumns.rows.map((row) => row.column_name)).toContain('system_key')
    expect(legacyColumns.rows.map((row) => row.column_name)).not.toContain('code')
    await client.query('ROLLBACK TO SAVEPOINT successful_backfill')

    const raises = [
      {
        name: 'two classification overrides for one entity',
        setup: async () => {
          await client.query(`INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar)
            VALUES ('p12-a','entity-old','payroll','RC-P12','تصنيف أ'), ('p12-b','entity-old','payroll','RC-P12-2','تصنيف ب')`)
        },
        message: /multiple payroll classification override reasons cannot map/,
      },
      {
        name: 'unmapped migration suspense reason',
        setup: async () => {
          await client.query(`INSERT INTO suspense_balance (id, legal_entity_id, reason, source)
            VALUES ('bad-suspense','entity-old','MIG-NOT-MAPPED','opening_held')`)
        },
        message: /opening suspense reason cannot be mapped unambiguously/,
      },
      {
        name: 'ambiguous negative-net reason',
        setup: async () => {
          await client.query(`INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar)
            VALUES ('wrong-domain-p08','entity-old','legacy','RC-P08','سبب قديم')`)
          await client.query(`INSERT INTO "override" (id, reason_code_id, subject_ref, status)
            VALUES ('bad-decision','wrong-domain-p08','{"person_id":"p","period_ref":"2026-05"}','approved')`)
        },
        message: /negative-net override reason mapping is ambiguous/,
      },
      {
        name: 'duplicate normalized active reason name',
        setup: async () => {
          await client.query(`INSERT INTO reason_code (id, legal_entity_id, domain, code, name_ar)
            VALUES ('dup-a','entity-old','payroll','X-A','سبب مكرر'), ('dup-b','entity-old','payroll','X-B',' سبب مكرر ')`)
        },
        message: /duplicate active reason names prevent name uniqueness/,
      },
    ]
    for (const [index, scenario] of raises.entries()) {
      const savepoint = `raise_case_${index}`
      await client.query(`SAVEPOINT ${savepoint}`)
      await buildPreMigrationShape(client)
      await scenario.setup()
      await expect(client.query(migration), scenario.name).rejects.toThrow(scenario.message)
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`)
    }
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
})
