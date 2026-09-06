import { Module } from '@nestjs/common'
import { SyncController } from './sync.controller.js'

/**
 * P3-T13 — `POST /sync/outbox` lands here. `GET /sync/reference-data`, `GET /sync/status`,
 * `GET /daily-sheets`, `/{id}/print` and `POST /{id}/sign` do NOT (PD-179): no spec in the
 * repository asserts any of the five, and they are P3-T26/T27's, whose own falsifying specs
 * land first. Registering a route with no spec behind it is how a control ends up present,
 * green and dead — `attendance-import.module.ts` is this same wave's landed ruling on
 * exactly this.
 *
 * THE DAILY SHEETS BELONG HERE WHEN THEY LAND (PD-145). `0305` is ONE migration: the signed
 * `daily_sheet` is both the offline capture's artefact and T-2/T-9's screen, and splitting
 * one table across two lanes is how two halves of a signature end up disagreeing about what
 * a signature is. `createDailySheetService()` still throws (`sync.factories.ts`), so no
 * controller for it exists to register yet.
 */
@Module({ controllers: [SyncController] })
export class SyncModule {}
