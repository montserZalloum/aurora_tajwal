import type { Walk } from './run.js';
import type { Role } from './presenter.js';
export type RoleKey = 'admin' | 'hr' | 'pm' | 'sup' | 'head' | 'rep' | 'pay';
export interface Stage {
    number: number;
    title: string;
    goal: string;
    roles: RoleKey[];
}
export interface StepOutcome {
    lines?: string[];
    facts?: Array<[
        string,
        string
    ]>;
}
export interface Step {
    id: string;
    stage: number;
    title: string;
    role: RoleKey;
    path: string;
    why: string;
    doing: string[];
    watch?: string;
    /** Shown on the handover card when this step's role takes over from someone else. */
    handover?: {
        gives: string;
        needs: string;
    };
    /** The step itself is the login (1.1); the runner must not log in first. */
    loginStep?: boolean;
    result: string[];
    next?: string;
    run: (w: Walk) => Promise<StepOutcome | void>;
}
export interface WalkDefinition {
    slug: string;
    roles: Record<RoleKey, Role>;
    repPassword: string;
    stages: Stage[];
    steps: Step[];
    defaultFrom?: string;
    cover: Extract<import('./presenter.js').Card, {
        kind: 'cover';
    }>;
    end: Extract<import('./presenter.js').Card, {
        kind: 'end';
    }>;
}
