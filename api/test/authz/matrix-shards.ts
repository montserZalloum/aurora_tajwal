import { FIELD_MATRIX, PERMISSION_MATRIX } from './matrix.js'

type MatrixShard = {
  name: string
  permissionModules: readonly string[]
  fieldEntities: readonly string[]
}

/** Keep module and entity prefixes in one partition so every new row has one home. */
export const MATRIX_SHARDS = [
  { name: 'admin', permissionModules: ['iam', 'org', 'lookups'], fieldEntities: [] },
  {
    name: 'identity',
    permissionModules: ['identity'],
    fieldEntities: [
      'person',
      'employment_contract',
      'payment_instruction',
      'person_disbursement_profile',
    ],
  },
  { name: 'governance', permissionModules: ['tags', 'audit', 'portals'], fieldEntities: [] },
  { name: 'rules', permissionModules: ['rules'], fieldEntities: [] },
  { name: 'rostering', permissionModules: ['rostering'], fieldEntities: [] },
  { name: 'attendance', permissionModules: ['attendance'], fieldEntities: [] },
  { name: 'classification', permissionModules: ['classification'], fieldEntities: [] },
  { name: 'payroll', permissionModules: ['payroll', 'disbursement'], fieldEntities: [] },
  { name: 'workflow', permissionModules: ['workflow'], fieldEntities: [] },
  // Phase 8: the report designer/runner/exception ledger codes (R-14). Its field rows live on
  // `person`/`payslip`-side entities already homed above.
  { name: 'reporting', permissionModules: ['reporting'], fieldEntities: [] },
  {
    name: 'billing',
    permissionModules: ['billing'],
    fieldEntities: [
      'billing_line',
      'profitability_snapshot',
      'coverage_commitment_snapshot',
      'non_labor_item',
    ],
  },
] as const satisfies readonly MatrixShard[]

export type MatrixShardName = (typeof MATRIX_SHARDS)[number]['name']

function shardNamed(name: MatrixShardName) {
  const shard = MATRIX_SHARDS.find((candidate) => candidate.name === name)
  if (!shard) throw new Error(`unknown authorisation matrix shard: ${name}`)
  return shard
}

export function permissionRowsForShard(name: MatrixShardName) {
  const modules = shardNamed(name).permissionModules as readonly string[]
  return PERMISSION_MATRIX.filter((row) => modules.includes(row.permission.split('.')[0] ?? ''))
}

export function fieldRowsForShard(name: MatrixShardName) {
  const entities = shardNamed(name).fieldEntities as readonly string[]
  return FIELD_MATRIX.filter((row) => entities.includes(row.entity))
}
