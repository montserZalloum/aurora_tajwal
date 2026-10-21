import input from './input.json' with { type: 'json' }
import { buildSteps, type CaseInput } from '../shared.js'
export const STEPS = buildSteps(input as CaseInput, import.meta.dirname)
