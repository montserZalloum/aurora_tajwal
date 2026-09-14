---
name: client-answers
description: Answer client questions about the Tajwal system's screens, rules, or scope — grounded in the project docs — and write them to a short markdown file. Use when the user pastes questions a client asked (in Arabic or English) and wants concise, sourced answers, e.g. "the client asked these, answer them", "أجب على هذه الأسئلة", or after a client meeting or call.
---

# Client answers

Turn raw client questions into a short, sourced answer sheet the user can read back to the client or act on.

The user does not know this system deeply. A confidently invented answer becomes a promised requirement he has to build. **Never guess. Marking a question "not covered" is a success, not a gap.**

## Step 1 — Collect the questions

Take them from the skill args or the user's message. Keep the client's original wording; do not clean it up. Number them in the order asked.

If the user pasted a wall of text (meeting notes, a WhatsApp dump), extract only the actual questions and say how many you found before proceeding.

## Step 2 — Ground each answer

Search — do not bulk-read. `PRD.md` is 273 KB and `requirements.md` is 135 KB; reading them whole wastes the context you need for the answers.

### The two doc languages — read this before searching

**`requirements.md` and `PRD.md` are written in English.** Grepping an Arabic question's words against them mostly returns nothing, and a nothing result there means *"wrong search term"*, not *"not covered"*. Translate to English first.

Only these Arabic terms survive inside the English docs — search them as-is:
`المطلوب` · `السلب` · `فروقات` · `موقف` · `نقل` · `كشف المباشرات`

Arabic-language sources: `docs/screens-ar.md`, `docs/left-questions.md`, `app/src/nav/screens.ts` (titles + summaries).

### Glossary — Arabic question term → English search term

| العربية | search in the English docs |
|---|---|
| سلفة / سلف | `advance` |
| روستر / نمط / دورة | `roster` · `pattern` · `cycle` |
| إضافي / أوفر تايم | `overtime` · `OT` |
| ضمان اجتماعي | `social security` · `SS` |
| إجازة / رصيد إجازات | `leave` · `entitlement` · `accrual` |
| فاتورة / فوترة | `invoice` · `billing` |
| بصمة | `punch` · `fingerprint` · `device` |
| عقد | `contract` |
| مياومة / يومي | `daily wage` · `daily-rate` |
| نهاية الخدمة | `end of service` · `EOS` · `settlement` |
| عطلة رسمية | `public holiday` · `PH` |
| راحة | `rest` · `rest day` |
| إقفال | `close` · `period close` |
| تسوية | `settlement` |
| شت داون | `shutdown` · `free-date` |
| خصم | `deduction` |
| صرف | `disbursement` · `payment` |

### Rule IDs are the fastest index

The docs are densely tagged. When a question is about a rule, grep the family instead of prose:

`BR-*` business rules (156) · `PRD-INV-*` invariants (108) · `FR-ATT-*` attendance · `FR-PAY-*` payroll · `FR-EMP-*` employee · `FR-ROS-*` roster · `FR-BIL-*` billing · `FR-FRI-*` Friday/holiday · `FR-WFL-*` workflow · `FR-MIG-*` migration · `DS-*` design system · `IR-*` internal rules

### Sources in priority order

| Source | Language | Use it for | Sections |
|---|---|---|---|
| `docs/requirements.md` | English | **What** the system must do; confirmed vs inferred | §5 business rules · §12 confirmed · §13 inferred · §14 open questions · §15 contradictions |
| `docs/PRD.md` | English | **How** it is built; field-level screen content | §3 domain · §4 rules engine · §5 functional design · §6 screen catalog |
| `app/src/nav/screens.ts` | Arabic | Screen id, title, one-line summary, module, device, phase | grep Arabic term or screen code |
| `docs/left-questions.md` | Arabic | The one open question, six financial findings, awaited deliverables | small — read whole |
| `docs/screens-ar.md` | Arabic | Screen list, device classes, build phases | small |

