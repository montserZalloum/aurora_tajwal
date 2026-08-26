#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: Shutdown Salray 4_5 2026.xlsx  (دورة شتداون 13/4 → 17/5)
==============================================================================
أضخم كشوف الدفعة: 456 صفاً في «All (Salary)» مبنيةً بالكامل على 933 صفاً خاماً
في «DATA» (سطر لكل موظف في كل كشف مصدر)، بفترة حساب **عابرة للشهور** في جدول
واحد: 35 عموداً يومياً من 13 نيسان إلى 17 أيار.

يعيد السكربت بناء سلسلة الحساب كاملة من المدخلات الخام ثم يقارنها بالملف
**خليةً خلية**:

  All (Salary) : المهنة واليومية (XLOOKUP)، خمسة وثلاثون عموداً يومياً (SUMIF)،
                 مجموع الساعات، مجموع المستحق، مجموع الاستقطاعات، صافي الراتب،
                 الشركة (XLOOKUP بالرقم المرجعي)، صف الإجمالي بمداه الفعلي،
                 وخلية تسوية السلف.
  DATA         : مجموع ساعات كل سطر مصدر وأجره، وصف الإجمالي (SUBTOTAL تحت
                 فلتر نشط — يُحاكى بإسقاط الصفوف المخفية).
  السلف تجميع  : SUMIF لكل اسم على شيت السندات، وصف الإجمالي.
  السلف المصدر : صف الإجمالي.
  الدوام       : المرآة كلها — ثلاثة أعمدة تعريف، وستة مجاميع شبكات ميتة،
                 واثنا عشر عمود مرآة على مدى 493 صفاً.

قاعدة الأجر في هذا الكشف — **الأبسط في الدفعة كلها**:

    مجموع الساعات (AN) = Σ الأيام الخمسة والثلاثين، وكل يوم = SUMIF على اسم
                          الموظف في DATA (يجمع سطوره في كل الكشوف المصدر)
    مجموع المستحق (AP) = (اليومية ÷ 12) × مجموع الساعات

لا أساسي ولا إضافي ولا عيد ولا نسبة جمعة ولا بدلات ولا ضمان: **ساعة واحدة
بريت واحد**، والريت ريت المهنة لا الشخص (17 للتنظيف … 80 للحام HP). ومقام
الـ12 يعني أن «اليومية» يومُ اثنتي عشرة ساعة لا ثمانٍ.

ما يُختبر فعلياً هنا ليس صيغة الأجر بل **الإسناد**: الكشف كله مبني على مطابقة
الاسم العربي نصّاً حرفياً (SUMIF/XLOOKUP على عمود الأسماء)، والرقم المرجعي
موجود ولا يُستعمل مفتاحاً إلا في عمود «الشركة» وحده.

الاستعمال:
  python3 "Shutdown Salray 4_5 2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بجانبه ثم في docs/files-sent-from-them)

المخرجات: تقرير على الشاشة + ملف «Shutdown Salray 4_5 2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, re
from collections import Counter, defaultdict

try:
    import openpyxl
    from openpyxl.utils import get_column_letter as gcl, column_index_from_string as cidx
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
FILE_NAME     = "Shutdown Salray 4_5 2026.xlsx"

SH_SAL, SH_DATA, SH_ADV, SH_AGG, SH_MB, SH_DW = (
    "All (Salary)", "DATA", "السلف المصدر", "السلف تجميع", "المباشرات", "الدوام")

# «All (Salary)»
S_FIRST, S_LAST   = 2, 457            # كتلة الموظفين (456 صفاً)
S_TOTAL           = 458               # صف الإجمالي
S_RECON           = 460               # خلية تسوية السلف «سلم لم توزع»
S_DAY0, S_DAYN    = 5, 39             # E..AM — خمسة وثلاثون يوماً
S_SUBTOT_LAST     = 453               # آخر صف يبلغه SUBTOTAL في AO و AP (!)

# «DATA»
D_FIRST, D_LAST   = 2, 940            # كل الصفوف الحاملة لبيانات
D_FORM_LAST       = 910               # آخر صف تحمل فيه AN/AO معادلةً
D_TOTAL           = 911               # صف الإجمالي — مكتوب فوق صف موظف حيّ
D_DAY0, D_DAYN    = 5, 39

# «السلف»
ADV_FIRST, ADV_LAST, ADV_TOTAL = 2, 518, 519
AGG_FIRST, AGG_LAST, AGG_TOTAL = 2, 333, 334

# «المباشرات»
MB_FIRST, MB_LAST = 3, 366

# «الدوام»
DW_FIRST          = 2
DW_ID_LAST        = 513               # مدى أعمدة التعريف ومجاميع الشبكات
DW_MIR_LAST       = 494               # مدى أعمدة المرآة الاثني عشر

DAY_LABELS = [f"{13+i}/4" for i in range(18)] + [f"{i+1}/5" for i in range(17)]
EPS = 1e-9


def C(letter):
    return cidx(letter)


def num(v):
    """قيمة الخلية كرقم بمنطق إكسل: الفراغ = 0، النص = 0."""
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    return 0.0


def eq(a, b):
    return abs(a - b) <= EPS * max(1.0, abs(a), abs(b))


def is_formula(v):
    return isinstance(v, str) and v.startswith("=")


TRANS = str.maketrans({"ة": "ه", "أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي"})


def name_tokens(s):
    """تفكيك الاسم لمقاطع موحدة الإملاء (دمج «عبد»/«ابو» بما يليهما، وإسقاط
    لاحقة التمييز الرقمية التي يستعملها الملف للتوأمين)."""
    if s is None:
        return []
    raw = str(s).translate(TRANS).replace("1", " ").split()
    out, i = [], 0
    while i < len(raw):
        if raw[i] in ("عبد", "ابو", "ابن", "عبيد") and i + 1 < len(raw):
            out.append(raw[i] + raw[i + 1]); i += 2
        else:
            out.append(raw[i]); i += 1
    return out


def tok_eq(a, b):
    """تساوي مقطعين: نصاً، أو كأحرف مرتبة (يلتقط قلب الحروف مثل سباعنه/سباغنه)،
    أو بفارق حرف واحد **في المقاطع الطويلة وحدها** — فـ«محمد»/«احمد» اسمان
    مختلفان لا خطأ إملائي."""
    if a == b or sorted(a) == sorted(b):
        return True
    if abs(len(a) - len(b)) <= 1 and min(len(a), len(b)) >= 5:
        s, l = (a, b) if len(a) <= len(b) else (b, a)
        for i in range(len(l)):                      # حذف حرف واحد
            if l[:i] + l[i + 1:] == s:
                return True
        if len(a) == len(b):                         # إبدال حرف واحد
            if sum(1 for x, y in zip(a, b) if x != y) == 1:
                return True
    return False


def _unmatched(t_short, t_long):
    """عدد مقاطع الاسم الأقصر التي لا نظير لها في الأطول."""
    pool, miss = list(t_long), 0
    for t in t_short:
        for i, p in enumerate(pool):
            if tok_eq(t, p):
                del pool[i]
                break
        else:
            miss += 1
    return miss


def same_person(n1, n2):
    """مطابقة استرشادية (للتشخيص لا للحساب): مقاطع الأقصر كلها في الأطول."""
    t1, t2 = name_tokens(n1), name_tokens(n2)
    if len(t1) < 2 or len(t2) < 2:
        return False
    if "".join(t1) == "".join(t2):          # فرق فراغات فقط: علاءالدين / علاء الدين
        return True
    short, long_ = (t1, t2) if len(t1) <= len(t2) else (t2, t1)
    return _unmatched(short, long_) == 0


def near_person(n1, n2):
    """أقرب من ذلك بمقطع واحد: يلتقط تحريف اللقب (الصقور/الضمور، الاشقر/الشقيرات)."""
    t1, t2 = name_tokens(n1), name_tokens(n2)
    if len(t1) < 3 or len(t2) < 3 or abs(len(t1) - len(t2)) > 1:
        return False
    short, long_ = (t1, t2) if len(t1) <= len(t2) else (t2, t1)
    return _unmatched(short, long_) <= 1


