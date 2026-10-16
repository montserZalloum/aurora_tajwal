import type { ContractDeviceWorkCodeReprocessOutcome } from './index.js'
import { createHookRegistry as makeHookRegistry } from '../../platform/hooks.js'

export type DeviceWorkCodeCorrectionEvent = {
  contractId: string
  personId: string
  legalEntityId: string
  siteId: string
  departmentId: string | null
  effectiveFrom: string
  effectiveTo: string | null
  previousCode: string | null
  newCode: string
  actorId: string
}

export type DeviceWorkCodeCorrectionHookResult = ContractDeviceWorkCodeReprocessOutcome

export const deviceWorkCodeCorrectionHooks = makeHookRegistry<
  DeviceWorkCodeCorrectionEvent,
  DeviceWorkCodeCorrectionHookResult
>('device_work_code_correction')
