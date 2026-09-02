# Accessibility token audit — P0 (spec §7 / spec §8.5)

**This document reports. It changes nothing.** No token in `design-guidelines.md`,
`app/src/index.css`, `app/tailwind.config.js` or any component under `app/src/ui`
or `app/src/shell` was edited to produce this audit. Every finding below becomes a
design-system note for a future decision, exactly as spec §8.5 requires — not a
silent fix. `app/`, `app/src/ui/`, `app/src/shell/` and `design-guidelines.md` are
also outside this task's file allowlist.

## Method

- **Palette**: `app/tailwind.config.js` does not override Tailwind's colour scale
  (it only extends `fontFamily`/`keyframes`/`animation`) — every hex value below is
  read directly from the installed `tailwindcss@3.4.19`'s own
  `src/public/colors.js`, not from memory or a general Tailwind reference.
- **Ratios**: computed from the WCAG 2.x relative-luminance formula
  (`(L1 + 0.05) / (L2 + 0.05)`, sRGB → linear per the spec's own piecewise
  transform), the same formula every contrast checker implements. Verified against
  known reference values (e.g. slate-500/white is widely documented at ≈4.6:1;
  this method returns 4.76:1 — consistent within normal tool-to-tool rounding).
- **Thresholds — WCAG 2.1 AA**: normal text needs **4.5:1**; "large" text (≥24px,
  or ≥18.66px/14pt **and bold**) needs **3:1**; non-text UI boundaries (borders,
  focus indicators, SC 1.4.11) need **3:1** against every adjacent colour.
  **Every token audited below is 7–11px.** `font-bold` at 9–10px does **not**
  reach the 18.66px bold threshold for the large-text exemption — every one of
  these tokens is held to the 4.5:1 normal-text bar, bold or not.
- **Usage sites**: found by grepping `app/src` for each class combination, not
  assumed from `design-guidelines.md` alone — several usages diverge from what the
  guideline literally says (noted where relevant). Background context for each was
  read from the surrounding JSX, not assumed to be white by default.

## 1. `text-slate-400` — the token spec §7 names directly

| Pair | Ratio | AA (4.5:1) | Where it's actually used |
|---|---:|:---:|---|
| slate-400 `#94a3b8` on white `#ffffff` | **2.56:1** | **FAIL** | `Field.tsx:19` (form field `refId` tag), `T01MonthlyGrid.tsx:824` (`Enter↓ · Tab→ · Esc` footer hint) |
| slate-400 on slate-50 `#f8fafc` (visually indistinguishable from white) | **2.45:1** | **FAIL** | `DataTable.tsx:91–92` (every table's sub-label under a column header), `T04EmployeeMonth.tsx:233` (day-of-week label, **also `text-[7px]` at desktop density — see §3**), `T04EmployeeMonth.tsx:280,322`, `T01MonthlyGrid.tsx:760` (department/contract sub-line), `Trace.tsx:45,63,66` (trace step unit/reference labels), `TopBar.tsx:133` (menu-item shortcut hint), `T03WeeklySheet.tsx:199` (date label), `T06PunchInspector.tsx:216` (hour-axis tick labels), `Badge.tsx:46` `RefTag` component (used for every FR/BR requirement-id tag across the app) |

**This is not one token in one place.** It is the single most common way this
design system renders secondary text, and it fails WCAG AA by a wide margin —
2.45–2.56:1 against a 4.5:1 requirement is not a rounding-error miss, it needs
roughly double the luminance difference it currently has. `RefTag` alone (used to
show every `FR-*`/`BR-*` requirement citation in the app) and `DataTable`'s
column-sub-label (used in every wired grid) mean this single token choice touches
most screens in the system.

## 2. `text-[9px]` badges and micro-labels — the second token spec §7 names

Two distinct populations exist under `text-[9px]`, with very different results:

**a) `Badge.tsx`'s `TONES` map — the actual pill/badge component (DS-41).** These
pass, comfortably:

| Tone | text on bg | Ratio | AA (4.5:1) |
|---|---|---:|:---:|
| slate | `#334155` on `#f1f5f9` | 9.45:1 | PASS |
| amber | `#92400e` on `#fef3c7` | 6.37:1 | PASS |
| purple | `#7e22ce` on `#f3e8ff` | 5.92:1 | PASS |
| blue | `#1d4ed8` on `#dbeafe` | 5.49:1 | PASS |
| pink | `#be185d` on `#fce7f3` | 5.14:1 | PASS |
| red | `#b91c1c` on `#fee2e2` | 5.30:1 | PASS |
| emerald | `#047857` on `#d1fae5` | 4.84:1 | PASS |
| cyan | `#0e7490` on `#cffafe` | 4.79:1 | PASS |
| orange | `#c2410c` on `#ffedd5` | 4.52:1 | PASS (0.02 above the line) |

