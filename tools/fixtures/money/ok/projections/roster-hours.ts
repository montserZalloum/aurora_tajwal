// Inside the projection namespace the derived names are legitimate: this is the
// module that computes them, and it is GET-only (CONVENTIONS §4).
export type RequiredHoursProjection = {
  required_hours: string
  roster_hours: string
}

export const REQUIRED_HOURS_VIEW = 'SELECT required_hours FROM rostering_projection'
