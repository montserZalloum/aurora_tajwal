---
name: screen-help
description: Build the «؟ شرح الشاشة» help modal for one Tajwal screen — the in-screen explanation of the terms and behaviours an end user gets wrong. Use when the user says "screen help for R-3", "add شرح الشاشة to /roster/patterns", "help modal for T-1", or invokes /screen-help with or without a screen. With no screen given, show which screens already have it (SCREENS.md) and which remain.
argument-hint: "[screen id or route, e.g. R-3 or /roster/patterns]"
---

# Screen help («شرح الشاشة»)

One modal per screen, opened from a small button beside the title. It exists for one job:
**stop an end user from misreading a number or taking a wrong action.** Anything that does
not serve that job is cut.

Foundation (already built — reuse, never fork):
- `app/src/ui/ScreenHelp.tsx` — `<ScreenHelp content>`, `ScreenHelpContent`, `HelpFormula`, `HelpTable`.
- `app/src/ui/Page.tsx` — the `help` slot beside the title.
- Reference implementation: `app/src/pages/roster/R08SpecialMonths.help.tsx` + the `R-8 «شرح الشاشة»` block at the end of `app/test/pages/r08.spec.tsx`.
- Registry of done screens: `SCREENS.md` (next to this file).

## 0. Resolve the target

- **No argument** → read `SCREENS.md`, then list the screens in `app/src/nav/screens.ts` that are
  not in it (id · titleAr · path). Print both, recommend the next one (same module as the last
  done, then registry order), and ask which to build. Stop there.
- **Id or route** → find its `SCREENS` entry (`id` or `path`); the component is the `p(module, File)`
  in `app/src/pages/<module>/<File>.tsx`. Already in `SCREENS.md` → say so and ask whether to revise.

## 1. Research — facts before words

Read, in this order, and take notes of *behaviour*, not field lists:
1. The screen component, all of it. Its visible labels are the vocabulary the help must use —
   same words, same spelling. Note every field, badge, KPI and callout a user could misread.
2. The operations-guide lesson for the screen: `grep -l "<id>" docs/operations-guide/phases/*/*.html`,
   plus that phase's `NOTES.md` (source-backed facts with file:line) and `docs/operations-guide/GLOSSARY.md`.
3. `docs/operations-guide/OPEN_QUESTIONS.md` — anything open for this screen **must not** be
   stated as fact in the help. Leave it out.
4. For every behavioural claim you intend to make ("does not stop the calculation", "billing is
   not changed"), confirm it in the API code (`api/src/...`) or the contracts package. One grep is
   enough; an unverified claim does not ship. R-8's «لا يوقف الحساب» was verified by finding that
   `unconfirmed` is only stored and counted in `special-period.service.ts`.

Run `impact({target: "Screen", file_path: "<component path>", direction: "upstream"})` before editing
the screen (CLAUDE.md rule) and report the risk.

## 2. Choose what to explain — the filter

A term earns a card only if **all** are true:
- its label does not explain itself to an HR/operations clerk;
- misreading it leads to a wrong action or a wrong number (payroll, billing, hours, a lock);
- the screen itself does not already make it obvious.

Typical winners: flags that sound blocking but are not (or the reverse), values that are
multipliers vs. amounts, inclusive/exclusive dates, "empty = all", one face (payroll) vs. the
other (billing), what a lock/approval actually freezes, what a KPI counts.
Typical losers: name, notes, plain dates, any field whose label already says it all.

Budget: purpose **2–3 lines** · **3–6 terms** · **3–5 warnings**. Fewer is better when true.
If the screen already has a `HelpHint` on a field (R-1, R-2), do not repeat it — pick the next term.

## 3. Write the content

File: `app/src/pages/<module>/<File>.help.tsx`, exporting `<ID>_HELP: ScreenHelpContent`
(e.g. `R03_HELP`). Shape — see R-8's file for a full example:

```ts
{ title, purpose: [2–3 lines], terms: [{ term, icon, badges?, what?, affects?, when?, example? }], warnings: [...] }
```

Card rows are optional — fill only the ones that carry information:
- `what` (شو يعني؟) — one sentence, what it means for the user.
- `affects` (هل يؤثر؟) — what changes and what does **not**. The "does not" is usually the point.
- `when` (متى أستخدمه؟) — the real situation that calls for it.
- `example` (مثال سريع) — only when it removes doubt: `HelpFormula` for arithmetic, `HelpTable`
  for a two-state comparison, one sentence with a concrete date or number otherwise.
- `badges` — 1–3 behaviour chips, 2–4 words each. Tones: `blue` informs · `amber` needs attention ·
  `emerald` safe / does not block · `red` only for irreversible or blocking.

Language rules:
- Simple Arabic, short sentences, addressed to the user ("اختر النمط", not "يتم اختيار").
- Use the screen's own labels verbatim. Explain behaviour, never implementation.
- **Forbidden in user text:** PD-/BR-/FR-/INV-/س7 codes, table or column names, API routes,
  "نصف مفتوح", seconds, IDs, English terms, "النظام يقوم بـ…" filler.
- Numbers and dates in the display format the screen shows (`09/03/2027`), wrapped in `num`.
- Each warning is one line that names the wrong action or wrong belief it prevents.

Before moving on, test every card: *"Would a clerk who read only this card act correctly?"*
If a card needs a paragraph to pass, the concept is wrong — split it or drop it.

## 4. Wire it

In the screen: `import { ScreenHelp } from '../../ui/ScreenHelp'`, import the content, and pass
`help={<ScreenHelp content={<ID>_HELP} />}` to `<Page>`. No other change to the screen.
If the screen does not render `Page`, put the trigger beside its own title — do not touch `Page`.
Do not extend `ScreenHelp.tsx` for one screen; if a real gap appears, add a small generic prop
and check R-8 still renders.

## 5. Test

Append a `describe('<ID> «شرح الشاشة»')` block to the screen's existing spec
(`app/test/pages/<id>.spec.tsx`), using that spec's own mount/fetch helpers. Assert, by behaviour:
- the `شرح الشاشة` button exists and the modal is closed initially;
- click → the overview heading `ما وظيفة هذه الشاشة؟` and one purpose line;
- every term heading (loop over the list) and the key badges of the 1–2 most important terms
  (scope with `getByRole('article', { name: term })`);
- opening sends no non-GET request;
- `إغلاق` closes it and the screen is still there.
The open modal is `.fixed.inset-0.z-50` (`Modal` has no dialog role).

## 6. Verify — yourself

```bash
NO_COLOR=1 pnpm -C app exec vitest run test/pages/<id>.spec.tsx
NO_COLOR=1 pnpm -C app exec vitest run test/pages/<id>.spec.tsx -t "شرح الشاشة"   # proves the new test ran
NO_COLOR=1 pnpm -C app exec tsc --noEmit --pretty false -p . 2>&1 | grep -c "error TS"   # must be 0
```
The whole spec must stay green — the help is closed by default, so existing text assertions
must not change. If one breaks, the help leaked into the page; fix that, not the old test.

## 7. Record

Add a row to `SCREENS.md` (id, title, route, help file, terms covered, date). Report to the
user: terms chosen and why, terms deliberately left out, every claim that was verified in code,
and test/typecheck results. Do not commit unless asked.
