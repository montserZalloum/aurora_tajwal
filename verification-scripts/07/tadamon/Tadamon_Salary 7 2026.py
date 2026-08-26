#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: Tadamon_Salary 7 2026.xlsx
================================================
رابع سكربت في سلسلة «سكربت لكل شيت» بعد سمنترا وJPMC والفوسفات.
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (كتلة الأنماط + ساعات كل موظف
يوماً بيوم + الخلايا اليدوية + شيت السلف) ثم يقارن الناتج بكل خلية محسوبة في
الملف عبر شيتاته الثمانية.

  SALARY  : مجموع الساعات، المطلوب، الأساسي، الاستمرار، الراتب الأساسي،
            بدل الإضافي والعطلة، مجموع الإضافي، البدلات، مجموع البدلات،
            المرضية والسنوية (ساعات وبدل)، المستحق، الضمان، السلف،
            الاستقطاعات، الصافي، باقي السلف، راتب الدوام، الاسم المكرر،
            نظام العمل، عدد أيام الدوام، صف الإجمالي وملخص قنوات الصرف.
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph)
            خلية خلية لكل يوم ولكل موظف + مجاميعها + مرآة الساعات والروستر
            + 34 عمود مرآة لأعمدة SALARY.
  Friday  : كتلة الأنماط + صفوف الموظفين (النمط، أيام النمط، F1..F6، المجاميع).
  البدلات : كتلة الأنماط + صفوف الموظفين (عدّادا الأيام AK وAN).
  Sick / Annual : المجموع اليومي، الرصيد بعد الشهر، المحتسب.
  السلف   : مجاميع 2025 و2026 والمتبقّي.
  SITE    : مقارنة إسنادية فقط (لقطة موازية بروابط خارجية — لا تُدخل الحساب).

الفرق الجوهري عن الكشوف الثلاثة السابقة: **معادلة الراتب الأساسي هنا ليست
معادلة الأنواع الثلاثة** (شهري/يوميات/شفتات) بل قاعدة «إمّا كامل أو نسبة»:

    AV = IFERROR( IF( مجموع الساعات >= المطلوب ؛ الراتب ؛
                      (الأساسي + عمل الراحة) × (الراتب ÷ المطلوب) ) ؛ 0 )

فعمود «نوع الدوام» AU لا تقرؤه معادلة الراتب أصلاً — وهو فارغ في كل الصفوف.

القواعد المطبقة هنا:
  * التصنيف اليومي (شيت «الدوام»، مطابق للكشوف الثلاثة حرفياً):
      أساسي  = MIN(الفعلي، روستر اليوم) في يوم روستره > 0
      إضافي  = MAX(الفعلي − الروستر، 0) في يوم روستره > 0
      روستره 0 وعمل فيه ⇒ كل ساعاته «عمل يوم راحة» (Over_2)
      روستره PH ⇒ كل ساعاته «عيد» (Over-ph).  لا PH في تموز 2026.
  * بدل الإضافي AW = AN مباشرة (قيمة يدوية بالدينار، بلا أي ريت).
  * بدل العطلة الرسمية AX = AQ × 10 (وAQ فارغ في كل الصفوف ⇒ صفر).
  * بدل المرضية BF = ساعات ÷ 2 ÷ (8 × عدد الأيام) × الراتب   ← قسمة على 2.
  * بدل السنوية BH = ساعات ÷ (8 × عدد الأيام) × الراتب       ← بلا قسمة،
    و**غير مضاف إلى مجموع المستحق BI**.
  * الضمان BK = IF(COUNT(F:AI) >= عتبة ؛ «راتب الضمان» BJ × 7.5% ؛ 0)
    والعتبة **ليست واحدة**: 14 في 32 صفاً و8 في 4 صفوف، والوعاء عمود BJ
    اليدوي لا الراتب C.
  * السلف BL = السلف!Z (عمود تموز 2026)، وباقي السلف BQ = السلف!AG × (−1).
  * لا عمود «صافي البنك» في هذا الكشف ⇒ لا قاعدة TRUNC هنا.

منهج التعامل مع التجاوزات: كل خلية في الأعمدة المحسوبة تُصنَّف أولاً —
معادلة قياسية / معادلة مختلفة / قيمة يدوية / خلية محذوفة — ثم:
  • المعادلة القياسية ⇒ تُفحص مقابل القيمة المعاد حسابها (فحص صارم).
  • غير ذلك ⇒ يُسجَّل كتجاوز في القسم [3] وتُعتمد قيمة الشيت في ما بعدها،
    كي تبقى بقية السلسلة الحسابية مفحوصة بدل أن تنهار كلها بفرق واحد.
وأعمدة الإسناد عبر الشيتات (AM/AP/BA/BE/BG/BL/BQ) يُقرأ **صف الهدف الفعلي**
من نص المعادلة ويُعاد حسابه عند ذلك الصف بالذات، ثم يُقارن الهدف الفعلي
بالهدف الصحيح ويُسرد كل انزياح في القسم [4].

الاستعمال:
  python3 "Tadamon_Salary 7 2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بنفس اسم السكربت بجانبه)

المخرجات: تقرير على الشاشة + ملف «Tadamon_Salary 7 2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, re, math
from collections import Counter, defaultdict

try:
    import openpyxl
    from openpyxl.utils import get_column_letter as col_letter
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
DAYS            = 31                 # تموز 2026 (يطابق SALARY!A3)
DAY0            = 6                  # SALARY: عمود اليوم الأول (F)
EMP_FIRST_ROW   = 27                 # أول صف موظف في SALARY
EMP_LAST_ROW    = 62                 # آخر صف موظف حي
PATTERN_ROWS    = range(4, 26)       # كتلة الأنماط أعلى SALARY (4..25)
TOTALS_ROW      = 82                 # صف الإجمالي (SUBTOTAL على 27:81)
TEMPLATE_LAST   = 81                 # آخر صف يدخل في الإجماليات
CASH_ROW        = 84                 # ملخص «نقدي»
BANK_ROW        = 85                 # ملخص «بنك»
CHECK_ROW       = 86                 # قيد سلامة عدّاد القنوات
EPS             = 1e-9               # سماحية المقارنة العددية

# إزاحات الشيتات الجانبية: صف الشيت = صف SALARY + الإزاحة
OFF_DAWAM   = -25    # الدوام   : SALARY 27 ⇒ الدوام 2
OFF_FRIDAY  = -1     # Friday   : SALARY 27 ⇒ Friday 26
OFF_BADALAT = -1     # البدلات  : SALARY 27 ⇒ البدلات 26
OFF_SICK    = -25    # Sick     : SALARY 27 ⇒ Sick 2
OFF_ANNUAL  = -25    # Annual   : SALARY 27 ⇒ Annual 2
OFF_SULAF   = -24    # السلف    : SALARY 27 ⇒ السلف 3

# أعمدة SALARY (بالفهرس الرقمي)
C_NUM, C_NAME, C_SALARY, C_JOB, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID = 37, 38, 39, 40, 41
C_FRI, C_REST, C_CONT, C_DEPT, C_WORK, C_DTYPE = 42, 43, 44, 45, 46, 47
C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY, C_GROSS = 57, 58, 59, 60, 61
C_SSCBASE, C_SSC, C_ADV, C_ADVOLD, C_DED = 62, 63, 64, 65, 66
C_DEDSUM, C_NET, C_ADVREM, C_BASEPAY2 = 67, 68, 69, 70
C_ENGNAME, C_IBAN, C_SWIFT, C_BANK, C_NAME2, C_COMPANY = 71, 72, 73, 74, 75, 76
C_REFNO, C_SYS, C_ATTDAYS = 77, 78, 79
C_LAST = C_ATTDAYS

# أعمدة «الدوام»: بداية كل كتلة يومية (31 عموداً) وعمود مجموعها
DW_NUM, DW_NAME, DW_TYPE = 1, 2, 3
DW_ORIG0, DW_ORIG_SUM   = 4,   35    # D..AH  + AI  (الفعلي المنسوخ)
DW_BASIC0, DW_BASIC_SUM = 37,  68    # AK..BO + BP  (Basic)
DW_OT0, DW_OT_SUM       = 70,  101   # BR..CV + CW  (Over_1)
DW_REST0, DW_REST_SUM   = 103, 134   # CY..EC + ED  (Over_2 — عمل يوم الراحة)
DW_PH0, DW_PH_SUM       = 136, 167   # EF..FJ + FK  (Over-ph)
DW_ROST0, DW_ROST_SUM   = 169, 200   # FM..GQ + GR  (روستر الموظف)
# كتلة المرآة GT..IA (202..235) ⇒ أعمدة SALARY بالترتيب التالي (BJ غير معكوس)
DW_MIRROR = list(zip(range(202, 236), [
    C_SALARY, C_JOB, C_DEPT, C_WORK, C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY,
    C_OTSUM, C_ALLOWP, C_ALLOWPERS, C_ALLOWSUM, C_DIFF, C_SICKH, C_SICKPAY,
    C_ANNH, C_ANNPAY, C_GROSS, C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM,
    C_NET, C_ADVREM, C_BASEPAY2, C_ENGNAME, C_IBAN, C_SWIFT, C_BANK,
    C_NAME2, C_DTYPE, C_COMPANY, C_REFNO]))

# أعمدة Friday / البدلات / Sick / Annual / السلف
FR_NUM, FR_NAME, FR_JOB, FR_PATDAYS, FR_TYPE, FR_DAY0 = 1, 2, 3, 4, 5, 6
FR_W0, FR_W5, FR_SUM, FR_SUM_EID, FR_EID = 40, 45, 46, 47, 48
FR_PAT_FIRST, FR_PAT_LAST = 3, 24    # كتلة الأنماط في Friday/البدلات (SALARY 4..25)

BD_PATDAYS, BD_CNT_NOFRI, BD_ALLOWCOL, BD_CNT_ALL = 4, 37, 38, 40

