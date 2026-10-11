import { describe, expect, it } from 'vitest'
import type {
  ClientRow, DataScopeRow, DepartmentRow, SiteRow, UserRoleRow, WorkPackageRow,
} from '@tajwal/contracts'
import {
  DEFAULT_LEGAL_ENTITY, buildRoleGrants, buildScopeGrants, isClosed, isEnded, scopeRefOptionsFor,
  withdrawRoleGrant, withdrawScopeGrant,
} from '../../src/pages/admin/A13/grants'

/**
 * Unit pin for the pure half of A-13's dated-grant editor (`A13/grants.ts`), split out
 * of `A13Users.tsx` behaviour-preservingly. The DOM-level contract (PUT bodies, the
 * modal's fields) stays pinned by `a13.spec.tsx`; this spec pins the builders' ORDER
 * (the pending grant first, then every held grant — INV-10's complete set), the
 * empty-string → null date coercion, the `scope_ref` trim guard (PD-46), the
 * closed-period boundary, and the scope-catalogue option shapes. Fixture shapes copied
 * from `a13.spec.tsx`'s rows (not imported).
 */

const heldRoles: UserRoleRow[] = [
  {
    role_id: '01ROLE0000000000000000001', code: 'site_supervisor', name_ar: 'مشرف الموقع',
    valid_from: '2026-01-01', valid_to: null, withdrawn_at: null,
  },
  {
    role_id: '01ROLE0000000000000000002', code: 'department_head', name_ar: 'رئيس القسم',
    valid_from: '2026-03-01', valid_to: '2026-06-30', withdrawn_at: null,
  },
]

const heldScopes: DataScopeRow[] = [
  { scope_kind: 'site', scope_ref: 'CEM', valid_from: '2026-01-01', valid_to: null, withdrawn_at: null },
  { scope_kind: 'site', scope_ref: 'GLD', valid_from: '2026-02-01', valid_to: '2026-02-28', withdrawn_at: null },
]

const client: ClientRow = {
  id: '01CLIENT00000000000000001',
  legal_entity_id: '00000000000000000000000000',
  name_ar: 'سمنترا',
  name_en: 'Cementra',
  tags: [],
  status: 'active',
  archived_at: null,
  created_by: null,
  created_at: '2026-01-01T08:00:00+03:00',
}

const site: SiteRow = {
  id: '01SITE00000000000000000001',
  legal_entity_id: '00000000000000000000000000',
  client_id: client.id,
  name_ar: 'موقع سمنترا',
  name_en: null,
  geo_label: null,
  geo_lat: null,
  geo_lng: null,
  timezone: 'Asia/Amman',
  profile_id: null,
  tone: null,
  archived_at: null,
  created_by: null,
  created_at: '2026-01-01T08:00:00+03:00',
}

const department: DepartmentRow = {
  id: '01DEPT000000000000000000001',
  legal_entity_id: '00000000000000000000000000',
  site_id: site.id,
  series_id: 'SERIES-MAINT',
  name_ar: 'قسم الصيانة',
  name_en: null,
  opened_on: '2026-01-01',
  closed_on: null,
  outside_base_contract: false,
  price_list_override_id: null,
  cost_centre: null,
  headcount: 12,
  created_by: null,
  created_at: '2026-01-01T08:00:00+03:00',
}

const workPackage: WorkPackageRow = {
  id: '01WP0000000000000000000001',
  legal_entity_id: '00000000000000000000000000',
  client_id: client.id,
  commercial_contract_id: null,
  po_number: 'PO-466',
  name: 'حزمة أعمال الصيانة الشاملة',
  valid_from: '2026-01-01',
  valid_to: null,
  status: 'active',
  budget: null,
  created_by: null,
  created_at: '2026-01-01T08:00:00+03:00',
}