Commands:
- `grep -ni "<english term>" docs/requirements.md docs/PRD.md`
- `grep -n "BR-42\|PRD-INV-7" docs/PRD.md docs/requirements.md`
- `sed -n '<start>,<end>p' docs/PRD.md` once grep gives a line number
- `grep -o "id: '<CODE>'.\{0,200\}" app/src/nav/screens.ts`

Check the `[C]` / `[D]` markers in `requirements.md` §5: `[C]` is confirmed by the client, `[D]` is a decision the team made and the client has not signed off. A `[D]` rule is at most `مشتقّ`, never `مثبت`.

## Step 3 — Classify every answer

Each answer gets exactly one tag. This is the most important part of the output.

| Tag | Meaning | Required |
|---|---|---|
| `مثبت` | Documented in requirements/PRD. | Cite file + section. |
| `مشتقّ` | Not stated for this case, but follows a system-wide design pattern (see below). | Name the pattern and say it is a derivation, not a quote. |
| `غير مغطّى` | Not in the docs. | Say so plainly. Then either propose an option for the client to confirm, or flag it as a decision needed — never present the proposal as existing behavior. |

If a question touches money, statutory rules (social security, overtime, leave), or anything the client may act on financially, prefer `غير مغطّى` over a stretched `مشتقّ`.

## Step 4 — The eight patterns

Most "why is it like this?" questions are answered by a system-wide decision, not by the screen. Use these for `مشتقّ` answers:

1. **مؤرَّخ** — contracts, prices, grades, departments are effective-dated; changing one today does not rewrite last month.
2. **مشتقّ لا مُدخَل** — `المطلوب`, billing lines and payable hours are computed from roster + punches, never typed. Some screens are read-only by construction.
3. **المصدر مرئي** — every value carries its origin (آلي / يدوي / مقترح / مرحّل) and a corner mark if hand-adjusted.
4. **الأثر** — every payslip line opens "لماذا هذا الرقم؟" from hour to rule to dinar.
5. **الطابور** — exceptions become review queues with an owner, a due date and escalation; close is blocked while blocking items remain.
6. **معامل لا كود** — client-specific rules are parameters the client edits, not code (that is what the rule engine screens A-9…A-11, A-16 exist for).
7. **إصدار وتجربة** — rule sets and payroll runs are versioned, diffed, and dry-run before activation.
8. **وجهان** — every hour is priced twice: a wage face and a billing face; profitability is the gap.

## Step 5 — Write the file

Path: `docs/answers/YYYY-MM-DD-<slug>.md` (today's date; slug from the topic, e.g. `screens-review`). If that path exists, append a new `##` section rather than overwriting.

**Language follows the questions.** Arabic questions get Arabic answers ready to send to the client. English questions get English. Mixed: answer each in the language it was asked.

**Short means short.** Two to four lines per answer. No preamble, no restating the question at length, no summary of the system. The user is reading this under time pressure.

Format:

```markdown
# ردود على أسئلة العميل — <التاريخ>

> المصدر: <اجتماع / مكالمة / رسالة> — <عدد> أسئلة

---

**١. <السؤال بنصّه>**

`مثبت` — <الجواب في سطرين أو ثلاثة.>
<sub>المرجع: requirements.md §12</sub>

**٢. <السؤال بنصّه>**

`غير مغطّى` — لم يرد هذا في الوثائق. <ما الذي نحتاج قراره، ومن يقرره.>

---

## يحتاج قراراً

- <بند> — <من يقرر>

## ما وعدنا به في الرد

- <أي شيء يصير التزاماً إن أُرسل الرد>
```

Drop either trailing section if empty.

## Step 6 — Report back

In chat, not in the file: state the counts (`X مثبت · Y مشتقّ · Z غير مغطّى`) and name the single question most likely to cause trouble if answered wrong. Give the file path.

If any answer would commit the team to building something not yet in the requirements, say so explicitly — that is a scope change, and the user should know before sending.
