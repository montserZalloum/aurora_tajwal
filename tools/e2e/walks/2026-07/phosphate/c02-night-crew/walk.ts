import { STEPS } from './steps.js'
import input from './input.json' with { type: 'json' }
import { defineWalk, type CaseInput } from '../shared.js'
export const WALK = defineWalk(input as CaseInput, STEPS)