describe('buildRoleGrants', () => {
  it('puts the pending grant first, then every held grant in the given order (INV-10)', () => {
    const grants = buildRoleGrants(heldRoles, {
      roleId: '01ROLE0000000000000000003', validFrom: '2026-09-01', validTo: '2026-12-01',
    })
    expect(grants).toEqual([
      { role_id: '01ROLE0000000000000000003', valid_from: '2026-09-01', valid_to: '2026-12-01' },
      { role_id: heldRoles[0].role_id, valid_from: '2026-01-01', valid_to: null },
      { role_id: heldRoles[1].role_id, valid_from: '2026-03-01', valid_to: '2026-06-30' },
    ])
  })

  it("coerces an empty validTo to null — an open-ended grant, never the string ''", () => {
    const grants = buildRoleGrants([], {
      roleId: '01ROLE0000000000000000003', validFrom: '2026-09-01', validTo: '',
    })
    expect(grants).toEqual([
      { role_id: '01ROLE0000000000000000003', valid_from: '2026-09-01', valid_to: null },
    ])
  })

  it('adds no pending grant when roleId is empty, even with a period picked', () => {
    expect(buildRoleGrants(heldRoles, { roleId: '', validFrom: '2026-09-01', validTo: '' })).toEqual([
      { role_id: heldRoles[0].role_id, valid_from: '2026-01-01', valid_to: null },
      { role_id: heldRoles[1].role_id, valid_from: '2026-03-01', valid_to: '2026-06-30' },
    ])
  })

  it('adds no pending grant when validFrom is empty, even with a role picked', () => {
    expect(buildRoleGrants(heldRoles, { roleId: '01ROLE0000000000000000003', validFrom: '', validTo: '' })).toEqual([
      { role_id: heldRoles[0].role_id, valid_from: '2026-01-01', valid_to: null },
      { role_id: heldRoles[1].role_id, valid_from: '2026-03-01', valid_to: '2026-06-30' },
    ])
  })
})

describe('buildScopeGrants', () => {
  it('puts the pending scope first, then every held scope in the given order (INV-10)', () => {
    const scopes = buildScopeGrants(heldScopes, {
      scopeKind: 'department', scopeRef: 'D-MAINT', validFrom: '2026-09-01', validTo: '',
    })
    expect(scopes).toEqual([
      { scope_kind: 'department', scope_ref: 'D-MAINT', valid_from: '2026-09-01', valid_to: null },
      { scope_kind: 'site', scope_ref: 'CEM', valid_from: '2026-01-01', valid_to: null },
      { scope_kind: 'site', scope_ref: 'GLD', valid_from: '2026-02-01', valid_to: '2026-02-28' },
    ])
  })

  it('trims the pending scope_ref before sending it (PD-46 reads scope_ref literally)', () => {
    const scopes = buildScopeGrants([], {
      scopeKind: 'site', scopeRef: '  CEM  ', validFrom: '2026-09-01', validTo: '',
    })
    expect(scopes).toEqual([
      { scope_kind: 'site', scope_ref: 'CEM', valid_from: '2026-09-01', valid_to: null },
    ])
  })

  it('treats a whitespace-only scope_ref as no pending scope at all', () => {
    expect(buildScopeGrants(heldScopes, {
      scopeKind: 'site', scopeRef: '   ', validFrom: '2026-09-01', validTo: '',
    })).toEqual([
      { scope_kind: 'site', scope_ref: 'CEM', valid_from: '2026-01-01', valid_to: null },
      { scope_kind: 'site', scope_ref: 'GLD', valid_from: '2026-02-01', valid_to: '2026-02-28' },
    ])
  })

  it('adds no pending scope when validFrom is empty', () => {
    expect(buildScopeGrants(heldScopes, {
      scopeKind: 'site', scopeRef: 'CEM', validFrom: '', validTo: '',
    })).toEqual([
      { scope_kind: 'site', scope_ref: 'CEM', valid_from: '2026-01-01', valid_to: null },
      { scope_kind: 'site', scope_ref: 'GLD', valid_from: '2026-02-01', valid_to: '2026-02-28' },
    ])
  })
})

/**
 * A grant WITHDRAWN on its own first day (0110): `valid_to` stays open because
 * `valid_from < valid_to` forbids a same-day close, and `withdrawn_at` alone ends it.
 * By the dates it looks live; it is not — and naming it in a PUT would revive it.
 */
const withdrawnOnFirstDay: UserRoleRow = {
  role_id: '01ROLE0000000000000000003', code: 'hr', name_ar: 'الموارد البشرية',
  valid_from: '2026-09-20', valid_to: null, withdrawn_at: '2026-09-20T07:12:04.988Z',
}
const withdrawnScope: DataScopeRow = {
  scope_kind: 'site', scope_ref: 'MNT', valid_from: '2026-09-20', valid_to: null,
  withdrawn_at: '2026-09-20T07:12:04.988Z',
}