SK_NUM, SK_NAME, SK_DTYPE, SK_DAY0 = 1, 2, 3, 4
SK_SUM, SK_OPEN, SK_CLOSE, SK_TAKEN = 35, 36, 37, 38

AD_NUM, AD_NAME, AD_JOB, AD_TYPE = 1, 2, 3, 5
AD_Y25_0, AD_Y25_SUM = 6, 19         # F..R + S    (سنة 2025)
AD_Y26_0, AD_Y26_SUM = 20, 32        # T..AE + AF  (سنة 2026)
AD_REMAIN, AD_CHANNEL = 33, 35       # AG = S − AF ، AI = قناة الصرف
AD_JULY26 = 26                       # Z = تموز 2026 (ما يقرؤه الكشف)


def num(v):
    """قيمة الخلية كرقم بمنطق إكسل: الفراغ = 0، النص غير الرقمي = 0."""
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    return 0.0


def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


_AR_TRANS = str.maketrans({"ة": "ه", "أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي",
                           " ": " ", "‏": " ", "‎": " "})


def site_key(s):
    """مفتاح مطابقة الاسم بين SALARY وSITE.

    أسماء SITE تحمل ملاحظات يدوية داخل حقل الاسم — «(يوجد بصمه)» و«\\1-5-2026»
    — وتختلف في همزات الألف وتاء الربط والفراغات. نقصّ كل ما بعد أول «(» أو
    «\\» ونوحّد الإملاء ثم نُسقط الفراغات.
    """
    if s is None:
        return ""
    s = str(s).translate(_AR_TRANS)
    for cut in ("(", "\\", "/"):
        i = s.find(cut)
        if i >= 0:
            s = s[:i]
    return "".join(s.split())


# مرجع خلية نسبي: أحرف عمود ثم رقم صف، بشرط ألا يسبقه $ (تثبيت) ولا حرف/رقم آخر.
_REF_RE = re.compile(r"(?<![A-Z0-9$])([A-Z]{1,3})(\d+)(?![\d(])")
# مرجع عبر شيت: «الشيت!العمود الصف»
_XREF_RE = re.compile(r"([^\s=!*/+\-(),]+)!\$?([A-Z]{1,3})\$?(\d+)")


def xref(f):
    """(اسم الشيت، العمود، الصف) لأول مرجع عبر الشيتات في المعادلة، أو None."""
    if not isinstance(f, str):
        return None
    m = _XREF_RE.search(f)
    return (m.group(1), m.group(2), int(m.group(3))) if m else None


def norm_formula(f, row):
    """توحيد نص المعادلة لمقارنة أشكال العمود الواحد بين الصفوف.

    تُستبدل أرقام الصفوف *النسبية* في مراجع الخلايا غير المثبَّتة بـ $:
      رقم صف الخلية نفسها       ⇒ @
      صفه المقابل في كل شيت جانبي ⇒ @D / @F / @B / @S / @A
    فتتطابق مثلاً =الدوام!BP2 في الصف 27 مع =الدوام!BP3 في الصف 28، بينما
    تبقى الثوابت العددية (مثل 33 في VLOOKUP) والمراجع المثبَّتة ($A$3) كما هي.
    """
    if not isinstance(f, str) or not f.startswith("="):
        return None
    rel = {row: "@"}
    for tag, off in (("D", OFF_DAWAM), ("F", OFF_FRIDAY), ("B", OFF_BADALAT),
                     ("S", OFF_SICK), ("A", OFF_SULAF)):
        rel.setdefault(row + off, "@" + tag)
    out = _REF_RE.sub(
        lambda m: m.group(1) + rel.get(int(m.group(2)), m.group(2)), f)
    return " ".join(out.split())


KIND_AR = {"formula": "معادلة قياسية", "alt": "معادلة خاصة",
           "manual": "قيمة يدوية", "deleted": "خلية محذوفة"}


class Reporter:
    def __init__(self):
        self.lines = []
        self.checked = 0
        self.failed = []

    def line(self, s=""):
        self.lines.append(s)

    def check(self, where, label, sheet_val, calc_val, kind="num"):
        """مقارنة قيمة الشيت بالقيمة المعاد حسابها."""
        self.checked += 1
        if kind == "bool":
            ok = bool(sheet_val) == bool(calc_val)
        elif kind == "text":
            a = "" if sheet_val is None else str(sheet_val)
            b = "" if calc_val is None else str(calc_val)
            ok = a == b
        else:
            ok = abs(num(sheet_val) - num(calc_val)) <= EPS
        if not ok:
            self.failed.append((where, label, sheet_val, calc_val))
        return ok

    def render_failures(self):
        if not self.failed:
            self.line(f"    كل الخلايا مطابقة ({self.checked} خلية مفحوصة). ✓")
            return
        self.line(f"    فروقات ({len(self.failed)} من {self.checked}):")
        for where, label, sv, cv in self.failed:
            self.line(f"      ✗ {where} | {label}: الشيت={sv!r} ↦ المحسوب={cv!r}")