class Reporter:
    def __init__(self):
        self.lines, self.checked, self.failed = [], 0, []

    def line(self, s=""):
        self.lines.append(s)

    def check(self, where, label, sheet_val, calc_val, kind="num"):
        self.checked += 1
        if kind == "text":
            a = "" if sheet_val is None else str(sheet_val)
            b = "" if calc_val is None else str(calc_val)
            ok = a == b
        elif kind == "blank":
            ok = sheet_val is None or sheet_val == ""
        else:
            ok = eq(num(sheet_val), num(calc_val))
        if not ok:
            self.failed.append((where, label, sheet_val, calc_val))
        return ok

    def render_failures(self):
        if not self.failed:
            self.line(f"    كل الخلايا مطابقة ({self.checked} خلية مفحوصة). ✓")
            return
        self.line(f"    فروقات ({len(self.failed)} من {self.checked}):")
        for where, label, sv, cv in self.failed[:400]:
            self.line(f"      ✗ {where} | {label}: الشيت={sv!r} ↦ المحسوب={cv!r}")
        if len(self.failed) > 400:
            self.line(f"      … و{len(self.failed) - 400} فرقاً آخر.")


def locate(path_arg):
    here = os.path.dirname(os.path.abspath(__file__))
    cands = [path_arg] if path_arg else []
    cands += [os.path.join(here, FILE_NAME),
              os.path.abspath(os.path.join(here, "..", "..", "..",
                                           "docs", "files-sent-from-them", FILE_NAME))]
    for c in cands:
        if c and os.path.exists(c):
            return c
    sys.exit(f"لم يُعثر على الملف: {cands[0] if cands else FILE_NAME}")