describe('a withdrawn grant is not held', () => {
  it('buildRoleGrants leaves a withdrawn row out of the set — naming it again would re-grant it', () => {
    const grants = buildRoleGrants([...heldRoles, withdrawnOnFirstDay], { roleId: '', validFrom: '', validTo: '' })
    expect(grants.map((g) => g.role_id)).toEqual([heldRoles[0].role_id, heldRoles[1].role_id])
  })

  it('buildScopeGrants leaves a withdrawn scope out of the set', () => {
    const scopes = buildScopeGrants([...heldScopes, withdrawnScope], {
      scopeKind: 'site', scopeRef: '', validFrom: '', validTo: '',
    })
    expect(scopes.map((s) => s.scope_ref)).toEqual(['CEM', 'GLD'])
  })
})

describe('withdrawRoleGrant / withdrawScopeGrant', () => {
  it('is the complete set minus the one row, matched on the server key (role_id|from|to)', () => {
    const twoPeriods: UserRoleRow[] = [
      heldRoles[0],
      { ...heldRoles[0], valid_from: '2025-01-01', valid_to: '2025-12-31' },
    ]
    expect(withdrawRoleGrant(twoPeriods, heldRoles[0])).toEqual([
      { role_id: heldRoles[0].role_id, valid_from: '2025-01-01', valid_to: '2025-12-31' },
    ])
  })

  it('keeps the ended period — a withdrawal rewrites nothing that already happened', () => {
    expect(withdrawRoleGrant(heldRoles, heldRoles[0])).toEqual([
      { role_id: heldRoles[1].role_id, valid_from: '2026-03-01', valid_to: '2026-06-30' },
    ])
  })

  it('withdrawScopeGrant drops exactly the named scope', () => {
    expect(withdrawScopeGrant(heldScopes, heldScopes[0])).toEqual([
      { scope_kind: 'site', scope_ref: 'GLD', valid_from: '2026-02-01', valid_to: '2026-02-28' },
    ])
  })
})

describe('isClosed', () => {
  it('a grant withdrawn on its first day is closed although its valid_to is open', () => {
    expect(isClosed(withdrawnOnFirstDay, '2026-09-20')).toBe(true)
  })

  it('an open, unwithdrawn grant is live', () => {
    expect(isClosed(heldRoles[0], '2026-09-20')).toBe(false)
  })

  it('an ended period is closed without a withdrawal', () => {
    expect(isClosed(heldRoles[1], '2026-09-20')).toBe(true)
  })
})

describe('isEnded', () => {
  it('never ends an open period (valid_to null)', () => {
    expect(isEnded(null, '2026-09-19')).toBe(false)
  })

  it('a period whose valid_to IS today has closed (boundary is inclusive)', () => {
    expect(isEnded('2026-09-19', '2026-09-19')).toBe(true)
  })

  it('a period ending tomorrow is still running', () => {
    expect(isEnded('2026-09-20', '2026-09-19')).toBe(false)
  })
})

describe('scopeRefOptionsFor', () => {
  const catalogues = {
    clients: [client],
    sites: [site],
    departments: [department],
    workPackages: [workPackage],
  }

  it('department options show the owning site and opening date in the hint', () => {
    expect(scopeRefOptionsFor('department', catalogues)).toEqual([
      { value: department.id, label: 'قسم الصيانة', hint: 'موقع سمنترا · 2026-01-01', keywords: undefined },
    ])
  })

  it('department options keep the opening date when the site is unknown', () => {
    expect(scopeRefOptionsFor('department', { ...catalogues, sites: [] })).toEqual([
      { value: department.id, label: 'قسم الصيانة', hint: '2026-01-01', keywords: undefined },
    ])
  })

  it('site grant options distinguish same-named sites by client', () => {
    const otherClient: ClientRow = { ...client, id: '01CLIENT00000000000000002', name_ar: 'شركة ثانية', name_en: 'Second Company' }
    const otherSite: SiteRow = { ...site, id: '01SITE000000000000000002', client_id: otherClient.id, name_ar: site.name_ar }
    const options = scopeRefOptionsFor('site', {
      ...catalogues,
      clients: [client, otherClient],
      sites: [site, otherSite],
    })

    expect(options).toEqual([
      { value: site.id, label: site.name_ar, hint: client.name_ar, keywords: client.name_en },
      { value: otherSite.id, label: otherSite.name_ar, hint: otherClient.name_ar, keywords: otherClient.name_en },
    ])
  })

  it('legal_entity is the single default row, not a picker (third meeting §2.4)', () => {
    expect(scopeRefOptionsFor('legal_entity', catalogues)).toEqual([DEFAULT_LEGAL_ENTITY])
  })
})
