import { Module } from '@nestjs/common'

/** kernel/iam, phase 1: user administration (A-13), the client-rep lifecycle (A-18) and
 * delegations. P1-T09 owns the controllers inside. See `kernel/lookups/lookups.module.ts`. */
@Module({ controllers: [] })
export class IamPhase1Module {}
