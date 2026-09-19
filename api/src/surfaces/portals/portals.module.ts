import { Module } from '@nestjs/common'
import { ClientPortalController } from './client-portal.controller.js'
import { EmployeePortalController } from './employee-portal.controller.js'

/**
 * P6-T10 — registers the two portal controllers (spec §2.10, §4):
 *   ClientPortalController    `/portal/client/sheets/daily`, `.../monthly`
 *   EmployeePortalController  `/portal/me`, `.../attendance`, `.../payslip`,
 *                              `.../advances`, `.../leave-balances`,
 *                              `POST .../leave-requests`, `.../advance-requests`
 *
 * Was `@Module({})` since P6-T02a (ORCHESTRATION §2.3), so every phase-6 portal
 * route answered 404 in the real error envelope until this lane landed.
 */
@Module({
  controllers: [ClientPortalController, EmployeePortalController],
})
export class PortalsModule {}