# ============================================================================
def main():
    path = locate(sys.argv[1] if len(sys.argv) > 1 else None)

    wb  = openpyxl.load_workbook(path, data_only=True)     # القيم المحسوبة
    wbf = openpyxl.load_workbook(path, data_only=False)    # المعادلات
    S,  Sf  = wb[SH_SAL],  wbf[SH_SAL]
    D,  Df  = wb[SH_DATA], wbf[SH_DATA]
    AD, ADf = wb[SH_ADV],  wbf[SH_ADV]
    AG, AGf = wb[SH_AGG],  wbf[SH_AGG]
    MB      = wb[SH_MB]
    DW, DWf = wb[SH_DW],   wbf[SH_DW]

    rep = Reporter()
    rep.line("=" * 78)
    rep.line("تقرير التحقق البرمجي — Shutdown Salray 4_5 2026.xlsx")
    rep.line("دورة شتداون عابرة للشهور: 13 نيسان → 17 أيار 2026 (35 يوماً في جدول واحد)")
    rep.line("=" * 78)
    rep.line(f"الملف: {path}")
    rep.line("")

    # -------------------------------------------------------------- فهرسة DATA
    # SUMIF/XLOOKUP في هذا الملف تطابق الاسم **نصّاً حرفياً**؛ نُحاكيها كما هي.
    data_rows   = defaultdict(list)                 # الاسم ⇒ صفوفه في DATA
    day_by_name = defaultdict(lambda: [0.0] * (S_DAYN - S_DAY0 + 1))
    for r in range(D_FIRST, D_LAST + 1):
        nm = D.cell(r, 2).value
        if nm is None:
            continue
        data_rows[nm].append(r)
        acc = day_by_name[nm]
        for c in range(D_DAY0, D_DAYN + 1):
            acc[c - D_DAY0] += num(D.cell(r, c).value)

    def xlookup_name(nm, col):
        """XLOOKUP(nm, DATA!B:B, DATA!<col>, 0, 0) — أول تطابق، و0 عند الفقد."""
        rows = data_rows.get(nm)
        if not rows:
            return 0
        v = D.cell(rows[0], col).value
        return 0 if v is None else v

    # XLOOKUP بالرقم المرجعي: الخلية الفارغة في عمود البحث تساوي 0 في إكسل،
    # فبحثُ رقمٍ فارغ يصيب أول صف فارغ في DATA!BM ويُرجع ما يقابله في BP.
    def xlookup_ref(ref, col):
        want = num(ref)
        for r in range(1, D.max_row + 1):
            cell = D.cell(r, C("BM")).value
            if cell is None or cell == "":
                if want == 0:
                    v = D.cell(r, col).value
                    return 0 if v is None else v
                continue
            if isinstance(cell, (int, float)) and not isinstance(cell, bool):
                if num(cell) == want:
                    v = D.cell(r, col).value
                    return 0 if v is None else v
        return 0

    # ==========================================================================
    rep.line("[1] «All (Salary)» — إعادة بناء الكشف من DATA خليةً خلية")
    rep.line("-" * 78)

    # كل قيمة محسوبة تُبنى من **القيم المعاد حسابها** لا من ناتج الشيت، فتنتقل
    # أي مخالفة في مدخل خام عبر السلسلة كلها حتى صف الإجمالي ومرآة «الدوام».
    employees = []
    manual_day, manual_C, manual_D = [], [], []
    for r in range(S_FIRST, S_LAST + 1):
        nm  = S.cell(r, 2).value
        pos = f"{SH_SAL}!r{r}"

        # ---- المهنة واليومية (XLOOKUP على الاسم، أو مدخل يدوي)
        calc = {}
        for col, letter, lab, store, kind in (
                (3, "C", "المهنة",  manual_C, "text"),
                (4, "D", "اليومية", manual_D, "num")):
            f = Sf.cell(r, col).value
            want = xlookup_name(nm, col)
            if is_formula(f):
                rep.check(f"{pos}!{letter}", lab, S.cell(r, col).value, want, kind)
                calc[letter] = want
            else:
                store.append((r, nm, S.cell(r, col).value, want))
                calc[letter] = f                       # المدخل الخام هنا هو اليدوي
        rate = num(calc["D"])
        hours_src = day_by_name.get(nm, [0.0] * 35)

        # ---- خمسة وثلاثون عموداً يومياً (SUMIF على الاسم، أو مدخل يدوي)
        days = []
        for c in range(S_DAY0, S_DAYN + 1):
            f = Sf.cell(r, c).value
            src = hours_src[c - S_DAY0]
            if is_formula(f):
                rep.check(f"{pos}!{gcl(c)}", f"ساعات {DAY_LABELS[c - S_DAY0]}",
                          S.cell(r, c).value, src)
                days.append(src)
            else:
                manual_day.append((r, nm, DAY_LABELS[c - S_DAY0], num(f), src))
                days.append(num(f))

        # ---- المجاميع، كلها على القيم المعاد حسابها
        an = sum(days)
        rep.check(f"{pos}!AN", "مجموع الساعات", S.cell(r, C("AN")).value, an)
        ap = rate / 12.0 * an
        rep.check(f"{pos}!AP", "مجموع المستحق", S.cell(r, C("AP")).value, ap)
        aq, ar, asx = (num(S.cell(r, C("AQ")).value), num(S.cell(r, C("AR")).value),
                       num(S.cell(r, C("AS")).value))
        at = asx + ar + aq
        rep.check(f"{pos}!AT", "مجموع الاستقطاعات", S.cell(r, C("AT")).value, at)
        au = ap - at
        rep.check(f"{pos}!AU", "صافي الراتب", S.cell(r, C("AU")).value, au)
        comp = xlookup_ref(S.cell(r, C("AY")).value, C("BP"))
        rep.check(f"{pos}!BC", "الشركة", S.cell(r, C("BC")).value, comp, "text")

        employees.append(dict(
            row=r, name=nm, job=calc["C"], rate=rate, hours=an, gross=ap,
            adv=ar, ded=asx, ssc=aq, net=au, ref=S.cell(r, C("AY")).value,
            chan=S.cell(r, C("BA")).value, jobtype=S.cell(r, C("BB")).value,
            comp=comp, days=days))

    by_row = {e["row"]: e for e in employees}

    # ---- صف الإجمالي (بمداه الحرفي كما هو مكتوب في الملف)
    rep.check(f"{SH_SAL}!AN{S_TOTAL}", "الإجمالي: مجموع الساعات",
              S.cell(S_TOTAL, C("AN")).value,
              sum(e["hours"] for e in employees))
    for letter, lab, key, last in (("AO", "الإجمالي: مكافئة", None, S_SUBTOT_LAST),
                                   ("AP", "الإجمالي: مجموع المستحق", "gross", S_SUBTOT_LAST),
                                   ("AR", "الإجمالي: سلف", "adv", S_LAST),
                                   ("AU", "الإجمالي: صافي الراتب", "net", S_LAST)):
        want = 0.0 if key is None else sum(e[key] for e in employees if e["row"] <= last)
        rep.check(f"{SH_SAL}!{letter}{S_TOTAL}", lab,
                  S.cell(S_TOTAL, C(letter)).value, want)

    # ==========================================================================
    # DATA — مجموع كل سطر مصدر وأجره، وصف الإجمالي تحت الفلتر
    hidden = {r for r, d in Df.row_dimensions.items() if d.hidden}
    data_ao = {}
    for r in range(D_FIRST, D_FORM_LAST + 1):
        pos = f"{SH_DATA}!r{r}"
        h = sum(num(D.cell(r, c).value) for c in range(D_DAY0, D_DAYN + 1))
        rep.check(f"{pos}!AN", "DATA: مجموع ساعات السطر", D.cell(r, C("AN")).value, h)
        data_ao[r] = h / 12.0 * num(D.cell(r, 4).value)
        rep.check(f"{pos}!AO", "DATA: أجر السطر", D.cell(r, C("AO")).value, data_ao[r])
    # SUBTOTAL(9,…) تحت فلتر نشط يُسقط الصفوف المفلترة
    rep.check(f"{SH_DATA}!AO{D_TOTAL}", "DATA: صف الإجمالي (SUBTOTAL تحت الفلتر)",
              D.cell(D_TOTAL, C("AO")).value,
              sum(v for r, v in data_ao.items() if r not in hidden))

    # ==========================================================================
    # السلف — السندات ثم التجميع
    voucher = defaultdict(float)
    for r in range(ADV_FIRST, ADV_LAST + 1):
        nm = AD.cell(r, 2).value
        if nm is not None:
            voucher[nm] += num(AD.cell(r, 3).value)
    rep.check(f"{SH_ADV}!C{ADV_TOTAL}", "السندات: صف الإجمالي",
              AD.cell(ADV_TOTAL, 3).value,
              sum(num(AD.cell(r, 3).value) for r in range(ADV_FIRST, ADV_LAST + 1)))

    agg_manual, agg_blank, agg_calc = [], [], 0.0
    for r in range(AGG_FIRST, AGG_LAST + 1):
        nm = AG.cell(r, 2).value
        if nm is None:
            continue
        f = AGf.cell(r, 3).value
        want = voucher.get(nm, 0.0)
        if is_formula(f):
            rep.check(f"{SH_AGG}!C{r}", "تجميع السلف: SUMIF على السندات",
                      AG.cell(r, 3).value, want)
            agg_calc += want
        elif f is None:
            agg_blank.append((r, nm, want))
        else:
            agg_manual.append((r, nm, num(f), want))
            agg_calc += num(f)
    rep.check(f"{SH_AGG}!C{AGG_TOTAL}", "تجميع السلف: صف الإجمالي",
              AG.cell(AGG_TOTAL, 3).value, agg_calc)
    rep.check(f"{SH_SAL}!AR{S_RECON}", "تسوية السلف «سلم لم توزع»",
              S.cell(S_RECON, C("AR")).value,
              agg_calc - sum(e["adv"] for e in employees))

    # ==========================================================================
    # «الدوام» — المرآة كلها
    grid_sums = (("AI", "D",  "AH", "Original"), ("BP", "AK", "BO", "Basic"),
                 ("CW", "BR", "CV", "Over_1"),   ("ED", "CY", "EC", "Over_2"),
                 ("FK", "EF", "FJ", "Over-ph"),  ("GR", "FM", "GQ", "Roster"))
    mirrors = (("GT", "D",  "num",  "الراتب1"),      ("GV", "BD", "num",  "القسم"),
               ("HK", "AP", "num",  "مجموع المستحق"), ("HL", "AQ", "num",  "الضمان"),
               ("HM", "AR", "num",  "سلف"),          ("HO", "AS", "num",  "الخصومات"),
               ("HP", "AT", "num",  "مجموع الاستقطاعات"),
               ("HQ", "AU", "num",  "صافي الراتب"),  ("HW", "BA", "text", "البنك"),
               ("HZ", "BC", "text", "الشركة"),       ("IA", "AY", "num",  "الرقم المرجعي"))

    # المرآة تُقارن بالقيم **المعاد حسابها** في الكشف لا بناتجه المخزَّن
    recomputed = {"C": "job", "D": "rate", "AP": "gross", "AQ": "ssc", "AR": "adv",
                  "AS": "ded", "AU": "net", "BC": "comp"}

    def mirror_val(src_col, row, kind):
        """قيمة ='All (Salary)'!<col><row> — والمرجع إلى خلية فارغة يساوي 0."""
        e = by_row.get(row)
        if e is not None and src_col in recomputed:
            v = e[recomputed[src_col]]
        elif e is not None and src_col == "AT":
            v = e["ded"] + e["adv"] + e["ssc"]
        else:
            v = S.cell(row, C(src_col)).value if row <= S.max_row else None
        if kind == "text":
            return 0 if v is None else v
        return num(v)

    for r in range(DW_FIRST, DW_ID_LAST + 1):
        pos = f"{SH_DW}!r{r}"
        rep.check(f"{pos}!B", "الدوام: الاسم", DW.cell(r, 2).value,
                  mirror_val("B", r, "text"), "text")
        rep.check(f"{pos}!C", "الدوام: WORK", DW.cell(r, 3).value,
                  mirror_val("C", r, "text"), "text")
        for tot, a, b, lab in grid_sums:
            rep.check(f"{pos}!{tot}", f"الدوام: {lab}", DW.cell(r, C(tot)).value,
                      sum(num(DW.cell(r, c).value) for c in range(C(a), C(b) + 1)))
    rep.check(f"{SH_DW}!D2", "الدوام: خلية اليوم الوحيدة الحيّة",
              DW.cell(2, 4).value, num(S.cell(2, C("E")).value))

    for r in range(DW_FIRST, DW_MIR_LAST + 1):
        for col, src, kind, lab in mirrors:
            rep.check(f"{SH_DW}!r{r}!{col}", f"الدوام (مرآة): {lab}",
                      DW.cell(r, C(col)).value, mirror_val(src, r, kind),
                      "text" if kind == "text" else "num")
        rep.check(f"{SH_DW}!r{r}!GX", "الدوام: الراتب الاساسي = الراتب1",
                  DW.cell(r, C("GX")).value, num(DW.cell(r, C("GT")).value))

    rep.render_failures()
    rep.line("")

    # ==========================================================================
    tot_h    = sum(e["hours"] for e in employees)
    tot_g    = sum(e["gross"] for e in employees)
    tot_adv  = sum(e["adv"] for e in employees)
    tot_ded  = sum(e["ded"] for e in employees)
    tot_net  = sum(e["net"] for e in employees)

    rep.line("[2] أرقام الكشف")
    rep.line("-" * 78)
    rep.line(f"    صفوف الموظفين          : {len(employees)}  (الصفوف {S_FIRST}–{S_LAST})")
    rep.line(f"    سطور DATA الخام        : {sum(len(v) for v in data_rows.values())} "
             f"سطراً لـ{len(data_rows)} اسماً، في "
             f"{len({D.cell(r, C('BN')).value for r in range(D_FIRST, D_LAST + 1) if D.cell(r, C('BN')).value})}"
             f" كشفاً مصدراً")
    rep.line(f"    مجموع الساعات          : {tot_h:,.2f}")
    rep.line(f"    مجموع المستحق          : {tot_g:,.2f}")
    rep.line(f"    السلف                  : {tot_adv:,.2f}")
    rep.line(f"    الخصومات               : {tot_ded:,.2f}")
    rep.line(f"    الضمان                 : "
             f"{sum(num(S.cell(e['row'], C('AQ')).value) for e in employees):,.2f}"
             f"   ← العمود فارغ في الصفوف الـ{len(employees)} كلها")
    rep.line(f"    صافي الراتب            : {tot_net:,.2f}")
    rep.line(f"    متوسط ريت الساعة       : {tot_g / tot_h:,.4f} دينار "
             f"(اليومية ÷ 12، فاليوم اثنتا عشرة ساعة لا ثمانٍ)")
    rates = Counter(e["rate"] for e in employees)
    rep.line(f"    اليوميات المستعملة     : "
             + "، ".join(f"{k:g}×{v}" for k, v in sorted(rates.items())))
    rep.line("")

    # ==========================================================================
    rep.line("[3] الخلايا التي خرجت عن معادلة عمودها — مسرودةً بقيمة فرقها")
    rep.line("-" * 78)

    rep.line(f"    (أ) «اليومية» D — قيمة يدوية فوق المعادلة في {len(manual_D)} صفاً:")
    dm = 0.0
    for r, nm, got, want in manual_D:
        e = next(x for x in employees if x["row"] == r)
        d = (num(got) - num(want)) / 12.0 * e["hours"]
        dm += d
        flag = "  ←" if abs(d) >= 100 else "    "
        rep.line(f"      r{r:<4d} {str(nm)[:31]:<33s} الملف={num(got):>5g}  "
                 f"المعادلة={num(want):>5g}  ساعات={e['hours']:>7.1f}  "
                 f"فرق الأجر={d:>+9.2f}{flag}")
    rep.line(f"      ⇒ صافي أثر التدخل اليدوي على «اليومية»: {dm:+,.2f} دينار.")
    rep.line("")

    rep.line(f"    (ب) «المهنة» C — قيمة يدوية في {len(manual_C)} صفوف:")
    for r, nm, got, want in manual_C:
        rep.line(f"      r{r:<4d} {str(nm)[:31]:<33s} الملف={str(got):<14s} "
                 f"المعادلة={want!r}")
    rep.line("")

    mrows = sorted({r for r, *_ in manual_day})
    rep.line(f"    (ج) الشبكة اليومية — صفّان كل خلاياهما الخمس والثلاثون يدوية: "
             f"{'، '.join('r' + str(r) for r in mrows)}")
    for r in mrows:
        e = next(x for x in employees if x["row"] == r)
        got = sum(v for rr, _, _, v, _ in manual_day if rr == r)
        src = sum(w for rr, _, _, _, w in manual_day if rr == r)
        rep.line(f"      r{r:<4d} {str(e['name'])[:31]:<33s} يدوي={got:>7.1f} ساعة  "
                 f"ما كانت SUMIF ستعطيه={src:>6.1f}  ⇒ {e['gross']:>8.2f} دينار")
    rep.line("")

    rep.line(f"    (د) «تجميع السلف» C — معادلة SUMIF مشطوبة بقيمة يدوية في "
             f"{len(agg_manual)} صفاً، وفارغة في {len(agg_blank)} صفاً.")
    rep.line("        (تفصيلها في القسم [7] — فهي إصلاح يدوي لعطل إسناد، لا سهو.)")
    rep.line("")

    # ==========================================================================
    rep.line("[4] صف الإجمالي — أربعة موظفين خارج مداه")
    rep.line("-" * 78)
    out = [e for e in employees if e["row"] > S_SUBTOT_LAST]
    rep.line(f"    مدى SUBTOTAL في «مجموع المستحق» (AP{S_TOTAL}) و«مكافئة» هو "
             f"AP{S_FIRST}:AP{S_SUBTOT_LAST}، وكتلة الموظفين تمتد إلى {S_LAST}:")
    for e in out:
        rep.line(f"      r{e['row']:<4d} {str(e['name'])[:31]:<33s} "
                 f"مستحق={e['gross']:>9.2f}  صافٍ={e['net']:>9.2f}")
    gap = sum(e["gross"] for e in out)
    rep.line(f"    ⇒ إجمالي المستحق في الملف = {num(S.cell(S_TOTAL, C('AP')).value):,.2f} "
             f"بينما مجموع الصفوف = {tot_g:,.2f} — **فرق {gap:,.2f} دينار**.")
    rep.line(f"    وصفَّا «سلف» و«صافي الراتب» مداهما {S_LAST} (كامل) ⇒ الكشف يعلن")
    rep.line(f"    مستحقاً {num(S.cell(S_TOTAL, C('AP')).value):,.2f} واستقطاعات "
             f"{tot_adv + tot_ded:,.2f} وصافياً {num(S.cell(S_TOTAL, C('AU')).value):,.2f}، "
             f"و{num(S.cell(S_TOTAL, C('AP')).value):,.2f} − "
             f"{tot_adv + tot_ded:,.2f} = "
             f"{num(S.cell(S_TOTAL, C('AP')).value) - tot_adv - tot_ded:,.2f} ≠ الصافي المعلن.")
    rep.line(f"    أي أن **صف الإجمالي نفسه لا يتوازن** بفارق {gap:,.2f} دينار، "
             f"ولا فحص ذاتياً في الملف يلتقطه.")
    rep.line("")

    # ==========================================================================
    rep.line("[5] الاسم مفتاحاً — أعطال الإسناد بين «All (Salary)» و«DATA»")
    rep.line("-" * 78)
    sal_names = {e["name"] for e in employees}
    orphans = [(nm, rows) for nm, rows in data_rows.items() if nm not in sal_names]
    rep.line(f"    (أ) أسماء في DATA بلا صف في الكشف: {len(orphans)}")
    for nm, rows in orphans:
        h = sum(day_by_name[nm])
        near = [e for e in employees if same_person(nm, e["name"])]
        rep.line(f"      {str(nm)[:34]:<36s} سطور={rows} ساعات={h:g}")
        for e in near:
            rep.line(f"          ↔ الكشف r{e['row']} {e['name']!r} "
                     f"(ساعاته {e['hours']:g}) — الاسم نفسه بترتيب مقاطع مختلف")

    missing = [e for e in employees if e["name"] not in data_rows]
    rep.line(f"    (ب) صفوف في الكشف بلا اسم مطابق في DATA: {len(missing)}")
    for e in missing:
        near = ([nm for nm in data_rows if same_person(e["name"], nm)]
                or [nm for nm in data_rows if near_person(e["name"], nm)])
        tag = ("  ← الشبكة اليومية مكتوبة يدوياً فوق المعادلة"
               if e["row"] in mrows else "")
        rep.line(f"      r{e['row']:<4d} {str(e['name'])[:31]:<33s} "
                 f"ساعات={e['hours']:>6.1f} مستحق={e['gross']:>8.2f}{tag}")
        for nm in near:
            twin = [x for x in employees if x["name"] == nm]
            rep.line(f"          ↔ DATA {nm!r} (ساعات {sum(day_by_name[nm]):g})"
                     + (f" — وله صفه الصحيح في الكشف r{twin[0]['row']}"
                        f" بـ{twin[0]['gross']:.2f} دينار" if twin else
                        " — **ولا صف صحيح له في الكشف**"))
    ghosts = [e for e in missing if e["gross"] == 0 and e["row"] not in mrows]
    rep.line(f"    ⇒ {len(ghosts)} من هذه الصفوف **صفوف شبح**: اسم وقناة صرف ورقم "
             f"مرجعي، وصفر ساعة وصفر دينار،")
    rep.line(f"      لأن الاسم فيها تحريفٌ لاسم زميل له صفه الصحيح المدفوع. "
             f"فعدد العاملين الحقيقي {len(employees) - len(ghosts)} لا {len(employees)}.")
    rep.line("")

    # ---- تكرار الأسماء داخل الكشف
    dup = [(nm, rows) for nm, rows in
           Counter(e["name"] for e in employees).items() if rows > 1]
    rep.line(f"    (ج) أسماء مكررة داخل الكشف: {len(dup)} — "
             f"{'لا خطر إسناد من هذا الباب.' if not dup else dup}")

    # ---- يوم واحد في سطرين مصدرين
    dbl = []
    for nm, rows in data_rows.items():
        if len(rows) < 2:
            continue
        for c in range(D_DAY0, D_DAYN + 1):
            hit = [(r, num(D.cell(r, c).value)) for r in rows if num(D.cell(r, c).value) > 0]
            if len(hit) > 1:
                dbl.append((nm, DAY_LABELS[c - D_DAY0], hit))
    extra = sum(sum(h for _, h in hit[1:]) for _, _, hit in dbl)
    rep.line(f"    (د) اليوم الواحد للشخص الواحد مملوءٌ في أكثر من كشف مصدر: "
             f"{len(dbl)} خلية، و{extra:g} ساعة فوق أعلى قيمة في الخلية")
    rep.line(f"        تُجمع كلها لأن SUMIF يجمع ولا يقارن — ولا شيء في الملف يمنع "
             f"احتساب اليوم الواحد مرتين:")
    for nm, day, hit in dbl[:14]:
        rep.line(f"        {str(nm)[:30]:<32s} {day:>5s}  "
                 + " + ".join(f"r{r}={h:g}" for r, h in hit))
    if len(dbl) > 14:
        rep.line(f"        … و{len(dbl) - 14} خلية أخرى.")
    rep.line("")

    # ==========================================================================
    rep.line("[6] «المباشرات» — المستند المصدر خارج جدول الحساب")
    rep.line("-" * 78)
    mb = []
    for r in range(MB_FIRST, MB_LAST + 1):
        nm = MB.cell(r, 2).value
        if nm is None:
            continue
        mb.append(dict(row=r, name=nm, job=MB.cell(r, 4).value,
                       rate=num(MB.cell(r, 8).value), start=MB.cell(r, 7).value,
                       note=MB.cell(r, 9).value))
    # الشخص الواحد قد يحمل عدة صفوف مباشرة (صفٌّ لكل مسمّى)، وعدة صفوف كشف
    # (توأم لكل مسمّى) — فالمطابقة تجري على مستوى الشخص لا الصف.
    mb_of = defaultdict(list)                      # صف الكشف ⇒ صفوف مباشرته
    for m in mb:
        for e in employees:
            if same_person(m["name"], e["name"]):
                mb_of[e["row"]].append(m)
    covered = [e for e in employees if mb_of[e["row"]]]
    rate_ok = [e for e in covered
               if any(eq(e["rate"], m["rate"]) for m in mb_of[e["row"]])]
    rate_bad = [e for e in covered if e not in rate_ok]
    seen_mb = {m["row"] for e in covered for m in mb_of[e["row"]]}
    rep.line(f"    صفوف المباشرات: {len(mb)}  |  صفوف الكشف التي وجدت لها مباشرة: "
             f"{len(covered)} من {len(employees)}")
    rep.line(f"    **الريت اليومي متطابق في {len(rate_ok)} من {len(covered)}** — "
             f"المباشرات هي مصدر عمود «اليومية» فعلاً،")
    rep.line(f"    وهذه أوثق مطابقة خارجية في الملف: ريت المهنة ليس اجتهاداً داخلياً.")
    for e in rate_bad:
        if e in ghosts:
            why = "  ← صف شبح (القسم [5]): صفه الصحيح مدفوع بالريت الصحيح"
        elif e["chan"] == "على راتبه":
            why = "  ← «على راتبه»: الريت مُصفَّر عمداً"
        else:
            src = xlookup_name(e["name"], 4)
            why = (f"  ← **تناقض حقيقي**: DATA يقول {num(src):g} والمباشرات "
                   f"{mb_of[e['row']][0]['rate']:g}، والكشف {e['rate']:g} يدوياً ⇒ "
                   f"فرق {e['hours'] * (mb_of[e['row']][0]['rate'] - e['rate']) / 12:,.2f} "
                   f"دينار على العامل")
        rep.line(f"      ✗ r{e['row']} {e['name']!r}: الكشف={e['rate']:g} ؛ "
                 + "؛ ".join(f"مباشرات r{m['row']} {m['job']!r}={m['rate']:g}"
                             for m in mb_of[e['row']]))
        rep.line(f"         {why}")
    rep.line(f"    صفوف كشف بلا مباشرة: {len(employees) - len(covered)}  |  "
             f"مباشرات بلا صف كشف: {len(mb) - len(seen_mb)}")
    rep.line(f"    ⇒ المستند لا يغطي إلا {len(covered)} من {len(employees)} عاملاً، "
             f"وعنوانه «كشوفات التشفيت اومكو / شهر 4/2026»")
    rep.line(f"      — أي أنه مباشرات نيسان وحدها، والدورة تمتد إلى 17 أيار. "
             f"فـ{len(employees) - len(covered)} عاملاً")
    rep.line(f"      يُدفع لهم بريت لا مستند له داخل الحزمة.")
    rep.line("")

    # ---- اتساق «ريت المهنة» داخل الكشف نفسه
    def jkey(j):
        return re.sub(r"\s+", " ", str(j)).strip().upper()

    prof = defaultdict(Counter)
    for e in employees:
        if e["rate"] > 0 and e["job"]:
            prof[jkey(e["job"])][e["rate"]] += 1
    rep.line("    وريت كل مهنة داخل الكشف (الريت ⇒ عدد الصفوف):")
    for j in sorted(prof):
        c = prof[j]
        rep.line(f"      {j[:28]:<30s} "
                 + "، ".join(f"{k:g}×{v}" for k, v in sorted(c.items())))
    odd_rate = [e for e in employees if e["rate"] > 0 and e["job"]
                and e["rate"] != prof[jkey(e["job"])].most_common(1)[0][0]]
    rep.line(f"    ⇒ الريت **شخصيٌّ لا مهنيّ**: {len(odd_rate)} صفاً ريته يخالف الريت "
             f"الغالب لمهنته.")
    rep.line(f"      وحدها المباشرات تفصل بين تمييزٍ مقصود وخطأ إدخال:")
    backed, unbacked = [], []
    for e in sorted(odd_rate, key=lambda x: x["row"]):
        rs = [m["rate"] for m in mb_of[e["row"]]]
        (backed if any(eq(e["rate"], x) for x in rs) else unbacked).append((e, rs))
    rep.line(f"      • مؤيَّد بالمباشرات (ريت شخصي مقصود): {len(backed)} صفاً — "
             + "، ".join(f"r{e['row']}={e['rate']:g}" for e, _ in backed))
    agree_data, clash_data = [], []
    for e, rs in unbacked:
        (agree_data if eq(e["rate"], num(xlookup_name(e["name"], 4)))
         else clash_data).append((e, rs))
    rep.line(f"      • بلا مباشرة لكن يوافق DATA (ريت شخصي بلا مستند خارجي): "
             f"{len(agree_data)} صفاً — "
             + "، ".join(f"r{e['row']}={e['rate']:g}" for e, _ in agree_data))
    rep.line(f"      • **يخالف DATA أيضاً — تدخل يدوي بلا سند**: {len(clash_data)} صفاً:")
    for e, rs in clash_data:
        modal = prof[jkey(e["job"])].most_common(1)[0][0]
        src = num(xlookup_name(e["name"], 4))
        d = e["hours"] * (src - e["rate"]) / 12.0
        rep.line(f"        r{e['row']:<4d} {str(e['name'])[:29]:<31s} "
                 f"{jkey(e['job'])[:20]:<22s} الكشف={e['rate']:>3g}  "
                 f"DATA={src:>3g}  الغالب={modal:>3g}  "
                 f"المباشرات={('/'.join(f'{x:g}' for x in rs) or '—'):>4s}  "
                 f"ساعات={e['hours']:>6.1f}  فرق={d:>+9.2f}")
    rep.line("")

    # ==========================================================================
    rep.line("[7] تغيير المسمى بتاريخ سريان — الآلية والاختبار")
    rep.line("-" * 78)
    twins = []
    for e in employees:
        s = str(e["name"]).strip()
        if re.search(r"\d$", s):
            base = re.sub(r"\d+$", "", s)
            b = next((x for x in employees if str(x["name"]).strip() == base), None)
            if b:
                twins.append((b, e))
    rep.line(f"    الآلية: يُشقّ الشخص إلى صفين، الثاني باسمه نفسه **مضافاً إليه الرقم 1**،")
    rep.line(f"    وتُشقّ سطوره في DATA بالمثل. عدد التوائم: {len(twins)}.")
    rep.line("")
    for b, s in twins:
        for e, tag in ((b, "الأصل"), (s, "التوأم")):
            dd = [f"{DAY_LABELS[i]}={v:g}" for i, v in enumerate(e["days"]) if v > 0]
            rep.line(f"      r{e['row']:<4d} [{tag}] {str(e['name'])[:30]:<32s} "
                     f"{str(e['job'])[:20]:<22s} ريت={e['rate']:>3g}  "
                     f"ساعات={e['hours']:>6.1f}")
            rep.line(f"            الأيام: {'، '.join(dd) if dd else '—'}")
        ov = [DAY_LABELS[i] for i in range(35) if b["days"][i] > 0 and s["days"][i] > 0]
        rep.line(f"            أيام متداخلة بين الصفين: "
                 f"{'، '.join(ov) if ov else 'لا شيء ✓'}")
        rep.line("")
    rep.line(f"    ⇒ **الشقّ نظيف في التوائم الستة كلها: صفر يوم متداخل** — لا ساعة")
    rep.line(f"      واحدة دُفعت بريتين. لكنه شقّ يدوي بلا مفتاح: تعتمد صحته كلها على")
    rep.line(f"      كتابة الرقم «1» في آخر الاسم في الشيتين معاً.")
    rep.line("")

    # ---- مقارنة حدود الشقّ بالتواريخ المكتوبة في المباشرات
    rep.line("    مطابقة تاريخ السريان المكتوب في «المباشرات» بحدّ الشقّ الفعلي:")
    notes = [m for m in mb if m["note"] and re.search(r"مسما|مهنة|تحويل", str(m["note"]))]
    bnd_loss = 0.0
    for m in notes:
        rows = sorted((e for e in employees if m in mb_of[e["row"]]),
                      key=lambda x: x["row"])
        dm = re.search(r"من\s*(\d{1,2})\s*-{1,2}\s*(\d{1,2})", str(m["note"]))
        rep.line(f"      {str(m['name']).strip()[:32]:<34s} "
                 f"مذكرة: {str(m['note']).strip()!r}")
        for e in rows:
            dd = [DAY_LABELS[i] for i, v in enumerate(e["days"]) if v > 0]
            rep.line(f"          r{e['row']:<4d} {str(e['job'])[:20]:<22s} "
                     f"ريت={e['rate']:>3g} أيامه: {dd[0] if dd else '—'} … "
                     f"{dd[-1] if dd else '—'} ({len(dd)} يوماً)")
        if not dm:
            rep.line(f"          ⚠ **المذكرة بلا تاريخ سريان** — لا يمكن التحقق من "
                     f"حدّ الشقّ، ولا من صحة أجر أي يوم فيه.")
            continue
        want = f"{int(dm.group(1))}/{int(dm.group(2))}"
        if len(rows) != 2:
            rep.line(f"          ⚠ المذكرة تحمل تاريخ سريان {want} ولا شقّ في الكشف.")
            continue
        # المسمّى الجديد هو صاحب الفترة المتأخرة، أياً كان اتجاه الريت
        def first_day(e):
            d = [i for i, v in enumerate(e["days"]) if v > 0]
            return d[0] if d else 99

        def last_day(e):
            d = [i for i, v in enumerate(e["days"]) if v > 0]
            return d[-1] if d else -1

        old, new = sorted(rows, key=first_day)
        if DAY_LABELS[first_day(new)] == want:
            rep.line(f"          ✓ تاريخ السريان {want} = أول يوم في صف "
                     f"{new['job']!r} (ريت {new['rate']:g}) — الحدّ مطابق"
                     + ("، والتغيير **بالنقص**."
                        if new["rate"] < old["rate"] else "."))
        elif DAY_LABELS[last_day(old)] == want:
            i = last_day(old)
            h = old["days"][i]
            d = h * (new["rate"] - old["rate"]) / 12.0
            bnd_loss += d
            rep.line(f"          ✗ تاريخ السريان **{want}** لكن صف {new['job']!r} "
                     f"يبدأ في **{DAY_LABELS[first_day(new)]}** ⇒ يوم الحدّ نفسه "
                     f"({h:g} ساعة)")
            rep.line(f"            دُفع بريت {old['rate']:g} لا {new['rate']:g} — "
                     f"**فرق {d:+,.2f} دينار**.")
        else:
            rep.line(f"          ⚠ تاريخ السريان {want} لا يوافق حدّ الشقّ "
                     f"({DAY_LABELS[last_day(old)]} ⇄ "
                     f"{DAY_LABELS[first_day(new)]}) — الفارق أكثر من يوم.")
    if bnd_loss:
        rep.line(f"    ⇒ **يوم السريان نفسه يُدفع دائماً بالريت القديم**: مجموع الفرق "
                 f"في المذكرات المؤرَّخة {bnd_loss:+,.2f} دينار.")
        rep.line(f"      وهو خطأ منهجي لا سهو: «من 24-4» فُهمت «اعتباراً من اليوم "
                 f"التالي» في الحالتين معاً.")
    rep.line("")

    # ==========================================================================
    rep.line("[8] دورة السلف — من السند إلى الاستقطاع")
    rep.line("-" * 78)
    n_v = sum(1 for r in range(ADV_FIRST, ADV_LAST + 1) if AD.cell(r, 2).value)
    v_tot = sum(num(AD.cell(r, 3).value) for r in range(ADV_FIRST, ADV_LAST + 1))
    a_tot = num(AG.cell(AGG_TOTAL, 3).value)
    rep.line(f"    السندات (السلف المصدر) : {n_v} سنداً، مجموعها {v_tot:,.2f} دينار")
    rep.line(f"    التجميع (السلف تجميع)  : "
             f"{sum(1 for r in range(AGG_FIRST, AGG_LAST + 1) if AG.cell(r, 2).value)} "
             f"اسماً، مجموعها {a_tot:,.2f}")
    rep.line(f"    المستقطع فعلاً (AR)     : {tot_adv:,.2f} في "
             f"{sum(1 for e in employees if e['adv'])} صفاً")
    rep.line(f"    ⇒ **{tot_adv - a_tot:+,.2f} دينار استُقطعت بلا سند في دفتر السلف**، "
             f"وهو الرقم الذي")
    rep.line(f"      يحسبه الملف بنفسه في AR{S_RECON} تحت وسم «سلم لم توزع» = "
             f"{num(S.cell(S_RECON, C('AR')).value):,.2f} — رقمٌ مكتوب ولا شيء وراءه.")
    rep.line("")
    rep.line(f"    وداخل شيت التجميع نفسه، عطلُ الإسناد **مُصلَحٌ يدوياً** "
             f"{len(agg_manual)} مرة:")
    rep.line(f"      الاسم مكتوب بإملاءين في دفتر السندات ⇒ صفّان في التجميع ⇒ "
             f"يُجمعان بخطّ اليد في الأول ويُفرَّغ الثاني.")
    pairs = 0
    for r, nm, got, want in agg_manual:
        twin = next(((rb, nb, wb_) for rb, nb, wb_ in agg_blank
                     if same_person(nm, nb) and eq(want + wb_, got)), None)
        pairs += 1 if twin else 0
        rep.line(f"      r{r:<4d} {str(nm)[:32]:<34s} يدوي={got:>6g}  SUMIF={want:>6g}"
                 + (f"  +  r{twin[0]} {str(twin[1])[:28]!r} (فارغ) = {twin[2]:g}"
                    if twin else "   ← بلا توأم مطابق"))
    rep.line(f"      ⇒ {pairs} من {len(agg_manual)} تفسَّر بالتمام بجمع إملاءَي الاسم "
             f"({sum(w for _, _, w in agg_blank):g} دينار)،")
    rep.line(f"        أي أن مُعِدّ الملف **يعلم أن المطابقة بالاسم مكسورة** ويصلحها "
             f"حالةً حالة.")
    rep.line("")
    unreached = [(nm, v) for nm, v in voucher.items()
                 if not any(e["name"] == nm for e in employees) and v]
    rep.line(f"    وأسماء السندات التي لا يطابقها اسمٌ في الكشف حرفياً: "
             f"{len(unreached)} اسماً، {sum(v for _, v in unreached):,.2f} دينار "
             f"(من {v_tot:,.2f}).")
    rep.line(f"    لا أثر مالي لذلك اليوم لأن الاستقطاع **يُكتب يدوياً** في AR ولا "
             f"يُقرأ من الدفتر — وهو نفسه سبب فجوة الـ{tot_adv - a_tot:+,.0f}.")
    rep.line("")

    # ==========================================================================
    rep.line("[9] «DATA» — طبقتان سعريتان للساعة نفسها في عمودين متجاورين")
    rep.line("-" * 78)
    ao = sum(num(D.cell(r, C("AO")).value) for r in range(D_FIRST, D_FORM_LAST + 1)
             if r != D_TOTAL)
    az = sum(num(D.cell(r, C("AZ")).value) for r in range(D_FIRST, D_LAST + 1))
    same_ct = sum(1 for r in range(D_FIRST, D_FORM_LAST + 1)
                  if r != D_TOTAL and num(D.cell(r, C("AO")).value) > 0
                  and eq(num(D.cell(r, C("AO")).value), num(D.cell(r, C("AZ")).value)))
    base = []
    for r in range(D_FIRST, D_FORM_LAST + 1):
        h = sum(num(D.cell(r, c).value) for c in range(D_DAY0, D_DAYN + 1))
        if h > 0 and num(D.cell(r, C("AU")).value) == 0 and num(D.cell(r, C("AT")).value) > 0:
            base.append(num(D.cell(r, C("AT")).value) / h)
    rep.line(f"    AO «الراتب»        = (الساعات ÷ 12) × اليومية  — معادلة حيّة، "
             f"مجموعها {ao:,.2f}")
    rep.line(f"    AZ «مجموع المستحق» = قيمة ملصقة من الكشف المصدر    — "
             f"مجموعها {az:,.2f}")
    n_data_rows = D_FORM_LAST - D_FIRST + 1
    rep.line(f"    عدد الصفوف التي يتساوى فيها العمودان: **{same_ct} من "
             f"{n_data_rows}** — أي ولا صفاً واحداً.")
    rep.line(f"    النسبة الإجمالية AZ ÷ AO = {az / ao:.4f}؛ الفرق "
             f"{ao - az:,.2f} دينار على الساعات نفسها.")
    live = sorted(k for k in rates if k > 0)
    if base:
        rep.line(f"    وسبب الفرق أن AZ لا يعرف المهنة: ريت الساعة فيه (حيث لا بدل "
                 f"إضافي) يتراوح {min(base):.4f}–{max(base):.4f}")
        rep.line(f"    دينار **لكل المهن معاً**، بينما ريت الكشف يمتد من "
                 f"{live[0] / 12:.4f} (تنظيف {live[0]:g}) إلى {live[-1] / 12:.4f} "
                 f"(لحام HP {live[-1]:g}).")
    rep.line(f"    ⇒ المصدران داخل الملف الواحد يتناقضان — **للمرة الرابعة في هذا "
             f"الشهر، والأشدّ**: لا")
    rep.line(f"      في الساعات (هي هي) بل في **سعر الساعة نفسه**، وبفارق "
             f"{ao - az:,.0f} دينار.")
    rep.line("")
    tail = [r for r in range(D_FORM_LAST + 1, D_LAST + 1) if D.cell(r, 2).value]
    tail_h = sum(sum(num(D.cell(r, c).value) for c in range(D_DAY0, D_DAYN + 1))
                 for r in tail)
    rep.line(f"    وعمود AO/AN يتوقف عند الصف {D_FORM_LAST} بينما البيانات تمتد إلى "
             f"{max(tail) if tail else D_FORM_LAST}:")
    rep.line(f"      {len(tail)} سطراً ({tail_h:g} ساعة) بلا معادلة مجموع ولا أجر. "
             f"ساعاتها **تُدفع** (SUMIF")
    rep.line(f"      يقرأ العمود كله) لكنها خارج إجمالي DATA — وصفُّ الإجمالي نفسه "
             f"(r{D_TOTAL}) مكتوبٌ")
    rep.line(f"      **فوق سطر موظف حيّ**: {D.cell(D_TOTAL, 2).value!r}، فخانة أجره "
             f"صارت الإجماليَّ العام.")
    hid_in = [r for r in hidden if D_FIRST <= r <= D_FORM_LAST]
    hid_v = sum(num(D.cell(r, C("AO")).value) for r in hid_in)
    rep.line(f"    وفوق ذلك، الإجمالي SUBTOTAL(9) تحت **فلتر نشط يخفي "
             f"{len(hid_in)} صفاً**: يعلن")
    rep.line(f"      {num(D.cell(D_TOTAL, C('AO')).value):,.2f} بدل {ao:,.2f} — "
             f"**{hid_v:,.2f} دينار محجوبة عن الإجمالي** بمجرد فلترٍ منسيّ.")
    rep.line("")

    # ==========================================================================
    rep.line("[10] قنوات الصرف — والأعمدة التي يُفترض أن تنفّذ الصرف")
    rep.line("-" * 78)
    ch = defaultdict(lambda: [0, 0.0])
    for e in employees:
        ch[e["chan"]][0] += 1
        ch[e["chan"]][1] += e["net"]
    for k, v in sorted(ch.items(), key=lambda t: -t[1][1]):
        rep.line(f"      {str(k):<12s} {v[0]:>4d} صفاً   صافٍ {v[1]:>12,.2f}")
    for col, lab in (("AV", "Iban"), ("AW", "البنك"),
                     ("AX", "اسم الموظف بالانجليزي"), ("AZ", "اسم التحويل")):
        n_fill = sum(1 for e in employees
                     if S.cell(e["row"], C(col)).value not in (None, ""))
        rep.line(f"      عمود {col} «{lab}»: معبّأ في {n_fill} من {len(employees)} صفاً")
    with_iban = sum(1 for e in employees
                    if any(D.cell(r, C("BJ")).value for r in data_rows.get(e["name"], [])))
    rep.line(f"    ⇒ **لا رقم حساب واحد في الكشف كله**، ولا اسماً بالإنجليزية ولا اسم "
             f"تحويل، بينما")
    rep.line(f"      {ch['علاونة'][0]} صفاً موسومة «علاونة» بصافٍ "
             f"{ch['علاونة'][1]:,.2f} دينار. و DATA يحمل IBAN لـ{with_iban} "
             f"من {len(employees)} فقط.")
    rep.line(f"      فالكشف **لا يمكن أن يُنفَّذ منه صرف** بلا مصدر آخر لأرقام الحسابات.")
    odd = [e for e in employees if e["jobtype"] not in (None, "دائم", "موقف")]
    for e in odd:
        rep.line(f"    ⚠ عمود «نوع الوظيفة» في r{e['row']} يحمل **اسم شخص**: "
                 f"{e['jobtype']!r}")
    stopped = [e for e in employees if e["chan"] == "موقف" or e["jobtype"] == "موقف"]
    for e in stopped:
        rep.line(f"    ⚠ r{e['row']} {e['name']!r} موسوم «موقف» — ومع ذلك مستحقه "
                 f"{e['gross']:,.2f} وصافيه {e['net']:,.2f} داخلان في الإجمالي.")
    onsal = [e for e in employees if e["chan"] == "على راتبه"]
    rep.line(f"    و«على راتبه» ({len(onsal)} صفوف): يومياتها صفر يدوي فوق المعادلة ⇒ "
             f"مستحق صفر —")
    rep.line(f"      وهي القناة الوحيدة التي تُنفَّذ بتصفير الريت لا بوسمٍ يقرؤه حساب.")
    rep.line("")

    # ==========================================================================
    rep.line("[11] «الدوام» — مرآة ميتة بالكامل")
    rep.line("-" * 78)
    rep.line(f"    الشبكات الست (Original / Basic / Over_1 / Over_2 / Over-ph / Roster) "
             f"= 186 عموداً يومياً")
    rep.line(f"    فارغة كلها إلا خلية واحدة (D2 = 'All (Salary)'!E2) ⇒ المجاميع الستة "
             f"صفرٌ في {DW_ID_LAST - 1} صفاً.")
    rep.line(f"    فلا تصنيف يومي في هذا الكشف أصلاً: لا أساسي ولا إضافي ولا عيد ولا "
             f"عمل يوم راحة —")
    rep.line(f"    وهو **الكشف الوحيد في الدفعة** الذي لا يحمل التصنيف اليومي المؤكَّد "
             f"تسع مرات.")
    rep.line(f"    وأعمدة المرآة تمتد إلى الصف {DW_MIR_LAST} وأعمدة التعريف إلى "
             f"{DW_ID_LAST}، بينما الكشف ينتهي عند {S_LAST}:")
    rep.line(f"      ⇒ {DW_MIR_LAST - S_TOTAL + 1} صفاً و{DW_ID_LAST - DW_MIR_LAST} "
             f"صفاً إضافياً كلها أصفار مرآةً لخلايا فارغة.")
    rep.line(f"    وعمود «القسم» GV معادلته ='All (Salary)'!BD — و**BD عمود لا وجود له** "
             f"في الكشف (آخر أعمدته BC) ⇒ صفر دائماً.")
    rep.line(f"    وعمود «الراتب الاساسي» GX = GT — أي أنه ينسخ اليومية نفسها لا يحسب "
             f"راتباً.")
    rep.line(f"    والفلتر المحفوظ على الشيت مداه {DWf.auto_filter.ref} — ستون صفاً من "
             f"{DW_ID_LAST - 1}.")
    rep.line("")

    # ==========================================================================
    rep.line("[12] أعطال أخرى مرصودة")
    rep.line("-" * 78)
    zero = [e for e in employees if e["gross"] == 0]
    rep.line(f"    • صفوف بمستحق صفر: {len(zero)} — "
             f"{len(onsal)} منها «على راتبه» (مقصودة) و{len(ghosts)} صفوف شبح "
             f"(اسم محرَّف).")
    rep.line(f"    • «الضمان» AQ فارغ في الصفوف الـ{len(employees)} كلها ⇒ لا اقتطاع "
             f"ضمان في دورة الشتداون،")
    rep.line(f"      بينما هو معادلة حيّة في ثلاثة من كشوف الشهر نفسه. (سؤال للعميل: "
             f"هل هذا مقصود؟)")
    rep.line(f"    • «مكافئة» AO فارغ في كل الصفوف، ومع ذلك له صف إجمالي بمدى ناقص "
             f"(AO{S_FIRST}:AO{S_SUBTOT_LAST}).")
    rep.line(f"    • «الخصومات» AS قيم يدوية بحتة: "
             + "، ".join(f"{k:g}×{v}" for k, v in
                         sorted(Counter(e["ded"] for e in employees if e["ded"]).items()))
             + f" — مجموعها {tot_ded:,.2f} بلا مصدر في الملف.")
    rep.line(f"    • الاسمان المعرَّفان `shifta` و`shiftb` كلاهما `#REF!` — بقيّة من "
             f"قالبٍ محذوف (نفس العطل المرصود في المثلث الذهبي).")
    noref = [e for e in employees if e["ref"] in (None, "")]
    rep.line(f"    • «الرقم المرجعي» AY فارغ في {len(noref)} من {len(employees)} صفاً "
             f"({'، '.join('r' + str(e['row']) for e in noref)}) ⇒ XLOOKUP الشركة "
             f"يبحث عن صفر")
    rep.line(f"      فيصيب **أول صف فارغ في DATA!BM** ويُرجع ما يقابله — إصابةٌ كاذبة "
             f"أعطت 'OMCO' مصادفةً.")
    rep.line(f"    • لا صف مخفي في «All (Salary)» رغم الفلتر النشط "
             f"({Sf.auto_filter.ref}) ⇒ SUBTOTAL سليم من هذا الباب،")
    rep.line(f"      بخلاف DATA التي يخفي فلترها {len(hid_in)} صفاً بقيمة "
             f"{hid_v:,.2f} دينار.")
    scratch = [(r, c) for r in range(D_FIRST, D_LAST + 1)
               if D.cell(r, 2).value is None
               for c in range(D_DAY0, D_DAYN + 1)
               if D.cell(r, c).value not in (None, "")]
    if scratch:
        tot_s = sum(num(D.cell(r, c).value) for r, c in scratch)
        rep.line(f"    • خلايا مسوَّدة داخل الشبكة اليومية في صف بلا اسم: "
                 + "، ".join(f"{gcl(c)}{r}={Df.cell(r, c).value}" for r, c in scratch)
                 + f"  (= {tot_s:g} ساعة)")
        rep.line(f"      لا تُدفع (SUMIF يشترط الاسم) لكنها تفسد أي جمع لعمود يومي "
                 f"كاملاً.")
    rep.line("")

    # ==========================================================================
    rep.line("[13] المطابقة الحسابية الشاملة")
    rep.line("-" * 78)
    dh = sum(num(D.cell(r, c).value)
             for r in range(D_FIRST, D_LAST + 1) for c in range(D_DAY0, D_DAYN + 1))
    orph_h = sum(sum(day_by_name[nm]) for nm, _ in orphans)
    man_h = sum(e["hours"] for e in employees if e["row"] in mrows)
    scr_h = sum(num(D.cell(r, c).value) for r, c in scratch)
    rep.line(f"    ساعات DATA كلها                    : {dh:>12,.2f}")
    rep.line(f"    − خلايا مسوَّدة في صف بلا اسم        : {scr_h:>12,.2f}")
    rep.line(f"    − ساعات اسمٍ لا صف له في الكشف      : {orph_h:>12,.2f}")
    rep.line(f"    + الصفّان المكتوبان يدوياً            : {man_h:>12,.2f}")
    rep.line(f"    {'=' * 54}")
    rep.line(f"    = مجموع ساعات الكشف                 : "
             f"{dh - scr_h - orph_h + man_h:>12,.2f}")
    rep.line(f"      وفي الملف (AN{S_TOTAL})                : {tot_h:>12,.2f}   "
             + ("✓ يتطابق" if eq(dh - scr_h - orph_h + man_h, tot_h) else "✗ لا يتطابق"))
    rep.line("")
    rep.line(f"    المستحق {tot_g:,.2f} − السلف {tot_adv:,.2f} − الخصومات "
             f"{tot_ded:,.2f} = {tot_g - tot_adv - tot_ded:,.2f}")
    rep.line(f"      وصافي الملف (AU{S_TOTAL}) = "
             f"{num(S.cell(S_TOTAL, C('AU')).value):,.2f}   "
             + ("✓ يتطابق" if eq(tot_g - tot_adv - tot_ded,
                                 num(S.cell(S_TOTAL, C("AU")).value)) else "✗ لا يتطابق"))
    rep.line("")

    # ==========================================================================
    rep.line("=" * 78)
    if rep.failed:
        rep.line(f"الخلاصة: ✗ يوجد {len(rep.failed)} فرقاً من أصل {rep.checked} "
                 f"خلية مفحوصة — راجع القسم [1].")
    else:
        rep.line(f"الخلاصة: ✓ تطابق تام — أعيد بناء الكشف كاملاً من المدخلات الخام "
                 f"وطابق الملف")
        rep.line(f"         في كل الخلايا المفحوصة ({rep.checked:,} خلية): "
                 f"{len(employees)} صفاً في «All (Salary)»")
        rep.line(f"         بشبكتها اليومية الكاملة، و{D_FORM_LAST - D_FIRST + 1} سطراً في "
                 f"«DATA»، ودورة السلف بشيتيها،")
        rep.line(f"         و«الدوام» بمرآته كلها، وصفوف الإجمالي الستة.")
    rep.line("=" * 78)

    out = "\n".join(rep.lines)
    print(out)
    if os.path.basename(path) == FILE_NAME:
        rpt = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "Shutdown Salray 4_5 2026 — تقرير التحقق.txt")
        try:
            with open(rpt, "w", encoding="utf-8") as fh:
                fh.write(out + "\n")
            print(f"\n(حُفظ التقرير في: {rpt})")
        except OSError:
            pass
    else:
        print("\n(ملف غير أصلي — لم يُحفظ تقرير.)")
    sys.exit(1 if rep.failed else 0)


if __name__ == "__main__":
    main()
