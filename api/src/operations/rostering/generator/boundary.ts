/**
 * The boundary-day arithmetic (FR-ROS-3a, PD-69, PD-73) now lives in
 * `packages/contracts/src/rostering/cycle-expansion.ts`, so R-2's 28-day preview and this
 * generator run the same code. This file only keeps the generator's own import paths.
 */
export {
  PLAIN_REST,
  entryDay,
  exitDay,
  interiorDay,
} from '@tajwal/contracts'
export type { BoundaryDayShape, CycleShiftWindow as ShiftWindow } from '@tajwal/contracts'
