-- 0005 · IAM: realms, accounts, roles, permissions, dated grants, scopes, visibility
--
-- PRD §3.2.9 and §7.3. Four ideas that are usually collapsed into one and must not be:
--
--   realm            staff or external. A staff permission can never be satisfied by
--                    an external identity, whatever roles are attached to it. The
--                    check is on the session's realm and runs BEFORE the role check,
--                    so no configuration path can grant a contractor's portal login
--                    a payroll permission.
--   permission       what an action requires, as '<module>.<entity>.<action>'.
--   data scope       WHICH rows a user may see, applied as a mandatory predicate in
--                    the repository layer — server-side, never a UI filter.
--   field visibility WHICH columns come back, applied as projection filtering in the
--                    response serialiser. The UI reflects it; it never implements it.
--
-- Role grants are DATED. A grant expires on its own; it is not revoked by someone
-- remembering to revoke it. Same for data scopes: a supervisor covering another site
-- for a month gets a scope that ends.

-- ----------------------------------------------------------------- accounts
CREATE TABLE user_account (
  id                    TEXT PRIMARY KEY,
  legal_entity_id       TEXT NOT NULL DEFAULT default_legal_entity_id() REFERENCES legal_entity(id),
  realm                 TEXT NOT NULL CHECK (realm IN ('staff', 'external')),
  login                 TEXT NOT NULL,
  display_name          TEXT NOT NULL,
  -- Plain columns in P0; phase 1 adds the foreign keys once person and client exist.
  person_id             TEXT,
  client_id             TEXT,
  status                TEXT NOT NULL DEFAULT 'invited'
                          CHECK (status IN ('invited', 'active', 'suspended', 'deactivated')),
  password_hash         TEXT,
  mfa_enrolled          BOOLEAN NOT NULL DEFAULT false,
  last_login_at         TIMESTAMPTZ,
  failed_login_count    INTEGER NOT NULL DEFAULT 0,
  locked_until          TIMESTAMPTZ,
  created_by            TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  deactivated_by        TEXT,
  deactivated_at        TIMESTAMPTZ,
  deactivation_reason   TEXT,
  UNIQUE (realm, login)
);

COMMENT ON COLUMN user_account.realm IS
  'Separate realms (PRD §7.3). Enforced on the session, checked before roles: an '
  'external identity cannot satisfy a staff permission by any configuration path.';

-- Deactivation is archival, not deletion (INV-10): the row stays, the status changes.
ALTER TABLE user_account ADD CONSTRAINT user_account_deactivation_is_reasoned
  CHECK (status <> 'deactivated'
         OR (deactivated_by IS NOT NULL AND deactivated_at IS NOT NULL
             AND deactivation_reason IS NOT NULL));

-- ------------------------------------------------------------------ sessions
CREATE TABLE session (
  id                TEXT PRIMARY KEY,
  user_account_id   TEXT NOT NULL REFERENCES user_account(id),
  realm             TEXT NOT NULL CHECK (realm IN ('staff', 'external')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at        TIMESTAMPTZ NOT NULL,
  ip                INET,
  user_agent        TEXT,
  revoked_at        TIMESTAMPTZ,
  revoked_reason    TEXT
);

CREATE INDEX session_by_user ON session (user_account_id, created_at DESC);
CREATE INDEX session_live    ON session (expires_at) WHERE revoked_at IS NULL;

COMMENT ON TABLE session IS
  'PD-3: the signed cookie carries session.id; this row is the truth, so logout and '
  'forced revocation take effect immediately rather than when a token expires. '
  'Postgres-backed because the single-VPS deployment has no Redis (PD-2).';

-- --------------------------------------------------- roles and permissions
CREATE TABLE role (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  name_ar     TEXT NOT NULL,
  name_en     TEXT,
  realm       TEXT NOT NULL CHECK (realm IN ('staff', 'external')),
  is_system   BOOLEAN NOT NULL DEFAULT false,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE role IS
  'The eight base roles of PRD §5.8: super_admin, project_manager, site_manager, '
  'site_supervisor, department_head, hr, payroll_accountant (staff) and '
  'external_client_rep (external). Seeded, not created at runtime.';

CREATE TABLE permission (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  module        TEXT NOT NULL,
  entity        TEXT NOT NULL,
  action        TEXT NOT NULL,
  is_sensitive  BOOLEAN NOT NULL DEFAULT false,
  description   TEXT,
  CONSTRAINT permission_code_is_module_entity_action
    CHECK (code = module || '.' || entity || '.' || action)
);

COMMENT ON COLUMN permission.is_sensitive IS
  'A sensitive action requires a reason on the write path; the API returns 422 '
  'without one (spec §2.7). Rule activation and override approval are sensitive.';

CREATE TABLE role_permission (
  role_id       TEXT NOT NULL REFERENCES role(id),
  permission_id TEXT NOT NULL REFERENCES permission(id),
  PRIMARY KEY (role_id, permission_id)
);

-- Dated grant: it expires rather than being revoked by memory.
CREATE TABLE user_role (
  id              TEXT PRIMARY KEY,
  user_account_id TEXT NOT NULL REFERENCES user_account(id),
  role_id         TEXT NOT NULL REFERENCES role(id),
  granted_by      TEXT NOT NULL,
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  valid_from      DATE NOT NULL,
  valid_to        DATE,
  CONSTRAINT user_role_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

-- One live grant of a role to an account at a time; half-open [from, to).
ALTER TABLE user_role ADD CONSTRAINT user_role_no_overlap
  EXCLUDE USING gist (
    user_account_id WITH =, role_id WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX user_role_account ON user_role (user_account_id, valid_from DESC);

-- ---------------------------------------------------------------- data scope
CREATE TABLE data_scope (
  id              TEXT PRIMARY KEY,
  user_account_id TEXT NOT NULL REFERENCES user_account(id),
  scope_kind      TEXT NOT NULL
                    CHECK (scope_kind IN ('legal_entity', 'client', 'site', 'department', 'work_package')),
  scope_ref       TEXT NOT NULL,
  granted_by      TEXT NOT NULL,
  valid_from      DATE NOT NULL,
  valid_to        DATE,
  CONSTRAINT data_scope_valid_range CHECK (valid_to IS NULL OR valid_from < valid_to)
);

ALTER TABLE data_scope ADD CONSTRAINT data_scope_no_overlap
  EXCLUDE USING gist (
    user_account_id WITH =, scope_kind WITH =, scope_ref WITH =,
    daterange(valid_from, valid_to, '[)') WITH &&
  );

CREATE INDEX data_scope_account ON data_scope (user_account_id, scope_kind);

COMMENT ON TABLE data_scope IS
  'Applied as a MANDATORY predicate on every operations and money query, in the '
  'repository layer. A query built without a ScopeContext throws (spec §2.8); the '
  'gate test proves it rather than trusting that every service remembered.';

-- ----------------------------------------------------------- field visibility
CREATE TABLE field_visibility (
  role_id    TEXT NOT NULL REFERENCES role(id),
  entity     TEXT NOT NULL,
  field      TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('visible', 'masked', 'hidden')),
  PRIMARY KEY (role_id, entity, field)
);

COMMENT ON TABLE field_visibility IS
  'Salary, ss_registered_wage, national_id and bank coordinates are each '
  'independently maskable (PRD §7.3). Enforced by server-side projection: masked '
  'becomes a bullet string with metadata, hidden removes the key entirely, so the '
  'client never holds a value it may not show. P0 seeds the rows for the entities '
  'phase 1 creates, so the authorisation matrix is complete before the data exists.';
