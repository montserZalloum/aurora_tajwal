-- Money is NUMERIC; durations are INTEGER seconds (CONVENTIONS §3).
CREATE TABLE payslip_line_probe (
  id                    TEXT PRIMARY KEY,
  amount                NUMERIC(18,4) NOT NULL,
  exact_amount          NUMERIC(38,18) NOT NULL,
  net_payable           NUMERIC(18,2),
  worked_seconds        INTEGER NOT NULL,
  roster_hours_seconds  INTEGER NOT NULL
);