All nine pass AA at 9px despite the small size, because the `-700`/`-800`
text-on-`-100`-background pairing was evidently chosen with contrast in mind. The
`-300` **borders** on the same badges are a separate, minor finding: slate
border-300-on-bg-100 measures 1.36:1 and blue border-300-on-bg-100 measures
1.48:1 — well under the 3:1 non-text boundary threshold (SC 1.4.11) — but the
badge's shape is still legible from its filled background and high-contrast text
without relying on that border, so this is noted as secondary, not a primary
failure.

**b) Everything else at `text-[9px]` — not the badge component, just the literal
size utility used ad hoc.** This population is dominated by `text-slate-400`
(§1's failures above, at the smallest size in the system) and one plain-white
instance below at **1.48:1**, the worst single number in this audit:

| Pair | Ratio | AA | Where |
|---|---:|:---:|---|
| slate-300 `#cbd5e1` on white | **1.48:1** | **FAIL, badly** | `T09SignedSheet.tsx:313` — the printed/signed statement's own document-id footer (`DOC-{site}-{dept}-{date} · FR-ATT-7`), on the white page body of a document meant to be signed by a client rep and kept as a record |
| slate-300 on slate-800 (dark surface) | 9.85:1 | PASS | `T01MonthlyGrid.tsx:807` — same literal class pair, different surface; the grid's cell-editor popover header is `bg-slate-800`, so this instance is fine. Included to show the same token can be a pass or a 1.48:1 failure purely on which surface it lands on — a reason to audit usage sites, not just tokens in the abstract |

## 3. The one finding smaller than "small": `text-[7px]`

`T04EmployeeMonth.tsx:233` — the day-of-week label in the monthly per-contract
strip's day header — renders at `text-[9px]` on touch devices but **`text-[7px]`
on desktop** (`isTouch ? 'text-[9px]' : 'text-[7px]'`), in `text-slate-400` on a
`slate-50` background (2.45:1, already a §1 failure). 7px is below any WCAG
minimum-size guidance (WCAG does not set a hard px floor, but SC 1.4.4 Resize Text
and general legibility guidance treat sub-8px Latin/Arabic text as effectively
undersized regardless of contrast) and below `design-guidelines.md` DS-10's own
declared density floor of 12px (`text-xs`) — every other micro-label in the system
sits at 9–11px; this is the one outlier below even that. It sits in `T-4`, the
per-contract monthly strip DS-56 calls out as depending on the same table
conventions as the grid the guideline names **"the most-used screen in the
system"** (`app/src/pages/attendance/T01MonthlyGrid.tsx`'s sibling view).

## 4. Focus rings (DS-32: `focus:ring-1 focus:ring-blue-500`)

| Adjacent surface | Ratio | Non-text UI (3:1) |
|---|---:|:---:|
| blue-500 `#3b82f6` against white (`.fld` background, `app/src/index.css`) | 3.68:1 | PASS |
| blue-500 against slate-100 `#f1f5f9` (page background, DS-07) | 3.36:1 | PASS |
| blue-500 against slate-300 `#cbd5e1` (the field's own default border, DS-30) | 2.48:1 | FAIL, if this is the comparison that governs |

The ring itself passes SC 1.4.11 against the two surfaces it is actually drawn
over (the field's white fill and the page's light-grey background) — the standard
reading of "adjacent colour." The slate-300 case only applies if the ring is
read as needing to stand out from the field's own resting border rather than
from the page behind it; included because SC 1.4.11's wording ("adjacent
colors") does not unambiguously pick one comparison over the other, and a design
review should decide which reading applies here rather than this audit assuming
one.

**A separate, non-colour observation**: `ring-1` is Tailwind's 1px ring width —
at or near the floor WCAG 2.2's SC 2.4.11 (Focus Appearance, AA) treats as the
minimum indicator area. This project's own bar is WCAG 2.1 AA per the tokens
above, so SC 2.4.11 is not strictly in scope, but it is immediately adjacent
enough to this section's subject to record rather than omit.

## 5. Two more tokens found in the course of this audit (in scope: they sit next to §1–§2's tokens in the same components)

| Pair | Ratio | AA | Where |
|---|---:|:---:|---|
| slate-500 `#64748b` on **slate-100** `#f1f5f9` (DS-33: disabled/computed field, `app/src/index.css` `.fld:disabled`) | **4.34:1** | **FAIL** (needs 4.5:1) | Every disabled/read-only field in the system — the exact mechanism DS-59 relies on for "closed statements read as closed at a glance" |
| slate-500 on **white** | 4.76:1 | PASS | `.micro` (`app/src/index.css`), `Sidebar.tsx:110,161`, `T03WeeklySheet.tsx:188`, `T04EmployeeMonth.tsx:77`, `T01MonthlyGrid.tsx:790` — same colour token, passes when the background is white/near-white rather than slate-100 |

The gap between these two rows is 0.42:1 — the same text colour reads as
compliant on a white card and non-compliant on the grey field fill DS-33 itself
specifies, from a difference the design guideline does not currently distinguish.

## 6. What passes cleanly, for contrast with the failures above

| Pair | Ratio | Where |
|---|---:|---|
| slate-600 `#475569` on white | 7.58:1 | `.lbl` (form labels, `app/src/index.css`) |
| slate-600 on slate-50 (DS-21 table header) | 7.24:1 | `DataTable.tsx` column headers |
| slate-800 on white / slate-100 | 14.63:1 / 13.35:1 | body text baseline (DS-07, `index.css` `body`) |
| Badge tones (§2a) | 4.52:1–9.45:1 | all nine `Badge.tsx` tones |

The system is not uniformly under-contrasted — the primary label colour
(slate-600) and body text are comfortably AAA-grade, and the badge component was
evidently tuned deliberately. The failures cluster specifically around **one
colour choice for secondary/micro text (slate-400, and slate-300 on white)**, used
at the smallest sizes in the system, plus **one background choice for disabled
fields (slate-100)** that undercuts a text colour (slate-500) which is otherwise
fine.

## 7. Summary

| # | Token / usage | Ratio | AA needs | Result |
|---|---|---:|---:|:---:|
| 1 | slate-400 on white | 2.56:1 | 4.5:1 | **FAIL** |
| 2 | slate-400 on slate-50 | 2.45:1 | 4.5:1 | **FAIL** |
| 3 | slate-300 on white (`T09SignedSheet` doc footer) | 1.48:1 | 4.5:1 | **FAIL** (worst finding) |
| 4 | slate-300 on slate-800 (`T01MonthlyGrid` popover header) | 9.85:1 | 4.5:1 | PASS |
| 5 | slate-500 on slate-100 (DS-33 disabled field) | 4.34:1 | 4.5:1 | **FAIL** (marginal) |
| 6 | slate-500 on white (`.micro` etc.) | 4.76:1 | 4.5:1 | PASS (marginal) |
| 7 | slate-600 on white / slate-50 | 7.24–7.58:1 | 4.5:1 | PASS |
| 8 | `text-[7px]` day-of-week label (`T04EmployeeMonth.tsx:233`) | 2.45:1, and undersized on its own terms | 4.5:1 | **FAIL** (compounding) |
| 9 | Badge tones ×9 (`Badge.tsx`) | 4.52–9.45:1 | 4.5:1 | PASS, all nine |
| 10 | Badge borders (`-300` on `-100`) | 1.36–1.48:1 | 3:1 (SC 1.4.11) | FAIL, minor (shape still legible without it) |
| 11 | Focus ring (blue-500) vs. white / slate-100 | 3.36–3.68:1 | 3:1 (SC 1.4.11) | PASS |
| 12 | Focus ring (blue-500) vs. field's own slate-300 border | 2.48:1 | 3:1 (SC 1.4.11) | FAIL, if this comparison governs |

**Recommended next step** (a decision for whoever owns `design-guidelines.md`,
not made here): the fix for findings 1–3 and 5 is almost certainly a token
change — moving the system's secondary-text colour from slate-400 to something in
the slate-500/600 range, and either lightening DS-33's disabled-field background
or darkening its text — rather than a per-component patch, since the failure is
one token used in dozens of places, not dozens of independent mistakes. That
change, and the badge-border and focus-ring boundary questions in §2a and §4, are
DS notes for that owner to weigh — not applied here.
