import { Module } from '@nestjs/common'
import { PayrollSsController } from './payroll-ss.controller.js'
import { PayrollTaxEosController } from './payroll-tax-eos.controller.js'

/**
 * P5-T10 / P5-T12 — the social-security, tax and EOS HTTP surface (`money/payroll`).
 *
 * Routes these lanes will register (spec §4): `GET /ss-assessments?period=&site=&warning=`,
 * `POST /ss-assessments/{person}/{month}/override`,
 * `POST /ss-assessments/{person}/{month}/acknowledge-warning`, `GET /ss-wage-bounds`,
 * `PUT /ss-wage-bounds`, `GET /tax-brackets?as_of=`, `PUT /tax-brackets`,
 * `GET /eos/{person_id}?as_of=`, `POST /eos/{person_id}/terminate`.
 *
 * Factories it imports from `./index.js`: T10's `createSsAssessmentService`,
 * `createSsAllocationResolver`, `createSsWageBoundService`; T12's
 * `createIncomeTaxCalculator`, `createIncomeTaxBracketService`, `createEosService`.
 * ONE module for two lanes because their routes share the `/ss-*`, `/tax-*` and `/eos/*`
 * families and the `PayrollSsTaxModule` name `tasks.md` T10/T12 both point at.
 *
 * Registered EMPTY by the orchestrator before the wave starts (`ORCHESTRATION.md` §2.3).
 */
@Module({ controllers: [PayrollTaxEosController, PayrollSsController] })
export class PayrollSsTaxModule {}