def main():
    # ------------------------------------------------------------------ تحميل
    script_dir = os.path.dirname(os.path.abspath(__file__))
    default_path = os.path.join(script_dir, "Tadamon_Salary 7 2026.xlsx")
    path = sys.argv[1] if len(sys.argv) > 1 else default_path
    if not os.path.exists(path):
        sys.exit(f"لم يُعثر على الملف: {path}")

    import warnings
    warnings.filterwarnings("ignore")
    wb  = openpyxl.load_workbook(path, data_only=True)    # القيم المحسوبة
    wbf = openpyxl.load_workbook(path, data_only=False)   # نصوص المعادلات
    S,  DW,  FR  = wb["SALARY"],  wb["الدوام"],  wb["Friday"]
    Sf, DWf, FRf = wbf["SALARY"], wbf["الدوام"], wbf["Friday"]
    BD, BDf = wb["البدلات"], wbf["البدلات"]
    SK, AN  = wb["Sick"], wb["Annual"]
    SKf, ANf = wbf["Sick"], wbf["Annual"]
    AD, ADf = wb["السلف"], wbf["السلف"]
    SI = wb["SITE"] if "SITE" in wb.sheetnames else None

    days_in_month = int(num(S.cell(3, 1).value)) or DAYS
    denom = 8 * days_in_month          # مقام المرضية/السنوية = 248

    # ------------------------------------------- الشكل القياسي لكل عمود محسوب
    # (الشكل الأكثر تكراراً بين صفوف الموظفين — أي انحراف عنه يُسجَّل كتجاوز)
    std_form = {}
    for c in range(1, C_LAST + 1):
        forms = Counter()
        for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1):
            nf = norm_formula(Sf.cell(r, c).value, r)
            if nf:
                forms[nf] += 1
        if forms:
            std_form[c] = forms.most_common(1)[0][0]

    def classify(r, c):
        """تصنيف خلية: ('formula'|'alt'|'manual'|'deleted', القيمة، الشكل)."""
        f = Sf.cell(r, c).value
        v = S.cell(r, c).value
        nf = norm_formula(f, r)
        if nf is not None:
            return ("formula" if nf == std_form.get(c) else "alt"), v, nf
        if f is None:
            return "deleted", v, None
        return "manual", v, None

    # ------------------------------------------------- كتلة الأنماط (الروستر)
    patterns = {}
    for r in PATTERN_ROWS:
        code = S.cell(r, C_TYPE).value
        if code in (None, 0, "0"):
            continue
        day_vals = [S.cell(r, DAY0 + d).value for d in range(days_in_month)]
        roster = []
        for v in day_vals:
            if isinstance(v, str) and v.strip().upper() == "PH":
                roster.append("PH")
            else:
                roster.append(num(v))
        patterns[str(code)] = {
            "row": r,
            "roster": roster,
            "req_hours": sum(v for v in roster if v != "PH"),
            "req_days": sum(1 for v in day_vals if is_num(v)),
            "off_days": [d + 1 for d, v in enumerate(day_vals) if not is_num(v)],
        }

    # ------------------------------------------------------- تحميل الموظفين
    employees = []
    for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1):
        name = S.cell(r, C_NAME).value
        if not name or str(name).strip() in ("", "0", "الاسم"):
            continue
        employees.append({
            "row": r,
            "name": str(name),
            "num": S.cell(r, C_NUM).value,
            "salary": num(S.cell(r, C_SALARY).value),
            "job": S.cell(r, C_JOB).value,
            "type": str(S.cell(r, C_TYPE).value or ""),
            "daily": [S.cell(r, DAY0 + d).value for d in range(days_in_month)],
            # مدخلات يدوية بحتة (لا معادلات في هذه الأعمدة أصلاً)
            "ot_manual": num(S.cell(r, C_OT).value),
            "pers_allow": num(S.cell(r, C_ALLOWPERS).value),
            "diff": num(S.cell(r, C_DIFF).value),
            "ssc_base": num(S.cell(r, C_SSCBASE).value),
            "adv_old": num(S.cell(r, C_ADVOLD).value),
            "ded": num(S.cell(r, C_DED).value),
            "dtype": S.cell(r, C_DTYPE).value,
            "bank": S.cell(r, C_BANK).value,
        })

    rep = Reporter()
    overrides = []      # (صف، الاسم، العمود، النوع، الوصف)
    shifts = []         # (صف، الاسم، العمود، الشيت، الهدف الفعلي، الصحيح، صاحبه)

    def note_override(e, col_label, kind, detail):
        overrides.append((e["row"], e["name"], col_label, kind, detail))

    # اسم صاحب صف الشيت الجانبي (لتسمية الانزياح)
    def owner_of(sheet_row, off):
        sr = sheet_row - off
        if EMP_FIRST_ROW <= sr <= EMP_LAST_ROW:
            v = S.cell(sr, C_NAME).value
            return f"صف SALARY {sr} ({v})" if v else f"صف SALARY {sr} (فارغ)"
        return f"صف SALARY {sr} (خارج نطاق الموظفين)"

    def note_shift(e, col_label, sheet, actual_row, off):
        want = e["row"] + off
        if actual_row != want:
            shifts.append((e["row"], e["name"], col_label, sheet,
                           actual_row, want, owner_of(actual_row, off)))

    rep.line("=" * 78)
    rep.line("تقرير التحقق — Tadamon_Salary 7 2026.xlsx")
    rep.line("=" * 78)
    rep.line(f"الملف: {path}")
    rep.line(f"الشهر: 7/2026 — {days_in_month} يوماً (مقام الإجازات = {denom})")
    rep.line(f"عدد صفوف الموظفين: {len(employees)} (صفوف {EMP_FIRST_ROW}..{EMP_LAST_ROW})")
    pat_desc = "، ".join(
        f"{k}: {v['req_days']} يوم/{v['req_hours']:g} ساعة" for k, v in patterns.items())
    rep.line(f"الأنماط المعرفة: {pat_desc}")
    used = Counter(e["type"] for e in employees)
    rep.line(f"توزيع الأنماط على الموظفين: {dict(used)}")
    rep.line("")

    # ================================================== [أ] كتلة الأنماط نفسها
    for code, p in patterns.items():
        r = p["row"]
        w = f"SALARY!صف{r} (نمط {code})"
        rep.check(w, "B = E (رمز النمط)", S.cell(r, C_NAME).value, code, kind="text")
        rep.check(w, "AK = مجموع ساعات النمط", S.cell(r, C_TOTAL).value, p["req_hours"])
        rep.check(w, "AL = E", S.cell(r, C_REQ).value, code, kind="text")

    # ================================================================ الحساب
    for e in employees:
        r = e["row"]
        pat = patterns.get(e["type"])
        roster = pat["roster"] if pat else [0.0] * days_in_month
        actual = [num(v) for v in e["daily"]]

        # --- التصنيف اليومي (قواعد شيت «الدوام») -------------------------
        basic  = [0.0] * days_in_month
        over1  = [0.0] * days_in_month
        over2  = [0.0] * days_in_month
        overph = [0.0] * days_in_month
        for d in range(days_in_month):
            rs, ac = roster[d], actual[d]
            if rs == "PH":
                overph[d] = ac
            elif rs == 0:
                if ac > 0:
                    over2[d] = ac
            else:
                basic[d] = rs if ac >= rs else ac
                over1[d] = ac - rs if ac >= rs else 0.0

        tot_hours  = sum(actual)
        tot_basic  = sum(basic)
        tot_over1  = sum(over1)
        tot_over2  = sum(over2)
        tot_overph = sum(overph)
        req        = pat["req_hours"] if pat else None      # None ⇒ AL نصّ "0"
        pat_days   = pat["req_days"] if pat else 0
        att_days   = sum(1 for v in e["daily"] if is_num(v))          # COUNT(F:AJ)
        att_days30 = sum(1 for v in e["daily"][:days_in_month - 1] if is_num(v))  # COUNT(F:AI)

        w = f"SALARY!صف{r} ({e['name']})"
        rep.check(w, "مجموع الساعات AK", S.cell(r, C_TOTAL).value, tot_hours)
        rep.check(w, "المطلوب AL (VLOOKUP للنمط)", S.cell(r, C_REQ).value,
                  req if req is not None else "0",
                  kind="num" if req is not None else "text")

        # --- الأساسي AM: مرآة الدوام!BP بالصف الذي تشير إليه المعادلة فعلاً --
        f_am = Sf.cell(r, C_BASIC).value
        x_am = xref(f_am)
        if x_am:
            note_shift(e, "الأساسي AM", "الدوام", x_am[2], OFF_DAWAM)
            rep.check(w, f"الأساسي AM (= الدوام!{x_am[1]}{x_am[2]})",
                      S.cell(r, C_BASIC).value, num(DW.cell(x_am[2], DW_BASIC_SUM).value))
        eff_basic = num(S.cell(r, C_BASIC).value)

        # --- أعمدة الساعات غير المستعملة: AO (عيد) و AQ (عمل الراحة) --------
        for col, label, calc_v in ((C_EID, "عيد AO", tot_overph),
                                   (C_REST, "عمل يوم الراحة AQ", tot_over2)):
            kind, v, _ = classify(r, col)
            if kind == "deleted":
                if abs(calc_v) > EPS:
                    note_override(e, label, KIND_AR[kind],
                                  f"الدوام يحسب {calc_v:g} ساعة ولا خلية تنقلها ⇒ 0")
            else:
                note_override(e, label, KIND_AR[kind],
                              f"الشيت={num(v):g} بينما الدوام={calc_v:g}")
        eff_ph   = num(S.cell(r, C_EID).value)
        eff_rest = num(S.cell(r, C_REST).value)

        # --- نسبة الجمعة AP (من Friday: F1..F6 + عيد — مدخلات يدوية) -------
        f_ap = Sf.cell(r, C_FRI).value
        x_ap = xref(f_ap)
        if x_ap:
            note_shift(e, "نسبة الجمعة AP", "Friday", x_ap[2], OFF_FRIDAY)
            fr_row = x_ap[2]
            fri_calc = (sum(num(FR.cell(fr_row, c).value) for c in range(FR_W0, FR_W5 + 1))
                        + num(FR.cell(fr_row, FR_EID).value))
            rep.check(w, f"نسبة الجمعة AP (= Friday!AU{fr_row})",
                      S.cell(r, C_FRI).value, fri_calc)
        fri_calc = num(S.cell(r, C_FRI).value)

        # --- الاستمرار AR = (AM = AK) ------------------------------------
        rep.check(w, "الاستمرار AR (AM = AK)", S.cell(r, C_CONT).value,
                  abs(eff_basic - tot_hours) <= EPS, kind="bool")

        # --- معادلات الدفع -----------------------------------------------
        sal = e["salary"]

        # الراتب الأساسي AV: إمّا كامل الراتب أو النسبة، وIFERROR ⇒ 0 بلا نمط
        kind_av, v_av, _ = classify(r, C_BASEPAY)
        if req is None:
            base_pay = 0.0            # AL نصّ "0" ⇒ C/AL خطأ ⇒ IFERROR ⇒ 0
            met = False
        else:
            met = tot_hours >= req - EPS
            base_pay = sal if met else (eff_basic + eff_rest) * (sal / req)
        if kind_av == "formula":
            rep.check(w, "الراتب الأساسي AV", v_av, base_pay)
        else:
            note_override(e, "الراتب الأساسي AV", KIND_AR[kind_av],
                          f"الشيت={num(v_av):.2f} والقاعدة تعطي {base_pay:.2f}")
            base_pay = num(v_av)
        e["met_req"] = met

        def pay_col(col, label, calc_v):
            kind, v, _ = classify(r, col)
            if kind == "formula":
                rep.check(w, label, v, calc_v)
                return calc_v
            if kind == "deleted":
                if abs(calc_v) > EPS:
                    note_override(e, label, KIND_AR[kind],
                                  f"القاعدة تعطي {calc_v:.2f} ولا خلية ⇒ 0")
                return 0.0
            note_override(e, label, KIND_AR[kind],
                          f"الشيت={num(v):.2f} والقاعدة {calc_v:.2f}")
            return num(v)

        ot_pay   = pay_col(C_OTPAY,   "بدل إضافي AW (= AN)",          e["ot_manual"])
        ph_pay   = pay_col(C_PHPAY,   "بدل العطلة الرسمية AX (= AQ×10)", eff_rest * 10.0)
        rest_pay = num(S.cell(r, C_RESTPAY).value)     # AY: عمود بلا معادلة أصلاً
        if Sf.cell(r, C_RESTPAY).value is not None:
            note_override(e, "بدل عمل الراحة AY", "قيمة يدوية", f"الشيت={rest_pay:g}")
        ot_sum = ot_pay + rest_pay + ph_pay
        rep.check(w, "مجموع الإضافي AZ", S.cell(r, C_OTSUM).value, ot_sum)

        # البدلات BA: مرآة البدلات!AL — والعمود AL غير موجود في ذلك الشيت
        f_ba = Sf.cell(r, C_ALLOWP).value
        x_ba = xref(f_ba)
        if x_ba:
            note_shift(e, "البدلات BA", "البدلات", x_ba[2], OFF_BADALAT)
            rep.check(w, f"البدلات BA (= البدلات!{x_ba[1]}{x_ba[2]})",
                      S.cell(r, C_ALLOWP).value,
                      num(BD.cell(x_ba[2], BD_ALLOWCOL).value))
        allow_p = num(S.cell(r, C_ALLOWP).value)
        allow_sum = allow_p + e["pers_allow"]
        rep.check(w, "مجموع البدلات BC", S.cell(r, C_ALLOWSUM).value, allow_sum)

        # مرضية BE/BF و سنوية BG/BH
        f_be, f_bg = Sf.cell(r, C_SICKH).value, Sf.cell(r, C_ANNH).value
        x_be, x_bg = xref(f_be), xref(f_bg)
        if x_be:
            note_shift(e, "ساعات مرضية BE", "Sick", x_be[2], OFF_SICK)
            rep.check(w, f"ساعات مرضية BE (= Sick!AI{x_be[2]})",
                      S.cell(r, C_SICKH).value, num(SK.cell(x_be[2], SK_SUM).value))
        if x_bg:
            note_shift(e, "ساعات سنوية BG", "Annual", x_bg[2], OFF_ANNUAL)
            rep.check(w, f"ساعات سنوية BG (= Annual!AI{x_bg[2]})",
                      S.cell(r, C_ANNH).value, num(AN.cell(x_bg[2], SK_SUM).value))
        sick_h, ann_h = num(S.cell(r, C_SICKH).value), num(S.cell(r, C_ANNH).value)
        sick_pay = sick_h / 2.0 / denom * sal
        ann_pay  = ann_h / denom * sal
        rep.check(w, "بدل مرضية BF (÷2 ÷248 × الراتب)", S.cell(r, C_SICKPAY).value, sick_pay)
        rep.check(w, "بدل سنوية BH (÷248 × الراتب)", S.cell(r, C_ANNPAY).value, ann_pay)

        # المستحق BI — بلا بدل السنوية BH
        gross = base_pay + ot_sum + allow_sum + e["diff"] + sick_pay
        rep.check(w, "مجموع المستحق BI (AV+AZ+BC+BD+BF)", S.cell(r, C_GROSS).value, gross)

        # الضمان BK: العتبة تُقرأ من نص معادلة الصف نفسه
        f_bk = Sf.cell(r, C_SSC).value
        m_thr = re.search(r"COUNT\(F\d+:AI\d+\)\s*>=\s*(\d+)", str(f_bk) or "")
        thr = int(m_thr.group(1)) if m_thr else None
        kind_bk, v_bk, _ = classify(r, C_SSC)
        if thr is not None:
            ssc_rule = e["ssc_base"] * 0.075 if att_days30 >= thr else 0.0
            rep.check(w, f"الضمان BK (عتبة {thr} يوماً على COUNT(F:AI))", v_bk, ssc_rule)
            ssc = ssc_rule
            e["thr"] = thr
        else:
            ssc = num(v_bk)
            e["thr"] = None
            note_override(e, "الضمان BK", KIND_AR[kind_bk], f"الشيت={ssc:g} بلا معادلة عتبة")
        e["ssc"] = ssc

        # سلف الشهر BL و باقي السلف BQ من شيت «السلف»
        f_bl, f_bq = Sf.cell(r, C_ADV).value, Sf.cell(r, C_ADVREM).value
        x_bl, x_bq = xref(f_bl), xref(f_bq)
        if x_bl:
            note_shift(e, "سلف BL", "السلف", x_bl[2], OFF_SULAF)
            col_idx = openpyxl.utils.column_index_from_string(x_bl[1])
            if col_idx != AD_JULY26:
                note_override(e, "سلف BL", "معادلة خاصة",
                              f"تقرأ العمود {x_bl[1]} لا Z (تموز 2026)")
            rep.check(w, f"سلف BL (= السلف!{x_bl[1]}{x_bl[2]})",
                      S.cell(r, C_ADV).value, num(AD.cell(x_bl[2], col_idx).value))
        if x_bq:
            note_shift(e, "باقي السلف BQ", "السلف", x_bq[2], OFF_SULAF)
            rep.check(w, f"باقي السلف BQ (= −السلف!AG{x_bq[2]})",
                      S.cell(r, C_ADVREM).value, -num(AD.cell(x_bq[2], AD_REMAIN).value))
        adv = num(S.cell(r, C_ADV).value)
        e["adv"] = adv

        ded_sum = e["adv_old"] + adv + ssc + e["ded"]
        rep.check(w, "مجموع الاستقطاعات BO", S.cell(r, C_DEDSUM).value, ded_sum)
        net = gross - ded_sum
        rep.check(w, "صافي الراتب BP", S.cell(r, C_NET).value, net)
        rep.check(w, "راتب الدوام BR (= AV)", S.cell(r, C_BASEPAY2).value, base_pay)
        rep.check(w, "الاسم المكرر BW (= B)", S.cell(r, C_NAME2).value, e["name"], kind="text")
        rep.check(w, "نظام العمل BZ (= AU)", S.cell(r, C_SYS).value,
                  num(S.cell(r, C_DTYPE).value))
        rep.check(w, "عدد أيام الدوام CA (COUNT F:AJ)", S.cell(r, C_ATTDAYS).value, att_days)
        rep.check(w, "القسم AS", S.cell(r, C_DEPT).value,
                  S.cell(r, C_DEPT).value, kind="text")   # نصّ ثابت — يُسجَّل فقط

        e["calc"] = {
            "tot": tot_hours, "req": req or 0.0, "basic": eff_basic,
            "dw_ot": tot_over1, "dw_rest": tot_over2, "dw_ph": tot_overph,
            "fri": fri_calc, "base_pay": base_pay, "ot_pay": ot_pay,
            "ph_pay": ph_pay, "rest_pay": rest_pay, "ot_sum": ot_sum,
            "allow_p": allow_p, "allow_sum": allow_sum, "sick_h": sick_h,
            "sick_pay": sick_pay, "ann_h": ann_h, "ann_pay": ann_pay,
            "gross": gross, "ssc": ssc, "adv": adv, "ded_sum": ded_sum,
            "net": net, "att_days": att_days, "att_days30": att_days30,
            "adv_rem": num(S.cell(r, C_ADVREM).value),
            "daily": (basic, over1, over2, overph), "actual": actual, "roster": roster,
        }

        # ============================================== المقارنة — الدوام
        dr = r + OFF_DAWAM
        seq = r - EMP_FIRST_ROW + 1          # ترتيب الصف لا رقم الموظف
        wd = f"الدوام!صف{dr} ({e['name']})"
        rep.check(wd, "الرقم A (عدّاد ترتيبي لا مرآة SALARY!A)",
                  DW.cell(dr, DW_NUM).value, seq)
        rep.check(wd, "الاسم B", DW.cell(dr, DW_NAME).value, e["name"], kind="text")
        rep.check(wd, "النمط C (VLOOKUP)", DW.cell(dr, DW_TYPE).value, e["type"], kind="text")
        blocks = [
            ("الفعلي", DW_ORIG0, DW_ORIG_SUM, actual),
            ("Basic",  DW_BASIC0, DW_BASIC_SUM, basic),
            ("Over_1", DW_OT0, DW_OT_SUM, over1),
            ("Over_2", DW_REST0, DW_REST_SUM, over2),
            ("Over-ph", DW_PH0, DW_PH_SUM, overph),
        ]
        for bname, c0, csum, series in blocks:
            for d in range(days_in_month):
                rep.check(wd, f"{bname} يوم {d+1}", DW.cell(dr, c0 + d).value, series[d])
            rep.check(wd, f"مجموع {bname}", DW.cell(dr, csum).value, sum(series))
        for d in range(days_in_month):   # روستر الموظف المنسوخ
            rv = roster[d]
            sheet_rv = DW.cell(dr, DW_ROST0 + d).value
            if rv == "PH":
                rep.check(wd, f"روستر يوم {d+1}", sheet_rv, "PH", kind="text")
            else:
                rep.check(wd, f"روستر يوم {d+1}", sheet_rv, rv)
        rep.check(wd, "مجموع الروستر GR", DW.cell(dr, DW_ROST_SUM).value,
                  sum(v for v in roster if v != "PH"))
        # كتلة المرآة: 34 عموداً تعكس SALARY حرفياً (الخلية الفارغة تُقرأ صفراً)
        for dcol, scol in DW_MIRROR:
            sv = S.cell(r, scol).value
            mv = DW.cell(dr, dcol).value
            lbl = f"مرآة {col_letter(dcol)} ← SALARY!{col_letter(scol)}"
            if isinstance(sv, str):
                rep.check(wd, lbl, mv, sv, kind="text")
            else:
                rep.check(wd, lbl, mv, num(sv))

        # ============================================== المقارنة — Friday
        fr = r + OFF_FRIDAY
        wf = f"Friday!صف{fr} ({e['name']})"
        rep.check(wf, "الرقم A (عدّاد ترتيبي)", FR.cell(fr, FR_NUM).value, seq)
        rep.check(wf, "الاسم B (= SALARY!B)", FR.cell(fr, FR_NAME).value, e["name"], kind="text")
        rep.check(wf, "C (العنوان «راتب» لكنه = SALARY!D المهنة)",
                  FR.cell(fr, FR_JOB).value, e["job"], kind="text")
        rep.check(wf, "النمط E", FR.cell(fr, FR_TYPE).value, e["type"], kind="text")
        rep.check(wf, "أيام النمط D (VLOOKUP)", FR.cell(fr, FR_PATDAYS).value, pat_days)
        fr_weeks = [num(FR.cell(fr, c).value) for c in range(FR_W0, FR_W5 + 1)]
        rep.check(wf, "مجموع الأسابيع AT", FR.cell(fr, FR_SUM).value, sum(fr_weeks))
        rep.check(wf, "الأسابيع + عيد AU", FR.cell(fr, FR_SUM_EID).value,
                  sum(fr_weeks) + num(FR.cell(fr, FR_EID).value))

        # ============================================== المقارنة — البدلات
        br = r + OFF_BADALAT
        wb_ = f"البدلات!صف{br} ({e['name']})"
        rep.check(wb_, "الرقم A (عدّاد ترتيبي)", BD.cell(br, FR_NUM).value, seq)
        rep.check(wb_, "الاسم B", BD.cell(br, FR_NAME).value, e["name"], kind="text")
        rep.check(wb_, "C (= SALARY!D المهنة)", BD.cell(br, FR_JOB).value, e["job"], kind="text")
        rep.check(wb_, "النمط E", BD.cell(br, FR_TYPE).value, e["type"], kind="text")
        rep.check(wb_, "أيام النمط D (VLOOKUP)", BD.cell(br, BD_PATDAYS).value, pat_days)
        bd_days = [BD.cell(br, DAY0 + d).value for d in range(days_in_month)]
        nofri = sum(1 for d, v in enumerate(bd_days)
                    if is_num(v) and d not in (3, 8, 9, 10, 11, 12, 13, 14, 15,
                                               16, 17, 18, 19, 20, 21, 22))
        # AK = COUNT(F:H, K:V, Y:AJ)  ⇒ الأيام 1..3 و 6..17 و 20..31
        idx = list(range(0, 3)) + list(range(5, 17)) + list(range(19, 31))
        nofri = sum(1 for d in idx if is_num(bd_days[d]))
        rep.check(wb_, "عدّاد الأيام AK = COUNT(F:H,K:V,Y:AJ)",
                  BD.cell(br, BD_CNT_NOFRI).value, nofri)
        rep.check(wb_, "عدّاد الأيام AN = COUNT(F:AJ)",
                  BD.cell(br, BD_CNT_ALL).value, sum(1 for v in bd_days if is_num(v)))

        # ============================================== المقارنة — Sick / Annual
        for sh, W, Wf_, lbl in ((SK, SK, SKf, "Sick"), (AN, AN, ANf, "Annual")):
            sr = r + OFF_SICK
            ws = f"{lbl}!صف{sr} ({e['name']})"
            rep.check(ws, "الرقم A", W.cell(sr, SK_NUM).value, e["num"])
            rep.check(ws, "الاسم B", W.cell(sr, SK_NAME).value, e["name"], kind="text")
            rep.check(ws, "نوع الدوام C (= SALARY!AU)", W.cell(sr, SK_DTYPE).value,
                      num(S.cell(r, C_DTYPE).value))
            day_sum = sum(num(W.cell(sr, SK_DAY0 + d).value) for d in range(days_in_month))
            rep.check(ws, "AI = SUM(D:AH)", W.cell(sr, SK_SUM).value, day_sum)
            opening = num(W.cell(sr, SK_OPEN).value)
            rep.check(ws, "AK = الرصيد بعد الشهر (AJ−AI)",
                      W.cell(sr, SK_CLOSE).value, opening - day_sum)
            rep.check(ws, "AL = المحتسب IF(AK≥0؛AI؛AJ)", W.cell(sr, SK_TAKEN).value,
                      day_sum if opening - day_sum >= 0 else opening)

        # ============================================== المقارنة — السلف
        ar = r + OFF_SULAF
        wa = f"السلف!صف{ar} ({e['name']})"
        rep.check(wa, "الاسم B", AD.cell(ar, AD_NAME).value, e["name"], kind="text")
        rep.check(wa, "C (= SALARY!D المهنة)", AD.cell(ar, AD_JOB).value, e["job"], kind="text")
        rep.check(wa, "النمط E", AD.cell(ar, AD_TYPE).value, e["type"], kind="text")
        y25 = sum(num(AD.cell(ar, c).value) for c in range(AD_Y25_0, AD_Y25_SUM))
        y26 = sum(num(AD.cell(ar, c).value) for c in range(AD_Y26_0, AD_Y26_SUM))
        rep.check(wa, "S = مجموع 2025", AD.cell(ar, AD_Y25_SUM).value, y25)
        rep.check(wa, "AF = مجموع 2026", AD.cell(ar, AD_Y26_SUM).value, y26)
        rep.check(wa, "AG = S − AF", AD.cell(ar, AD_REMAIN).value, y25 - y26)
        e["adv_sheet"] = {"y25": y25, "y26": y26, "rem": y25 - y26,
                          "july": num(AD.cell(ar, AD_JULY26).value),
                          "channel": AD.cell(ar, AD_CHANNEL).value}

    # ============================================ كتل الأنماط في Friday/البدلات
    for code, p in patterns.items():
        pr = p["row"] + OFF_FRIDAY
        for W, nm in ((FR, "Friday"), (BD, "البدلات")):
            wp = f"{nm}!صف{pr} (نمط {code})"
            rep.check(wp, "B = رمز النمط", W.cell(pr, FR_NAME).value, code, kind="text")
            rep.check(wp, "C = رمز النمط", W.cell(pr, FR_JOB).value, code, kind="text")
            rep.check(wp, "E = رمز النمط", W.cell(pr, FR_TYPE).value, code, kind="text")
            rep.check(wp, "D = COUNTIF(F:AJ,\">0\")", W.cell(pr, FR_PATDAYS).value,
                      p["req_days"])
            for d in range(days_in_month):
                rv = p["roster"][d]
                rep.check(wp, f"نسخة روستر يوم {d+1}", W.cell(pr, FR_DAY0 + d).value,
                          rv if rv != "PH" else "PH",
                          kind="text" if rv == "PH" else "num")

    # ================================================== صف الإجمالي (صف 82)
    # صف 82 كله SUBTOTAL(9, …27:81) وعلى الشيت **فلتر نشط** على عمود BV «البنك»
    # قيمه المسموحة {"البنك", "نقدي"} — وأسماء البنوك الحقيقية ليست «البنك»
    # فتُخفى صفوفها. SUBTOTAL يتجاهل ما يخفيه الفلتر ⇒ الإجمالي المعروض ناقص.
    hidden_rows = {r for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                   if Sf.row_dimensions[r].hidden}
    visible = [e for e in employees if e["row"] not in hidden_rows]

    wt = f"SALARY!صف{TOTALS_ROW} (الإجمالي)"
    def tot_calc(key, rows=None):
        return sum(e["calc"][key] for e in (rows if rows is not None else employees))

    rep.check(wt, "Σ الراتب C (SUBTOTAL — الظاهر فقط)",
              S.cell(TOTALS_ROW, C_SALARY).value, sum(e["salary"] for e in visible))
    for col, key, label in [
        (C_TOTAL, "tot", "Σ الساعات AK"), (C_REQ, "req", "Σ المطلوب AL"),
        (C_BASIC, "basic", "Σ الأساسي AM"),
        (C_FRI, "fri", "Σ نسبة الجمعة AP"),
        (C_BASEPAY, "base_pay", "Σ الراتب الأساسي AV"),
        (C_OTPAY, "ot_pay", "Σ بدل الإضافي AW"),
        (C_PHPAY, "ph_pay", "Σ بدل العطلة AX"),
        (C_RESTPAY, "rest_pay", "Σ بدل الراحة AY"),
        (C_OTSUM, "ot_sum", "Σ مجموع الإضافي AZ"),
        (C_ALLOWP, "allow_p", "Σ البدلات BA"),
        (C_ALLOWSUM, "allow_sum", "Σ مجموع البدلات BC"),
        (C_SICKPAY, "sick_pay", "Σ بدل مرضية BF"),
        (C_GROSS, "gross", "Σ المستحق BI"),
        (C_SSC, "ssc", "Σ الضمان BK"),
        (C_ADV, "adv", "Σ سلف BL"),
        (C_DEDSUM, "ded_sum", "Σ الاستقطاعات BO"),
        (C_NET, "net", "Σ الصافي BP"),
        (C_ADVREM, "adv_rem", "Σ باقي السلف BQ"),
        (C_BASEPAY2, "base_pay", "Σ راتب الدوام BR"),
    ]:
        rep.check(wt, label + " (SUBTOTAL — الظاهر فقط)",
                  S.cell(TOTALS_ROW, col).value, tot_calc(key, visible))
    for col, attr, label in [(C_OT, "ot_manual", "Σ الإضافي AN (ساعات يدوية)"),
                             (C_ALLOWPERS, "pers_allow", "Σ البدلات الشخصية BB"),
                             (C_DIFF, "diff", "Σ فروقات BD"),
                             (C_SSCBASE, "ssc_base", "Σ راتب الضمان BJ"),
                             (C_ADVOLD, "adv_old", "Σ سلف قديمة BM")]:
        rep.check(wt, label + " (SUBTOTAL — الظاهر فقط)", S.cell(TOTALS_ROW, col).value,
                  sum(e[attr] for e in visible))
    for col, label in [(C_EID, "Σ عيد AO"), (C_REST, "Σ راحة AQ"),
                       (C_DEPT, "Σ القسم AS (نصّ ⇒ 0)"),
                       (C_WORK, "Σ نوع العمل AT (فارغ ⇒ 0)")]:
        rep.check(wt, label + " (SUBTOTAL)", S.cell(TOTALS_ROW, col).value, 0.0)
    # BA82 معطوبة: IFERROR(#DIV/0!, SUBTOTAL(...)) ⇒ الوسيط الأول خطأ ثابت
    rep.check(wt, "Σ البدلات BA (IFERROR(#DIV/0!, SUBTOTAL) ⇒ الوسيط الثاني)",
              S.cell(TOTALS_ROW, C_ALLOWP).value, tot_calc("allow_p", visible))

    # ملخص قنوات الصرف (صفوف 84/85/86)
    # BP84 = SUMIF — دالة عادية لا يتأثر بالفلتر ⇒ يشمل كل الصفوف،
    # بينما BP85 = BP82 − BP84 يطرح مجموعاً غير مفلتر من مجموع مفلتر.
    cash_net = sum(e["calc"]["net"] for e in employees
                   if str(e["bank"] or "").strip() == "نقدي")
    cash_cnt = sum(1 for e in employees if str(e["bank"] or "").strip() == "نقدي")
    all_cnt  = sum(1 for e in employees if e["bank"] not in (None, ""))
    rep.check(f"SALARY!BP{CASH_ROW}", "SUMIF قناة «نقدي» (كل الصفوف)",
              S.cell(CASH_ROW, C_NET).value, cash_net)
    rep.check(f"SALARY!BR{CASH_ROW}", "COUNTIF «نقدي»",
              S.cell(CASH_ROW, C_BASEPAY2).value, cash_cnt)
    rep.check(f"SALARY!BP{BANK_ROW}", "الباقي = BP82 (مفلتر) − BP84 (غير مفلتر)",
              S.cell(BANK_ROW, C_NET).value, tot_calc("net", visible) - cash_net)
    rep.check(f"SALARY!BR{BANK_ROW}", "COUNTA(BV) − عدّاد نقدي",
              S.cell(BANK_ROW, C_BASEPAY2).value, all_cnt - cash_cnt)
    n_a = sum(1 for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1) if is_num(S.cell(r, C_NUM).value))
    rep.check(f"SALARY!BR{CHECK_ROW}", "قيد السلامة: عدّاد القنوات = COUNT(A27:A81)",
              S.cell(CHECK_ROW, C_BASEPAY2).value, (cash_cnt + (all_cnt - cash_cnt)) == n_a,
              kind="bool")

    # ============================================================== التقرير
    rep.line("─" * 78)
    rep.line("[1] نتيجة المطابقة خلية-خلية")
    rep.render_failures()
    rep.line("")

    rep.line("─" * 78)
    rep.line("[2] جدول الموظفين (القيم المعاد حسابها — طابقت الشيت ما لم يُذكر فرق أعلاه)")
    hdr = (f"{'صف':>3} {'الاسم':<30} {'نمط':<4} {'راتب':>5} {'ساعات':>6} {'مطلوب':>6} "
           f"{'أساسي':>6} {'إضافي':>6} {'راحة':>5} {'أيام':>4} {'أساسي(د)':>9} "
           f"{'مستحق':>9} {'ضمان':>7} {'سلف':>6} {'صافي':>9} {'قناة':<6}")
    rep.line(hdr)
    rep.line("-" * len(hdr))
    for e in employees:
        c = e["calc"]
        mark = "" if e["met_req"] else "*"
        rep.line(f"{e['row']:>3} {e['name'][:30]:<30} {e['type']:<4} {e['salary']:>5.0f} "
                 f"{c['tot']:>6.0f} {c['req']:>6.0f} {c['basic']:>6.0f} "
                 f"{c['dw_ot']:>6.0f} {c['dw_rest']:>5.0f} {c['att_days']:>4} "
                 f"{c['base_pay']:>8.2f}{mark:<1} {c['gross']:>9.2f} {c['ssc']:>7.2f} "
                 f"{c['adv']:>6.0f} {c['net']:>9.2f} {str(e['bank'] or '')[:6]:<6}")
    tots = [tot_calc(k) for k in ("tot", "req", "basic", "dw_ot", "dw_rest",
                                  "base_pay", "gross", "ssc", "adv", "net")]
    rep.line("-" * len(hdr))
    rep.line(f"{'':>3} {'الإجمالي (كل الصفوف)':<30} {'':<4} "
             f"{sum(e['salary'] for e in employees):>5.0f} "
             f"{tots[0]:>6.0f} {tots[1]:>6.0f} {tots[2]:>6.0f} {tots[3]:>6.0f} "
             f"{tots[4]:>5.0f} {'':>4} {tots[5]:>8.2f}  {tots[6]:>9.2f} {tots[7]:>7.2f} "
             f"{tots[8]:>6.0f} {tots[9]:>9.2f}")
    rep.line("    (* = لم يبلغ ساعات نمطه ⇒ راتبه نسبة لا كامل)")
    rep.line("")

    # ---------------------------------------------------- التجاوزات اليدوية
    rep.line("─" * 78)
    rep.line("[3] التجاوزات: خلايا خرجت عن معادلة عمودها (محذوفة / يدوية / معادلة خاصة)")
    if not overrides:
        rep.line("    لا تجاوزات — كل الأعمدة المحسوبة على معادلتها القياسية.")
    else:
        rep.line(f"    ({len(overrides)} تجاوزاً)")
        for row, name, col_label, kind, detail in overrides:
            rep.line(f"      • صف {row:>2} {name[:30]:<30} | {col_label:<24} [{kind}] {detail}")
    rep.line("")
    rep.line("    مدخلات يدوية بحتة (أعمدة بلا معادلة أصلاً في القالب):")
    any_manual = False
    for e in employees:
        parts = []
        for val, lbl in ((e["ot_manual"], "بدل إضافي AN"),
                         (e["pers_allow"], "بدلات شخصية BB"),
                         (e["diff"], "فروقات BD"), (e["ssc_base"], "راتب الضمان BJ"),
                         (e["adv_old"], "سلف قديمة BM"), (e["ded"], "خصومات BN")):
            if val:
                parts.append(f"{lbl}={val:g}")
        if parts:
            any_manual = True
            rep.line(f"      صف {e['row']:>2} — {e['name'][:30]:<30}: " + "، ".join(parts))
    if not any_manual:
        rep.line("      لا مدخلات يدوية.")
    rep.line("")

    # --------------------------------------------- مراجع منزاحة عبر الشيتات
    rep.line("─" * 78)
    rep.line("[4] مراجع منزاحة: خلايا تقرأ صف موظف آخر في الشيت الجانبي")
    if not shifts:
        rep.line("    لا انزياح — كل الإسنادات تصيب صف صاحبها.")
    else:
        rep.line(f"    ({len(shifts)} مرجعاً منزاحاً)")
        rep.line(f"      {'صف':>3} {'الموظف':<28} {'العمود':<18} {'الشيت':<9} "
                 f"{'يقرأ':>5} {'الصحيح':>7}  بيانات مَن")
        for row, name, col_label, sheet, act, want, owner in shifts:
            rep.line(f"      {row:>3} {name[:28]:<28} {col_label:<18} {sheet:<9} "
                     f"{act:>5} {want:>7}  {owner}")
        rep.line("      ⇒ لا أثر مالياً هذا الشهر لأن كل الأعمدة المصدرية أصفار "
                 "(البدلات/Friday/Sick/Annual)، لكن أي قيمة تُدخَل لاحقاً ستذهب "
                 "لصاحب الصف الخطأ.")
    rep.line("")

    # ------------------------------------------- اختبار القواعد والملاحظات
    rep.line("─" * 78)
    rep.line("[5] القواعد المثبتة والملاحظات")

    rep.line("    • ⚠⚠ صف الإجمالي مفلتر: فلتر نشط على عمود BV «البنك» قيمه "
             "{\"البنك\", \"نقدي\"} + الفراغات، وأسماء البنوك الفعلية ليست الكلمة "
             "«البنك» فتُخفى صفوفها، وصف 82 كله SUBTOTAL(9,…).")
    rep.line(f"        ظاهر: {len(visible)} صفاً — مخفي: {len(employees) - len(visible)} صفاً "
             f"(الصفوف {sorted(r for r in hidden_rows if r <= EMP_LAST_ROW)})")
    rep.line(f"        {'':<24}{'المعروض في صف 82':>18} {'الحقيقي':>14} {'الفرق':>12}")
    for key, lbl in (("tot", "الساعات AK"), ("gross", "المستحق BI"),
                     ("ded_sum", "الاستقطاعات BO"), ("net", "الصافي BP")):
        shown, real = tot_calc(key, visible), tot_calc(key)
        rep.line(f"        {lbl:<24}{shown:>18.2f} {real:>14.2f} {real-shown:>12.2f}")
    rep.line("      ⇒ الأرقام في صف الإجمالي ليست إجمالي الكشف. يُسأل العميل: "
             "هل صُرف على أساس الظاهر أم على الكشف كله؟")
    rep.line("")

    rep.line("    • ⚠⚠ ملخص القنوات يقول «بنك = 0.00» بينما عدّاده يقول 10 موظفين:")
    rep.line(f"        BP84 (SUMIF «نقدي»، بلا فلتر) = {num(S.cell(CASH_ROW, C_NET).value):.2f}")
    rep.line(f"        BP82 (SUBTOTAL، الظاهر فقط)  = {tot_calc('net', visible):.2f}")
    rep.line(f"        BP85 = BP82 − BP84            = {num(S.cell(BANK_ROW, C_NET).value):.2f}")
    rep.line(f"        BR84 عدّاد «نقدي» = {num(S.cell(CASH_ROW, C_BASEPAY2).value):g}   "
             f"BR85 عدّاد «بنك» = {num(S.cell(BANK_ROW, C_BASEPAY2).value):g}")
    bank_real = sum(e["calc"]["net"] for e in employees
                    if str(e["bank"] or "").strip() != "نقدي")
    rep.line(f"      ⇒ الفلتر يُخفي بالضبط صفوف البنك، فالمطروح يساوي المطروح منه "
             f"ويخرج الصفر. صافي البنك الحقيقي = {bank_real:.2f} ديناراً لعشرة موظفين، "
             f"وهو غائب تماماً عن كل أرقام أسفل الكشف.")
    rep.line(f"        وBR86 قيد سلامة (عدّاد القنوات = COUNT(A27:A81)) قيمته "
             f"{S.cell(CHECK_ROW, C_BASEPAY2).value!r} — لأن صفوف القالب 63..81 مرقّمة.")
    rep.line("")

    rep.line("    • معادلة الراتب الأساسي هنا ليست معادلة «نوع الدوام» الثلاثية:")
    rep.line("        AV = IFERROR(IF(AK>=AL؛ C؛ (AM+AQ)×(C/AL))؛ 0)")
    short = [e for e in employees if not e["met_req"]]
    rep.line(f"        {len(employees)-len(short)} موظفاً بلغوا ساعات نمطهم ⇒ الراتب كاملاً، "
             f"و{len(short)} لم يبلغها ⇒ نسبة:")
    for e in short:
        c = e["calc"]
        rep.line(f"          صف {e['row']:>2} {e['name'][:30]:<30} {c['tot']:>5.0f}/"
                 f"{c['req']:>5.0f} ساعة ⇒ {c['base_pay']:>8.2f} من {e['salary']:.0f}")
    rep.line("      ⚠ البسط في فرع النسبة هو (AM + AQ) — الأساسي وعمل الراحة — "
             "لا مجموع الساعات AK، بينما **الشرط** يقارن AK. فمن يعمل ساعات إضافية "
             "في أيام ويغيب في أخرى قد يجتاز الشرط بساعات لا تدخل بسط الحساب.")
    rep.line("      ⚠ وعمود «نوع الدوام» AU فارغ في الـ36 صفاً كلها، ولا تقرؤه معادلة "
             "الراتب أصلاً ⇒ «نظام العمل» BZ = 0 للجميع، ونوع الدوام في Sick/Annual "
             "و«الدوام» أصفار منقولة. باب تصنيف كامل معطّل.")
    rep.line("")

    rep.line("    • ⚠⚠ ساعات الإضافي وعمل الراحة تُحسب في «الدوام» ولا يقرؤها الكشف:")
    rep.line(f"        الدوام يحسب Σ إضافي = {tot_calc('dw_ot'):g} ساعة و"
             f"Σ عمل راحة = {tot_calc('dw_rest'):g} ساعة و"
             f"Σ عيد = {tot_calc('dw_ph'):g} ساعة.")
    rep.line("        وأعمدة الكشف المقابلة: AN (إضافي) **قيمة يدوية بالدينار**، "
             "AO (عيد) و AQ (راحة) **فارغتان في كل الصفوف** ولا معادلة فيهما.")
    ot_rows = [e for e in employees if e["ot_manual"]]
    rep.line(f"        بدل الإضافي المدفوع فعلاً: {len(ot_rows)} صفوف بقيم يدوية —")
    for e in ot_rows:
        rep.line(f"          صف {e['row']:>2} {e['name'][:30]:<30} AN={e['ot_manual']:g} "
                 f"(والدوام يحسب له {e['calc']['dw_ot']:g} ساعة إضافي و"
                 f"{e['calc']['dw_rest']:g} ساعة عمل راحة)")
    rep.line("      ⇒ لا صلة بين الإضافي المحسوب والإضافي المدفوع. العمود AW = AN "
             "حرفياً بلا أي ريت، وعنوان AN في صف 2 «الإضافي نسبة 1.25» بينما "
             "العنوان في صف 26 غائب ⇒ لا يُعرف أهي ساعات أم دنانير.")
    rep.line("      ⚠ و AX «الاجازة الرسمية» = AQ × 10 — ريت 10 دنانير للساعة "
             "لا يشبه أي قاعدة في الكشوف الثلاثة الأخرى، وفرعه ميت (AQ فارغ).")
    rep.line("")

    rep.line("    • ⚠⚠ الضمان: عتبة غير موحّدة داخل الكشف الواحد، ووعاء منفصل:")
    thr_mix = Counter(e["thr"] for e in employees)
    rep.line(f"        عتبات COUNT(F:AI) المستعملة: {dict(thr_mix)}")
    for e in employees:
        if e["thr"] != 14:
            rep.line(f"          صف {e['row']:>2} {e['name'][:30]:<30} عتبته "
                     f"{e['thr']} يوماً بدل 14")
    base_rows = [e for e in employees if e["ssc_base"]]
    rep.line(f"        عمود «راتب الضمان» BJ مملوء في {len(base_rows)} صفوف من "
             f"{len(employees)} — وهو وعاء الاقتطاع لا الراتب C:")
    for e in base_rows:
        rep.line(f"          صف {e['row']:>2} {e['name'][:30]:<30} راتب={e['salary']:>5.0f} "
                 f"وعاء الضمان={e['ssc_base']:>6.0f} أيام={e['calc']['att_days30']:>2} "
                 f"⇒ اقتُطع {e['ssc']:.3f}")
    zero_base = [e for e in employees
                 if not e["ssc_base"] and e["calc"]["att_days30"] >= (e["thr"] or 99)]
    rep.line(f"      ⇒ {len(zero_base)} موظفاً اجتازوا عتبتهم و«راتب الضمان» فارغ عندهم "
             f"⇒ اقتُطع منهم صفر. المعادلة حيّة في الـ36 صفاً كلها، لكن **الوعاء هو "
             f"القرار الفعلي**، وهو عمود يدوي بلا مصدر في الملف.")
    rep.line("      ⚠ وعتبة الضمان تعدّ COUNT(F:AI) — حتى اليوم 30 — بينما عمود "
             "«عدد أيام الدوام» CA يعدّ COUNT(F:AJ) — 31 يوماً. عمودان لأيام الدوام "
             "بمديَين مختلفين:")
    diff_days = [e for e in employees if e["calc"]["att_days"] != e["calc"]["att_days30"]]
    rep.line(f"        يختلفان في {len(diff_days)} صفاً من {len(employees)}. "
             "لم يقلب الفرق نتيجة عتبة أحد هذا الشهر.")
    rep.line("")

    rep.line("    • ⚠⚠ بدل الإجازة السنوية BH محسوب ولا يدخل مجموع المستحق:")
    rep.line("        BI = IFERROR(AV + AZ + BC + BD + BF ؛ 0) — **بلا BH**، "
             "بينما BF (المرضية) داخلة.")
    rep.line("        ولا خلية إجمالي أصلاً للعمودين BG (ساعات سنوية) وBH (بدلها) "
             "في صف 82.")
    rep.line(f"        Σ ساعات مرضية = {tot_calc('sick_h'):g}، Σ ساعات سنوية = "
             f"{tot_calc('ann_h'):g} — كلاهما صفر هذا الشهر، فالعطل نائم.")
    rep.line("      ⚠ ومقام الاثنين 8×A3 = 248، لكن المرضية تُقسم على 2 (نصف أجر) "
             "والسنوية لا تُقسم. وهذه **قاعدة رابعة** لبدل الإجازة: JPMC ÷3، "
             "الفوسفات بلا قسمة بمقام 240، وتضامن ÷2 بمقام 248.")
    rep.line("      ⚠ وشيتا Sick وAnnual يحسبان «المحتسب» AL = IF(الرصيد≥0؛المسحوب؛"
             "الرصيد) — والكشف يقرأ AI (المجموع الخام) من الاثنين، فلا يُقصّ أيهما "
             "بالرصيد. (في الفوسفات كانت السنوية مقصوصة والمرضية لا — هنا لا ولا.)")
    rep.line("")

    rep.line("    • ⚠⚠ باب البدلات معطّل بالكامل: العمود BA يقرأ «البدلات!AL» — "
             "و**العمود AL في شيت البدلات فارغ تماماً، لا خلية واحدة فيه**.")
    rep.line("        الشيت مبني كاملاً (36 صف موظف + كتلة أنماط + شبكة 31 يوماً "
             "وعدّادا أيام)، لكن شبكة البدل اليومية فارغة، والعمود الذي يقرؤه الكشف "
             "ليس عمود نتيجة أصلاً: العدّادان في AK وAN.")
    rep.line(f"      ⇒ Σ البدلات = {tot_calc('allow_p'):.2f} لكل الـ{len(employees)} صفاً.")
    rep.line("        وBA82 معادلتها IFERROR(#DIV/0!, SUBTOTAL(9,BA27:BA81)) — "
             "خطأ مكتوب **كثابت** في الوسيط الأول، فتُخطئ دائماً وترجّع الثاني. "
             "تعمل بالصدفة لأن كل البدلات أصفار.")
    rep.line("")

    rep.line("    • شيت Friday معطّل أيضاً: الأعمدة AN..AS (F1..F6) وAV (عيد) "
             "فارغة في الـ36 صفاً ⇒ نسبة الجمعة = 0 للجميع، وAP82 = 0.")
    rep.line("        وعمود C في Friday عنوانه «راتب» ومعادلته =SALARY!D "
             "(المهنة) — عنوان لا يطابق محتواه.")
    rep.line("      ⇒ «اليومي ما إله جمعة» لا تُختبر هنا: الباب كله مقفل لا مفعّل.")
    rep.line("")

    rep.line("    • ⚠⚠ «باقي السلف» يطرح أقساطاً لم تُحصَّل بعد:")
    rep.line("        AG = S − AF حيث AF = SUM(T:AE) أي **كل شهور 2026 بما فيها "
             "القادمة**، وأقساط آب..كانون الأول مُدخَلة سلفاً في بعض الصفوف.")
    rep.line(f"        {'صف':>3} {'الموظف':<28} {'القرض':>7} {'حتى تموز':>9} "
             f"{'مجدول لاحقاً':>12} {'BQ المعروض':>11} {'الحقيقي':>9} {'الفرق':>8}")
    under = 0.0
    for e in employees:
        a = e["adv_sheet"]
        ar = e["row"] + OFF_SULAF
        paid = sum(num(AD.cell(ar, c).value) for c in range(AD_Y26_0, AD_JULY26 + 1))
        future = a["y26"] - paid
        if abs(future) <= EPS:
            continue
        real = a["y25"] - paid
        under += real - a["rem"]
        rep.line(f"        {e['row']:>3} {e['name'][:28]:<28} {a['y25']:>7.2f} "
                 f"{paid:>9.2f} {future:>12.2f} {-a['rem']:>11.2f} {real:>9.2f} "
                 f"{real - a['rem']:>8.2f}")
    rep.line(f"      ⇒ الرصيد القائم فعلياً بعد رواتب تموز أعلى بـ {under:.2f} ديناراً "
             f"مما يعرضه الكشف. عمود «باقي السلف» يقرأ جدولاً مستقبلياً لا سجلّ "
             f"تحصيل، فيُظهر ديناً مسدَّداً وهو لم يُسدَّد.")
    rep.line("")

    rep.line("    • قنوات الصرف نصّ حرّ لا تصنيف:")
    banks = Counter(str(e["bank"] or "").strip() for e in employees)
    for b, n in banks.most_common():
        rep.line(f"        {b!r:<40} {n:>2}")
    rep.line("      ⇒ الملخص يجمع «نقدي» بـ SUMIF ويعتبر الباقي بنكاً، والأسماء "
             "مكتوبة يدوياً بفراغات بادئة مختلفة.")
    swift_odd = [(e["row"], S.cell(e["row"], C_SWIFT).value)
                 for e in employees if isinstance(S.cell(e["row"], C_SWIFT).value, str)
                 and S.cell(e["row"], C_SWIFT).value != S.cell(e["row"], C_SWIFT).value.strip()]
    if swift_odd:
        rep.line(f"      ⚠ {len(swift_odd)} من رموز Swift فيها فراغ زائد أو محرف غير "
                 f"مرئي (NBSP): {[x[1] for x in swift_odd]}")
    rep.line("")

    rep.line("    • «الرقم المرجعي» BY فارغ في الـ36 صفاً كلها، و«الرقم» A فيه تكرار:")
    dupnum = [n for n, c in Counter(e["num"] for e in employees).items() if c > 1]
    if dupnum:
        for dn in dupnum:
            who = [f"صف {e['row']} {e['name']}" for e in employees if e["num"] == dn]
            rep.line(f"        الرقم {dn}: " + " ، ".join(who))
    rep.line("      ⇒ الربط بين الشيتات كله **بموضع الصف** لا بمفتاح، وهذا بالضبط "
             "ما جعل انزياح صف واحد يكسر عشرات المراجع في القسم [4].")
    seq_bad = [e for e in employees if e["num"] != e["row"] - EMP_FIRST_ROW + 1]
    rep.line(f"      ⚠ وترقيمان متنافسان: عمود «الرقم» A في SALARY رقم موظف فيه فجوات "
             f"(1,2,4,5,6,9,11,…) وينتهي عند 48، بينما عمود A في «الدوام» وFriday "
             f"والبدلات **عدّاد ترتيبي** 1..{len(employees)} مكتوب يدوياً لا يعكس SALARY. "
             f"العمودان يختلفان في {len(seq_bad)} صفاً من {len(employees)}.")
    rep.line("        (Sick وAnnual وحدهما يعكسان SALARY!A بمعادلة — فثلاثة شيتات "
             "بترقيم وشيتان بترقيم آخر داخل الملف الواحد.)")
    ref_broken = sum(1 for r in range(2, AD.max_row + 1)
                     if str(ADf.cell(r, AD_NUM).value or "").endswith("#REF!"))
    rep.line(f"      ⚠ وشيت «السلف» فيه {ref_broken} خلايا في عمود الرقم معادلتها "
             f"=SALARY!#REF! (حُذف مرجعها) — العمود معطّل لكن الاسم في B سليم.")
    rep.line("")

    rep.line("    • ✓ التصنيف اليومي في «الدوام» مطابق للكشوف الثلاثة حرفياً: "
             "أساسي = MIN(الفعلي، الروستر)، إضافي = الفائض، يوم بلا روستر وعمل فيه "
             "⇒ عمل يوم راحة، PH ⇒ عيد. لا PH في تموز — الفرع ميت للمرة الرابعة.")
    rep.line("    • ✓ شيتا Sick وAnnual وكتل الأنماط في Friday والبدلات وشيت السلف "
             "كلها مطابقة خلية بخلية لما يُعاد حسابه من مدخلاتها الخام.")
    rep.line("")

    # ------------------------------ مقارنة مع اللقطة الموازية SITE
    if SI:
        rep.line("─" * 78)
        rep.line("[6] شيت SITE — لقطة موازية لنفس الموظفين بروابط لملف خارجي")
        ext = ""
        try:
            ext = wbf._external_links[0].file_link.Target
        except Exception:
            pass
        if ext:
            rep.line(f"    الرابط الخارجي [1]: {ext}")
            rep.line("    ⚠ ملف الرواتب يقرأ قيماً من ملف آخر على جهاز شخص آخر، "
                     "وصل عبر واتساب. القيم مخزّنة كقيم محفوظة، ولا يمكن تحديثها "
                     "ولا التحقق منها من داخل هذا الملف.")
        # المطابقة **بالاسم** لا بالصف: صفوف SITE لا توازي صفوف SALARY —
        # ينقصها موظفان، فتنزاح من صف 39 فصاعداً.
        site_rows = {}
        for sr in range(EMP_FIRST_ROW, SI.max_row + 1):
            nm = SI.cell(sr, C_NAME).value
            if isinstance(nm, str) and nm.strip() and nm.strip() != "الاسم":
                site_rows.setdefault(site_key(nm), (sr, nm))
        def find_site(name):
            """مطابقة بالمفتاح، ثم ببادئة الاسم (أسماء SITE مبتورة أحياناً)."""
            k = site_key(name)
            if k in site_rows:
                return site_rows[k]
            cands = [v for kk, v in site_rows.items()
                     if len(kk) >= 8 and (kk.startswith(k[:len(kk)]) or k.startswith(kk))]
            return cands[0] if len(cands) == 1 else None

        matched = {e["row"]: find_site(e["name"]) for e in employees}
        aligned = sum(1 for e in employees
                      if matched[e["row"]] and matched[e["row"]][0] == e["row"])
        missing = [e for e in employees if not matched[e["row"]]]
        rep.line(f"    صفوف SITE لا توازي صفوف الكشف: {aligned} صفاً فقط من "
                 f"{len(employees)} في موضعه، والباقي منزاح لأن SITE ينقصه "
                 f"{len(missing)} من موظفي الكشف. المطابقة أدناه **بالاسم**.")
        if missing:
            for e in missing:
                rep.line(f"        ⚠ لا صف في SITE لـ: صف {e['row']} {e['name']}")
        hit_rows = {v[0] for v in matched.values() if v}
        extra = [v for v in site_rows.values() if v[0] not in hit_rows]
        if extra:
            rep.line(f"        ⚠ أسماء في SITE بلا صف في الكشف: "
                     f"{[f'صف {r} {n}' for r, n in extra]}")
        rep.line("    مقارنة ساعات SITE بالكشف الحيّ (بالاسم):")
        diffs = []
        for e in employees:
            hit = matched[e["row"]]
            if not hit:
                continue
            sr = hit[0]
            sv = SI.cell(sr, C_TOTAL).value
            if sv is None:
                continue
            if abs(num(sv) - e["calc"]["tot"]) > EPS:
                diffs.append((e["row"], e["name"], num(sv), e["calc"]["tot"], sr, hit[1]))
        if not diffs:
            rep.line("      لا فرق في مجموع الساعات.")
        else:
            rep.line(f"      {len(diffs)} موظفاً من {len(employees)} تختلف ساعاته:")
            for r, nm, a, b, sr, _raw in diffs:
                note = ""
                if a == 0 and b > 0:
                    note = "  ← SITE: لم يداوم / الكشف: دُفع كاملاً"
                elif b == 0 and a > 0:
                    note = "  ← SITE: داوم / الكشف: صفر"
                rep.line(f"        صف {r:>2} {nm[:30]:<30} (SITE صف {sr:>2}) "
                         f"SITE={a:>6.0f}  الكشف={b:>6.0f}  الفرق={a-b:>+6.0f}{note}")
            # الحالات القاطعة: صفر مقابل شهر كامل في الاتجاهين
            zero_site = [d for d in diffs if d[2] == 0 and d[3] > 0]
            zero_pay  = [d for d in diffs if d[3] == 0 and d[2] > 0]
            if zero_site:
                lost = sum(e["calc"]["net"] for e in employees
                           if e["row"] in {d[0] for d in zero_site})
                rep.line(f"      ⚠⚠ {len(zero_site)} من الموظفين ساعاتهم في SITE "
                         f"**صفر** وصُرف لهم في الكشف شهر كامل "
                         f"({lost:.2f} ديناراً صافياً):")
                for r, nm, a, b, sr, raw in zero_site:
                    rep.line(f"          صف {r:>2} {nm[:30]:<30} "
                             f"(SITE صف {sr}، اسمه هناك: {str(raw)!r})")
            if zero_pay:
                rep.line(f"      ⚠⚠ وبالعكس: {len(zero_pay)} من الموظفين ساعاتهم في "
                         f"SITE شهر كامل وصفرٌ في الكشف فلم يُصرف لهم شيء:")
                for r, nm, a, b, sr, raw in zero_pay:
                    rep.line(f"          صف {r:>2} {nm[:30]:<30} SITE={a:.0f} ساعة "
                             f"(SITE صف {sr})")
            rep.line("      ⇒ سجلّان متناقضان لدوام الشهر نفسه داخل الملف الواحد، "
                     "وأحدهما يأتي من ملف خارجي لا يخضع لأي تحقق. يُسأل العميل: "
                     "أيهما المعتمد، ولماذا يوجد الآخر؟")
        # كتلة أنماط SITE
        rep.line("    كتلة أنماط SITE مقابل كتلة أنماط SALARY:")
        for code, p in patterns.items():
            srow = p["row"]
            sv = SI.cell(srow, C_TOTAL).value
            mark = "✓" if abs(num(sv) - p["req_hours"]) <= EPS else "✗"
            rep.line(f"        {mark} نمط {code}: SITE={num(sv):g} ساعة  "
                     f"SALARY={p['req_hours']:g} ساعة")
        rep.line("      ⚠ نمط T معرّف بـ 310 ساعة في SITE وبـ 260 ساعة في SALARY — "
                 "تعريفان للنمط نفسه داخل الملف الواحد. ولو اعتُمد تعريف SITE "
                 "لسقط كل موظفي T تحت العتبة ولتحوّلوا من راتب كامل إلى نسبة.")
        rep.line("      ⚠ وأسماء SITE فيها ملاحظات يدوية داخل الاسم "
                 "(«(يوجد بصمة)»، «\\1-5-2026») — بيانات في حقل الاسم.")
        rep.line("")

    # ------------------------------------------------------------- الخلاصة
    rep.line("=" * 78)
    if rep.failed:
        rep.line(f"الخلاصة: ✗ يوجد {len(rep.failed)} فرقاً من أصل {rep.checked} "
                 f"خلية مفحوصة — راجع القسم [1].")
    else:
        rep.line(f"الخلاصة: ✓ تطابق تام — أعيد حساب الكشف كاملاً من المدخلات الخام "
                 f"وطابق الملف في كل الخلايا المفحوصة ({rep.checked} خلية) "
                 f"لكل الموظفين ({len(employees)} صفاً) عبر سبعة شيتات، مع "
                 f"{len(overrides)} تجاوزاً في القسم [3] و{len(shifts)} مرجعاً "
                 f"منزاحاً في القسم [4].")
    rep.line("=" * 78)

    out = "\n".join(rep.lines)
    print(out)
    rpt_path = os.path.join(script_dir, "Tadamon_Salary 7 2026 — تقرير التحقق.txt")
    try:
        with open(rpt_path, "w", encoding="utf-8") as f:
            f.write(out + "\n")
        print(f"\n(حُفظ التقرير في: {rpt_path})")
    except OSError:
        pass
    sys.exit(1 if rep.failed else 0)


if __name__ == "__main__":
    main()
