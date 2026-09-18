import type { ApprovalStationRow, StationKind } from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import {
  isTerminal,
  nextHoldingStation,
  previousHoldingStation,
  previousStation,
} from '../../../src/surfaces/workflow/state-machine.js'

/**
 * P6-T03's own gate spec (the task's "Change" list names this file). Pure
 * functions, no DB (`state-machine.ts`'s own header): `nextHoldingStation`,
 * `previousStation`, `previousHoldingStation`, `isTerminal` over a chain's
 * `approval_station` rows.
 *
 * Two fixed station sets, built by hand (never through `fixtures/p6`, which
 * writes to Postgres — this file asserts pure arithmetic):
 *   WITH client:    supervisor(1, holds) -> client_rep(2, NO hold) -> hr(3, holds)
 *                    -> payroll_intake(4, holds)
 *   WITHOUT client: supervisor(1, holds) -> hr(2, holds) -> payroll_intake(3, holds)
 *
 * Spec §2.4: a `client_rep` station never holds the subject, so "next/previous in
 * `sequence`" and "next/previous HOLDING" diverge exactly at that station — every
 * case below is chosen to make that divergence visible.
 */

function station(
  sequence: number,
  stationKind: StationKind,
  holdsSubject: boolean,
): ApprovalStationRow {
  return {
    id: `STN-${sequence}`,
    legal_entity_id: 'LE-1',
    chain_id: 'CHAIN-1',
    sequence,
    role_id: `ROLE-${sequence}`,
    is_external: stationKind === 'client_rep',
    allows_dual: false,
    rotating: false,
    turnaround_sla_hours: 24,
    escalates_to_role_id: null,
    station_kind: stationKind,
    holds_subject: holdsSubject,
    gates: stationKind === 'client_rep' ? ['invoice'] : ['payroll', 'invoice'],
  }
}

const supervisorWith = station(1, 'supervisor', true)
const clientRep = station(2, 'client_rep', false)
const hrWith = station(3, 'hr', true)
const payrollWith = station(4, 'payroll_intake', true)
const WITH_CLIENT = [supervisorWith, clientRep, hrWith, payrollWith]

const supervisorWithout = station(1, 'supervisor', true)
const hrWithout = station(2, 'hr', true)
const payrollWithout = station(3, 'payroll_intake', true)
const WITHOUT_CLIENT = [supervisorWithout, hrWithout, payrollWithout]

describe('P6-T03 (authored) — state-machine.ts pure functions (spec §2.1–§2.4)', () => {
  describe('nextHoldingStation — skips a non-holding client_rep station', () => {
    it('supervisor -> hr, skipping client_rep entirely (WITH client)', () => {
      expect(nextHoldingStation(WITH_CLIENT, supervisorWith)?.id).toBe(hrWith.id)
    })
    it('hr -> payroll_intake (WITH client)', () => {
      expect(nextHoldingStation(WITH_CLIENT, hrWith)?.id).toBe(payrollWith.id)
    })
    it('payroll_intake -> null (terminal, WITH client)', () => {
      expect(nextHoldingStation(WITH_CLIENT, payrollWith)).toBeNull()
    })
    it('supervisor -> hr (WITHOUT client, nothing to skip)', () => {
      expect(nextHoldingStation(WITHOUT_CLIENT, supervisorWithout)?.id).toBe(hrWithout.id)
    })
    it('payroll_intake -> null (terminal, WITHOUT client)', () => {
      expect(nextHoldingStation(WITHOUT_CLIENT, payrollWithout)).toBeNull()
    })
  })

  describe('previousStation — sequence − 1, EXACTLY, whether or not it holds', () => {
    it('hr -> client_rep (sequence − 1 is the NON-holding client station, WITH client)', () => {
      expect(previousStation(WITH_CLIENT, hrWith)?.id).toBe(clientRep.id)
    })
    it('client_rep -> supervisor (WITH client)', () => {
      expect(previousStation(WITH_CLIENT, clientRep)?.id).toBe(supervisorWith.id)
    })
    it('supervisor -> null (first station, WITH client)', () => {
      expect(previousStation(WITH_CLIENT, supervisorWith)).toBeNull()
    })
    it('hr -> supervisor (WITHOUT client, sequence − 1 IS the supervisor)', () => {
      expect(previousStation(WITHOUT_CLIENT, hrWithout)?.id).toBe(supervisorWithout.id)
    })
    it('supervisor -> null (first station, WITHOUT client)', () => {
      expect(previousStation(WITHOUT_CLIENT, supervisorWithout)).toBeNull()
    })
  })

  describe('previousHoldingStation — walks back PAST a non-holding client_rep station', () => {
    it('hr -> supervisor, skipping client_rep (WITH client)', () => {
      expect(previousHoldingStation(WITH_CLIENT, hrWith)?.id).toBe(supervisorWith.id)
    })
    it('client_rep -> supervisor (the station before the non-holding one still lands there, WITH client)', () => {
      expect(previousHoldingStation(WITH_CLIENT, clientRep)?.id).toBe(supervisorWith.id)
    })
    it('supervisor -> null (nothing holds before the first station, WITH client)', () => {
      expect(previousHoldingStation(WITH_CLIENT, supervisorWith)).toBeNull()
    })
    it('hr -> supervisor (WITHOUT client, nothing to skip)', () => {
      expect(previousHoldingStation(WITHOUT_CLIENT, hrWithout)?.id).toBe(supervisorWithout.id)
    })
    it('supervisor -> null (WITHOUT client)', () => {
      expect(previousHoldingStation(WITHOUT_CLIENT, supervisorWithout)).toBeNull()
    })
  })

  describe('isTerminal — payroll_intake only', () => {
    it('payroll_intake is terminal', () => {
      expect(isTerminal(payrollWith)).toBe(true)
      expect(isTerminal(payrollWithout)).toBe(true)
    })
    it('supervisor, client_rep and hr are not terminal', () => {
      expect(isTerminal(supervisorWith)).toBe(false)
      expect(isTerminal(clientRep)).toBe(false)
      expect(isTerminal(hrWith)).toBe(false)
    })
  })
})
