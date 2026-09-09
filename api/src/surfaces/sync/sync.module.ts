import { Module } from '@nestjs/common'
import { DailySheetsController } from './daily-sheets.controller.js'
import { SyncController } from './sync.controller.js'

/**
 * P3-T13 — `POST /sync/outbox` landed here. P3-T26 — `GET /sync/reference-data` landed
 * behind its own falsifier (`test/gates/p3/reference-slice.spec.ts`, PD-179's «spec FIRST»
 * satisfied rather than waived). P3-T27 (9 Sep 2026) — `GET /sync/status` (on
 * `SyncController`) and the three PD-145 daily-sheet routes (on `DailySheetsController`,
 * registered alongside it) all LANDED (PD-322…PD-327).
 *
 * THE DAILY SHEETS LIVE HERE, NOT UNDER `operations/attendance` (PD-145). `0305` is ONE
 * migration: the signed `daily_sheet` is both the offline capture's artefact and T-2/T-9's
 * screen, and splitting one table across two lanes is how two halves of a signature end up
 * disagreeing about what a signature is.
 */
@Module({ controllers: [SyncController, DailySheetsController] })
export class SyncModule {}
