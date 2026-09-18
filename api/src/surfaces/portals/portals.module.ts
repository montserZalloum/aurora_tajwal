import { Module } from '@nestjs/common'

/**
 * P6-T02a registers this EMPTY, before wave 2 starts (ORCHESTRATION §2.3) —
 * same reasoning as `surfaces/workflow/workflow.module.ts`'s own header: no
 * controller, so every phase-6 portal route still answers 404 in the real
 * error envelope until P6-T10 lands.
 *
 * P6-T10 adds:
 *   ClientPortalController    `/portal/client/sheets/daily`, `.../monthly`
 *   EmployeePortalController  `/portal/me`, `.../attendance`, `.../payslip`,
 *                              `.../advances`, `.../leave-balances`,
 *                              `POST .../leave-requests`, `.../advance-requests`
 */
@Module({})
export class PortalsModule {}
