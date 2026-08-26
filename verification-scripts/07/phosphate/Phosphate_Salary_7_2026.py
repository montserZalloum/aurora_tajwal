#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: Phosphate_Salary_7_2026.xlsx
==================================================
ثالث سكربت في سلسلة «سكربت لكل شيت» (الأول: Cementra Other، الثاني: JPMC & Shadeeh).
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (أنماط الروستر + ساعات كل موظف
يوماً بيوم + الخلايا اليدوية + شيتات الإجازات والسلف) ثم يقارن الناتج بكل خلية
محسوبة في الملف — عشرة شيتات:

  SALARY  : كتلة الأنماط، مجموع الساعات، المطلوب، الأساسي/الإضافي/الراحة/العيد،
            نسبة الجمعة، الاستمرار، الراتب الأساسي، بدلات الإضافي والعطلة والراحة،
            البدلات، مرضية/سنوية، المستحق، الضمان، السلف، الاستقطاعات، الصافي،
            صافي البنك، أيام الدوام، صف الإجمالي وملخص قنوات الصرف.
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph) خلية خلية
            لكل يوم ولكل موظف + مجاميعها + مرآة الساعات والروستر + 36 عمود مرآة.
  البدلات : الأسماء والأنماط وعدّادات الأيام (والعمود الذي يقرأه الكشف).
  Friday  : كتلة الأنماط + صفوف الموظفين (أيام النمط، F1..F6، المجموع + عيد).
  Annual  : الشبكة اليومية، مجموعها، الرصيد قبل/بعد، «المحتسب».
  Sick    : نفس الشيء.
  السلف   : مجموع المسحوب، مجموع المسدَّد، الباقي.
  نقدي/بنك: نسختان ملصوقتان للكشف مقسومتان بقناة الصرف — تُقارنان بالكشف الحيّ
            خليةً خلية (55 + 4 صفاً × 78 عموداً).
  Roster  : تقويم النوبات الرئيسي (2026-01-01 → 2027-02-07، 405 عمود) — يُقتطع
            منه تموز 2026 ويُقارن بكتلة الأنماط في SALARY.

القواعد المكتشفة المطبقة هنا (وأين تختلف عن الكشفين السابقين):
  * التصنيف اليومي (شيت «الدوام»): مطابق للكشفين السابقين حرفياً — أساسي =
    MIN(الفعلي، روستر اليوم)؛ إضافي = الفائض؛ يوم روستره صفر وعمل فيه ⇒ كل
    ساعاته «عمل يوم راحة»؛ يوم PH ⇒ «عيد». لا PH في تموز 2026.
  * الراتب الأساسي AV ثلاثة فروع نصّاً، فرعان فعلياً:
      شهري  : (الراتب ÷ (8×31)) × (ساعات الأساسي + نسبة الجمعة)
      يوميات: (الراتب ÷ المطلوب) × ساعات الأساسي
      شفتات : ساعات الأساسي × (الراتب ÷ المطلوب)     ← نفس الحساب حرفياً
    ⇒ فرع «يوميات» لا أثر له في هذا الكشف (انظر القسم [4]).
  * بدل الإضافي AW: شهري/شفتات ⇒ الساعات × (الراتب ÷ 248) × 1.25،
    يوميات ⇒ الساعات نفسها بالدينار (1 د/ساعة) — إلا صفّين حُرِّرت معادلتهما يدوياً
    إلى ×1.5 (انظر BASEPAY/OT_ALT في القسم [3]).
  * بدل العطلة الرسمية AX: ساعات العيد × (الراتب ÷ 248) × 1.5 — لكل الأنواع.
  * بدل عمل يوم الراحة AY: شهري ⇒ ×1.5، شفتات ⇒ ×1.25، يوميات ⇒ 1 د/ساعة
    (ومعها نفس استثناء الـ×1.5 في الصفّين).
  * البدلات BA = البدلات!AL — وعمود AL في شيت «البدلات» **فارغ تماماً** ⇒ 0 دائماً.
  * الضمان BJ: IF(COUNT(F:AI) ≥ 8؛ الراتب × 7.5%؛ 0) — عتبة 8 أيام لا 16،
    والمدى ينتهي عند AI (اليوم 30) بينما عدّاد أيام الدوام BZ يستعمل AJ (31).
  * مرضية BF = ساعات ÷ 240 × الراتب، وسنوية BH = ساعات ÷ 240 × الراتب —
    المقام 240 مثبَّت لا (8×A3)=248، و**بلا القسمة على 3** التي في كشف JPMC.
  * ساعات المرضية BE تُقرأ من Sick!AI (المجموع الخام)، وساعات السنوية BG من
    Annual!AL («المحتسب» المقصوص بالرصيد) — مصدران غير متناظرين.
  * سلف الشهر BK = السلف!Z (عمود July من كتلة السداد)، والباقي BP = السلف!AG.
  * صافي البنك BQ = TRUNC(الصافي، 2).

منهج التعامل مع التجاوزات: كل خلية في الأعمدة المحسوبة تُصنَّف أولاً — معادلة
قياسية / معادلة مختلفة / قيمة يدوية / خلية محذوفة — ثم:
  • المعادلة القياسية ⇒ تُفحص مقابل القيمة المعاد حسابها (فحص صارم).
  • المعادلة المختلفة ⇒ يُعاد تنفيذ معادلتها هي كما هي وتُفحص بها، وتُسجَّل تجاوزاً.
  • اليدوية/المحذوفة ⇒ تُسجَّل تجاوزاً وتُعتمد قيمة الشيت في ما بعدها، كي تبقى
    بقية السلسلة الحسابية مفحوصة بدل أن تنهار كلها بفرق واحد.

الاستعمال:
  python3 "Phosphate_Salary_7_2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بنفس اسم السكربت بجانبه)

المخرجات: تقرير على الشاشة + ملف «Phosphate_Salary_7_2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, re, math, datetime
from collections import Counter, defaultdict

try:
    import openpyxl
    from openpyxl.utils import get_column_letter as col_letter
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
DAYS          = 31          # تموز 2026 (يطابق SALARY!A3)
DAY0          = 6           # SALARY: عمود اليوم الأول (F)
EMP_FIRST_ROW = 27          # أول صف موظف في SALARY
EMP_LAST_ROW  = 66          # آخر صف موظف حي
TEMPLATE_LAST = 85          # آخر صف يدخل في نطاقات الإجمالي
TOTALS_ROW    = 86          # صف الإجمالي (SUBTOTAL على 27:85)
PATTERN_ROWS  = range(4, 26)  # كتلة الأنماط أعلى SALARY (4..25)
EPS           = 1e-9

# إزاحات صف الموظف في الشيتات الأخرى (صف SALARY + الإزاحة)
OFF_DAWAM  = -25    # الدوام
OFF_FRIDAY = -1     # Friday
OFF_ALLOW  = -1     # البدلات
OFF_SICK   = -25    # Sick
OFF_ANN    = -25    # Annual
OFF_ADV    = -24    # السلف

# أعمدة SALARY (بالفهرس الرقمي)
C_NUM, C_NAME, C_SALARY, C_SHIFT, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DEPT, C_WORK, C_DTYPE = 45, 46, 47
C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY = 57, 58, 59, 60
C_GROSS, C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM, C_NETBANK = 61, 62, 63, 64, 65, 66, 67, 68, 69
C_ENGNAME, C_IBAN, C_SWIFT, C_BANK, C_NAME2, C_COMPANY, C_REFNO, C_SYS, C_ATTDAYS = 70, 71, 72, 73, 74, 75, 76, 77, 78
SAL_LAST_COL = 78

# أعمدة «الدوام»: بداية كل كتلة يومية (31 عموداً) وعمود مجموعها
DW_NAME, DW_TYPE = 2, 3
DW_ORIG0,  DW_ORIG_SUM  = 4,   35    # D..AH  + AI  (الفعلي المنسوخ)
DW_BASIC0, DW_BASIC_SUM = 37,  68    # AK..BO + BP  (Basic)
DW_OT0,    DW_OT_SUM    = 70,  101   # BR..CV + CW  (Over_1)
DW_REST0,  DW_REST_SUM  = 103, 134   # CY..EC + ED  (Over_2 — عمل يوم الراحة)
DW_PH0,    DW_PH_SUM    = 136, 167   # EF..FJ + FK  (Over-ph)
DW_ROST0,  DW_ROST_SUM  = 169, 200   # FM..GQ + GR  (روستر الموظف)
# كتلة المرآة GT..IA تعكس أعمدة SALARY، وترتيبها ليس متتابعاً (AU مؤخَّرة للآخر)
DW_MIRROR = ([(202, C_SALARY), (203, C_SHIFT), (204, C_DEPT), (205, C_WORK)]
             + [(206 + k, C_BASEPAY + k) for k in range(27)]      # 206..232 ⇒ AV..BV
             + [(233, C_DTYPE), (234, C_COMPANY), (235, C_REFNO)])
DW_ANN_BAL, DW_SICK_BAL = 236, 237   # IB = Annual!AK، IC = Sick!AK

# أعمدة Friday / البدلات (نفس التخطيط في الخمسة الأولى)
FR_NAME, FR_SHIFT, FR_PATDAYS, FR_TYPE, FR_DAY0 = 2, 3, 4, 5, 6
FR_PAT_SUM = 37                       # AK في كتلة الأنماط = COUNTIF(F:AJ,">0")
FR_W0, FR_W5, FR_SUM, FR_SUM_EID, FR_EID = 40, 45, 46, 47, 48
FR_PAT_FIRST, FR_PAT_LAST = 3, 24     # كتلة الأنماط في Friday/البدلات (تقابل SALARY 4..25)
AL_COUNT_ODD, AL_READ_COL, AL_COUNT_ALL = 37, 38, 40   # البدلات: AK, AL(الذي يقرأه الكشف), AN

# أعمدة Annual / Sick
LV_DAY0, LV_SUM, LV_BAL0, LV_BAL1, LV_TAKEN = 4, 35, 36, 37, 38   # D..AH، AI، AJ، AK، AL

# أعمدة السلف
AD_TAKE0, AD_TAKE_SUM = 6, 19         # F..R  + S   (ترحيل + مسحوب شهرياً)
AD_PAY0,  AD_PAY_SUM  = 20, 32        # T..AE + AF  (مسدَّد شهرياً)
AD_REMAIN, AD_JULY = 33, 26           # AG، وعمود July في كتلة السداد (Z)

CASH_LABEL = "نقدي"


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
    """هل تعدّها COUNT رقماً؟ (الصفر نعم، الفراغ لا، النص لا، المنطقي لا)."""
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def trunc2(x):
    """TRUNC(x, 2) كما في إكسل (قصّ نحو الصفر) مع تحصين ضد أخطاء الفاصلة."""
    return math.trunc(round(x * 100, 6)) / 100


def txt(v):
    return "" if v is None else str(v)


# مرجع خلية نسبي: أحرف عمود ثم رقم صف، بشرط ألا يسبقه $ (تثبيت) ولا حرف/رقم آخر.
_REF_RE = re.compile(r"(?<![A-Z0-9$])([A-Z]{1,3})(\d+)(?![\d(])")
_REL_TAGS = [("@",  0), ("@D", OFF_DAWAM), ("@F", OFF_FRIDAY),
             ("@S", OFF_ADV), ("@A", OFF_SICK)]


def norm_formula(f, row):
    """توحيد نص المعادلة لمقارنة أشكال العمود الواحد بين الصفوف.

    تُستبدل أرقام الصفوف *النسبية* في المراجع غير المثبَّتة بـ $ برموز:
      صف الخلية نفسها ⇒ @،  صفها في «الدوام»/Sick/Annual ⇒ @D،
      صفها في Friday/البدلات ⇒ @F،  صفها في «السلف» ⇒ @S.
    فتتطابق =الدوام!BP2 في الصف 27 مع =الدوام!BP3 في الصف 28، بينما تبقى
    الثوابت العددية (33 في VLOOKUP، 240 في المقام) والمراجع المثبَّتة ($A$3) كما هي.
    """
    if not isinstance(f, str) or not f.startswith("="):
        return None
    rel = {}
    for tag, off in _REL_TAGS:
        rel.setdefault(row + off, tag)
    out = _REF_RE.sub(lambda m: m.group(1) + rel.get(int(m.group(2)), m.group(2)), f)
    return " ".join(out.split())


def flat(f):
    return " ".join(str(f).split()) if isinstance(f, str) else f


KIND_AR = {"formula": "معادلة قياسية", "alt": "معادلة خاصة",
           "manual": "قيمة يدوية", "deleted": "خلية محذوفة"}


class Reporter:
    def __init__(self):
        self.lines, self.checked, self.failed = [], 0, []

    def line(self, s=""):
        self.lines.append(s)

    def check(self, where, label, sheet_val, calc_val, kind="num"):
        self.checked += 1
        if kind == "bool":
            ok = bool(sheet_val) == bool(calc_val)
        elif kind == "text":
            ok = txt(sheet_val).strip() == txt(calc_val).strip()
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


# ---------------------------------------------------------------------------
# مُقيِّم مصغَّر لمعادلات «الرصيد» في Annual/Sick، التي انزاحت مراجعها بالسحب
# ---------------------------------------------------------------------------
_BAL_SUB = re.compile(r"^=AJ(\d+)-AI(\d+)$")
_BAL_TAK = re.compile(r"^=IF\(AK(\d+)>=0,([A-Z]{1,2})(\d+),([A-Z]{1,2})(\d+)\)$")


def leave_eval(sheet, f, kind):
    """ينفّذ معادلة AK/AL في Annual/Sick *كما هي مكتوبة* (بمراجعها المنزاحة).

    يرجّع (القيمة، هل هي بالشكل القياسي لصفّها) أو (None, None) إن لم تُعرف.
    """
    s = flat(f)
    if not isinstance(s, str):
        return None, None
    if kind == "AK":
        m = _BAL_SUB.match(s.replace(" ", ""))
        if not m:
            return None, None
        a, b = int(m.group(1)), int(m.group(2))
        return num(sheet.cell(a, LV_BAL0).value) - num(sheet.cell(b, LV_SUM).value), (a, b)
    m = _BAL_TAK.match(s.replace(" ", ""))
    if not m:
        return None, None
    cond_r = int(m.group(1))
    c1, r1 = m.group(2), int(m.group(3))
    c2, r2 = m.group(4), int(m.group(5))
    colmap = {"AI": LV_SUM, "AJ": LV_BAL0, "AK": LV_BAL1, "AL": LV_TAKEN, "B": 2}
    if c1 not in colmap or c2 not in colmap:
        return None, None
    cond = num(sheet.cell(cond_r, LV_BAL1).value) >= 0
    v = sheet.cell(r1 if cond else r2, colmap[c1 if cond else c2]).value
    return num(v), (cond_r, (c1, r1), (c2, r2))


# نطاقات COUNT في عمود AK من شيت «البدلات» (تختلف صفاً صفاً — تُقرأ من الملف)
_RANGE_RE = re.compile(r"([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?")

# عمود الاسم في الشيتات التابعة معادلته =SALARY!B<n> — نقرأ منه الربط الحقيقي
_SALB_RE = re.compile(r"^=SALARY!B(\d+)$")


def build_rowmap(sheet_f, first, last):
    """خريطة (صف SALARY ← صف الشيت التابع) مقروءة من معادلة عمود الاسم.

    لا نفترض إزاحة ثابتة: حذف صف من SALARY يكسر مرجعاً ويزيح ما بعده، فيصير
    الصف الذي *يحمل* بيانات الموظف غير الصف الذي *يقرأه* الكشف.
    يرجّع (الخريطة، الصفوف المكسورة #REF!، الصفوف المكرَّرة).
    """
    fwd, broken, seen = {}, [], defaultdict(list)
    for r in range(first, last + 1):
        f = flat(sheet_f.cell(r, FR_NAME).value)
        if not isinstance(f, str) or not f.startswith("=SALARY!"):
            continue
        m = _SALB_RE.match(f.replace(" ", ""))
        if m:
            sr = int(m.group(1))
            seen[sr].append(r)
            fwd.setdefault(sr, r)
        else:
            broken.append((r, f))
    dupes = {sr: rs for sr, rs in seen.items() if len(rs) > 1}
    return fwd, broken, dupes


def count_formula_cells(sheet, f, row):
    """ينفّذ COUNT/COUNTIF(...,">0") على النطاقات المكتوبة داخل المعادلة نفسها."""
    s = flat(f)
    if not isinstance(s, str) or not s.startswith("="):
        return None, None
    mode = "gt0" if s.upper().startswith("=COUNTIF") else "count"
    body = s[s.index("(") + 1: s.rindex(")")]
    if mode == "gt0":
        body = body.rsplit(",", 1)[0]
    from openpyxl.utils import column_index_from_string as ci
    total, spans = 0, []
    for m in _RANGE_RE.finditer(body):
        c1, r1 = ci(m.group(1)), int(m.group(2))
        c2, r2 = (ci(m.group(3)), int(m.group(4))) if m.group(3) else (c1, r1)
        spans.append((c1, c2))
        for r in range(min(r1, r2), max(r1, r2) + 1):
            for c in range(min(c1, c2), max(c1, c2) + 1):
                v = sheet.cell(r, c).value
                if mode == "gt0":
                    if is_num(v) and v > 0:
                        total += 1
                elif is_num(v):
                    total += 1
    return total, spans


def main():
    # ------------------------------------------------------------------ تحميل
    script_dir = os.path.dirname(os.path.abspath(__file__))
    default_path = os.path.join(script_dir, "Phosphate_Salary_7_2026.xlsx")
    path = sys.argv[1] if len(sys.argv) > 1 else default_path
    if not os.path.exists(path):
        sys.exit(f"لم يُعثر على الملف: {path}")

    import warnings
    warnings.filterwarnings("ignore")
    wb  = openpyxl.load_workbook(path, data_only=True)     # القيم المحسوبة
    wbf = openpyxl.load_workbook(path, data_only=False)    # نصوص المعادلات

    def sh(n):
        return (wb[n], wbf[n]) if n in wb.sheetnames else (None, None)

    S,  Sf  = sh("SALARY")
    DW, DWf = sh("الدوام")
    AL_, ALf = sh("البدلات")
    FR, FRf = sh("Friday")
    AN_, ANf = sh("Annual")
    SK, SKf = sh("Sick")
    AD, ADf = sh("السلف")
    CA, _   = sh("نقدي")
    BK_, _  = sh("بنك")
    RO, _   = sh("Roster")

    days = int(num(S.cell(3, 1).value)) or DAYS
    denom = 8 * days                    # مقام الشهري = 248
    LEAVE_DENOM = 240                   # مقام المرضية/السنوية — مثبَّت في المعادلة

    rep = Reporter()
    overrides = []          # (صف، الاسم، العمود، النوع، الوصف)

    def note_override(row, name, col_label, kind, detail):
        overrides.append((row, name, col_label, kind, detail))

    # خرائط الربط الحقيقية للشيتات التابعة (تُقرأ من معادلاتها لا من إزاحة مفترضة)
    alw_map, alw_broken, alw_dupes = (build_rowmap(ALf, FR_PAT_LAST + 2, AL_.max_row)
                                      if AL_ else ({}, [], {}))
    fri_map, fri_broken, fri_dupes = (build_rowmap(FRf, FR_PAT_LAST + 2, FR.max_row)
                                      if FR else ({}, [], {}))

    # ------------------------------------------- الشكل القياسي لكل عمود محسوب
    std_form = {}
    for c in range(1, SAL_LAST_COL + 1):
        forms = Counter()
        for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1):
            nf = norm_formula(Sf.cell(r, c).value, r)
            if nf:
                forms[nf] += 1
        if forms:
            std_form[c] = forms.most_common(1)[0][0]

    def classify(r, c):
        """تصنيف خلية: ('formula'|'alt'|'manual'|'deleted', القيمة، شكل المعادلة)."""
        f = Sf.cell(r, c).value
        v = S.cell(r, c).value
        nf = norm_formula(f, r)
        if nf is not None:
            return ("formula" if nf == std_form.get(c) else "alt"), v, f
        if f is None:
            return "deleted", v, None
        return "manual", v, None

    # ------------------------------------------------- كتلة الأنماط (الروستر)
    patterns = {}
    for r in PATTERN_ROWS:
        code = S.cell(r, C_TYPE).value
        if code in (None, 0, "0"):
            continue
        day_vals = [S.cell(r, DAY0 + d).value for d in range(days)]
        roster = ["PH" if (isinstance(v, str) and v.strip().upper() == "PH") else num(v)
                  for v in day_vals]
        patterns[str(code)] = {
            "row": r, "roster": roster, "raw": day_vals,
            "req_hours": sum(v for v in roster if v != "PH"),
            "on_days": sum(1 for v in day_vals if is_num(v) and v > 0),
            "num_days": sum(1 for v in day_vals if is_num(v)),
            "off_days": [d + 1 for d, v in enumerate(day_vals) if not is_num(v)],
            "desc": S.cell(r, C_SHIFT).value,
        }

    # ------------------------------------------------------- تحميل الموظفين
    employees = []
    for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1):
        name = S.cell(r, C_NAME).value
        if not name or str(name).strip() in ("", "0"):
            continue
        raw_days = [S.cell(r, DAY0 + d).value for d in range(days)]
        employees.append({
            "row": r, "name": str(name),
            "num": S.cell(r, C_NUM).value,
            "salary": num(S.cell(r, C_SALARY).value),
            "shift": S.cell(r, C_SHIFT).value,
            "type": str(S.cell(r, C_TYPE).value or ""),
            "dtype": str(S.cell(r, C_DTYPE).value or ""),    # شفتات/يوميات/شهري
            "raw": raw_days,
            "actual": [num(v) for v in raw_days],
            # مدخلات يدوية بحتة (لا معادلة قياسية في هذه الأعمدة)
            "pers_allow": num(S.cell(r, C_ALLOWPERS).value),
            "diff": num(S.cell(r, C_DIFF).value),
            "adv_old": num(S.cell(r, C_ADVOLD).value),
            "ded": num(S.cell(r, C_DED).value),
            "bank": txt(S.cell(r, C_BANK).value).strip(),
        })

    rep.line("=" * 84)
    rep.line("تقرير التحقق — Phosphate_Salary_7_2026.xlsx")
    rep.line("=" * 84)
    rep.line(f"الملف: {path}")
    rep.line(f"الشهر: 7/2026 — {days} يوماً (مقام الشهري = {denom}، مقام الإجازات "
             f"مثبَّت = {LEAVE_DENOM})")
    dt_mix = Counter(e["dtype"] for e in employees)
    rep.line(f"عدد صفوف الموظفين: {len(employees)} (SALARY {EMP_FIRST_ROW}–{EMP_LAST_ROW}) "
             f"— أنظمة الدوام: {dict(dt_mix)}")
    rep.line("الأنماط المعرفة: " + "، ".join(
        f"{k}: {v['num_days']} يوم/{v['req_hours']:g} ساعة" for k, v in patterns.items()))
    rep.line("")

    # ================================================== [أ] كتلة الأنماط نفسها
    for code, p in patterns.items():
        r = p["row"]
        w = f"SALARY!صف{r} (نمط {code})"
        rep.check(w, "B = E (رمز النمط)", S.cell(r, C_NAME).value, code, kind="text")
        rep.check(w, "AK = مجموع ساعات النمط", S.cell(r, C_TOTAL).value, p["req_hours"])
        rep.check(w, "AL = E", S.cell(r, C_REQ).value, code, kind="text")

    # =============================================== حساب كل موظف ومقارنة صفه
    for e in employees:
        r, sal, dt = e["row"], e["salary"], e["dtype"]
        pat = patterns.get(e["type"])
        roster = pat["roster"] if pat else [0.0] * days
        actual = e["actual"]

        # --- التصنيف اليومي (قواعد شيت «الدوام» حرفياً) --------------------
        basic  = [0.0] * days
        over1  = [0.0] * days
        over2  = [0.0] * days
        overph = [0.0] * days
        for d in range(days):
            rs, ac = roster[d], actual[d]
            if rs == "PH":
                overph[d] = ac
            elif rs == 0:
                if ac > 0:
                    over2[d] = ac
            else:
                basic[d] = rs if ac >= rs else ac
                over1[d] = ac - rs if ac >= rs else 0.0

        tot_hours = sum(actual)
        req       = pat["req_hours"] if pat else 0.0
        # COUNT: الصفر يُعدّ، الفراغ لا — والفرق بينهما يقرِّر الضمان (انظر [4])
        att_days      = sum(1 for v in e["raw"] if is_num(v))             # BZ  = COUNT(F:AJ)
        ssc_days      = sum(1 for v in e["raw"][:days - 1] if is_num(v))  # BJ  = COUNT(F:AI)
        e["att_days"], e["ssc_days"] = att_days, ssc_days

        w = f"SALARY!صف{r} ({e['name']})"
        rep.check(w, "مجموع الساعات AK", S.cell(r, C_TOTAL).value, tot_hours)
        rep.check(w, "المطلوب AL (VLOOKUP للنمط)", S.cell(r, C_REQ).value, req)

        # --- أعمدة الساعات المنقولة من «الدوام» (AM/AN/AO/AQ) --------------
        eff = {}
        for col, label, calc_v in ((C_BASIC, "الأساسي AM", sum(basic)),
                                   (C_OT, "إضافي AN", sum(over1)),
                                   (C_EID, "عيد AO", sum(overph)),
                                   (C_REST, "عمل يوم الراحة AQ", sum(over2))):
            kind, v, _ = classify(r, col)
            if kind == "formula":
                rep.check(w, label + " (مرآة الدوام)", v, calc_v)
                eff[col] = calc_v
            elif kind == "deleted":
                eff[col] = 0.0
                if abs(calc_v) > EPS:
                    note_override(r, e["name"], label, KIND_AR[kind],
                                  f"الدوام يحسب {calc_v:g} ساعة ولا خلية تنقلها ⇒ 0")
            else:
                eff[col] = num(v)
                note_override(r, e["name"], label, KIND_AR[kind],
                              f"الشيت={num(v):g} بينما الدوام={calc_v:g}")
        eff_basic, eff_ot, eff_ph, eff_rest = eff[C_BASIC], eff[C_OT], eff[C_EID], eff[C_REST]

        # --- نسبة الجمعة (من Friday: F1..F6 + عيد — مدخلات يدوية) ---------
        fr_row = r + OFF_FRIDAY
        fr_weeks = [num(FR.cell(fr_row, c).value) for c in range(FR_W0, FR_W5 + 1)]
        fr_eid = num(FR.cell(fr_row, FR_EID).value)
        fri = sum(fr_weeks) + fr_eid
        rep.check(w, "نسبة الجمعة AP (مرآة Friday)", S.cell(r, C_FRI).value, fri)

        cont = abs((eff_basic + eff_ot + eff_rest + eff_ph) - tot_hours) <= EPS
        rep.check(w, "الاستمرار AR", S.cell(r, C_CONT).value, cont, kind="bool")

        # --- الراتب الأساسي AV --------------------------------------------
        if dt == "شهري":
            base_rule = (sal / denom) * (eff_basic + fri)
        else:                       # «يوميات» و«شفتات» فرعان بنصّ مختلف وحساب واحد
            base_rule = (sal / req) * eff_basic if req else 0.0
        kind_av, v_av, _ = classify(r, C_BASEPAY)
        if kind_av == "formula":
            rep.check(w, "الراتب الأساسي AV", v_av, base_rule)
            base_pay = base_rule
        else:
            base_pay = num(v_av)
            note_override(r, e["name"], "الراتب الأساسي AV", KIND_AR[kind_av],
                          f"الشيت={base_pay:.2f} بينما قاعدة «{dt}» تعطي {base_rule:.2f}")

        # --- بدلات الإضافي/العطلة/الراحة ----------------------------------
        # الصفّان 38 و42 حُرِّر فيهما فرع «غير شهري وغير شفتات» إلى ×1.5 يدوياً.
        def alt_daily_factor(f):
            """يستخرج معامل فرع «يوميات» من نص المعادلة (1 قياسياً، أو *k محرَّراً)."""
            s = flat(f) or ""
            m = re.search(r",\s*A[NQ]\d+\s*\*\s*([0-9.]+)\s*\)\s*\)\s*$", s)
            return float(m.group(1)) if m else 1.0

        def pay_col(col, label, rule_fn):
            kind, v, f = classify(r, col)
            if kind == "alt":
                k = alt_daily_factor(f)
                calc = rule_fn(k)
                rep.check(w, f"{label} (معادلة خاصة: فرع اليوميات ×{k:g})", v, calc)
                note_override(r, e["name"], label, "معادلة خاصة",
                              f"فرع «يوميات» محرَّر إلى ×{k:g} ⇒ {calc:.2f} "
                              f"بدل {rule_fn(1.0):.2f}")
                return calc
            calc = rule_fn(1.0)
            if kind == "formula":
                rep.check(w, label, v, calc)
                return calc
            if kind == "deleted":
                if abs(calc) > EPS:
                    note_override(r, e["name"], label, KIND_AR[kind],
                                  f"القاعدة تعطي {calc:.2f} ولا خلية ⇒ 0")
                return 0.0
            note_override(r, e["name"], label, KIND_AR[kind],
                          f"الشيت={num(v):.2f} والقاعدة {calc:.2f}")
            return num(v)

        ot_pay = pay_col(C_OTPAY, "بدل إضافي AW", lambda k: (
            eff_ot * (sal / denom) * 1.25 if dt in ("شهري", "شفتات") else eff_ot * k))
        ph_pay = pay_col(C_PHPAY, "بدل العطلة الرسمية AX",
                         lambda k: eff_ph * (sal / denom * 1.5))
        rest_pay = pay_col(C_RESTPAY, "بدل عمل يوم الراحة AY", lambda k: (
            eff_rest * (sal / denom * 1.5) if dt == "شهري" else
            eff_rest * (sal / denom * 1.25) if dt == "شفتات" else eff_rest * k))
        ot_sum = ot_pay + rest_pay + ph_pay
        rep.check(w, "مجموع الإضافي AZ", S.cell(r, C_OTSUM).value, ot_sum)

        # --- البدلات BA = البدلات!AL (عمود فارغ) --------------------------
        allow_read = AL_.cell(r + OFF_ALLOW, AL_READ_COL).value if AL_ else None
        kind_ba, v_ba, _ = classify(r, C_ALLOWP)
        if kind_ba == "formula":
            rep.check(w, "البدلات BA (← البدلات!AL)", v_ba, num(allow_read))
            allow_p = num(allow_read)
        else:
            allow_p = num(v_ba)
            note_override(r, e["name"], "البدلات BA", KIND_AR[kind_ba],
                          f"الشيت={allow_p:g} وشيت «البدلات» يعطي {num(allow_read):g}")

        # البدلات الشخصية BB: عمود يدوي أصلاً، لكن صفّين فيه معادلة ثوابت
        kind_bb, v_bb, f_bb = classify(r, C_ALLOWPERS)
        pers = num(v_bb)
        if kind_bb in ("formula", "alt") and f_bb:
            m = re.fullmatch(r"=\s*([0-9.+\-* ]+)", flat(f_bb))
            if m:
                calc = eval(m.group(1), {"__builtins__": {}}, {})   # ثوابت حسابية فقط
                rep.check(w, f"البدلات الشخصية BB (ثوابت {flat(f_bb)})", v_bb, calc)
                note_override(r, e["name"], "البدلات الشخصية BB", "معادلة ثوابت",
                              f"{flat(f_bb)} ⇒ {calc:g} — رقم مكتوب داخل معادلة "
                              f"في عمود مدخلاته يدوية")
        e["pers_allow"] = pers
        allow_sum = allow_p + pers
        rep.check(w, "مجموع البدلات BC", S.cell(r, C_ALLOWSUM).value, allow_sum)

        # --- مرضية / سنوية -------------------------------------------------
        sick_h = num(SK.cell(r + OFF_SICK, LV_SUM).value) if SK else 0.0
        ann_h  = num(AN_.cell(r + OFF_ANN, LV_TAKEN).value) if AN_ else 0.0
        rep.check(w, "ساعات مرضية BE (← Sick!AI المجموع الخام)",
                  S.cell(r, C_SICKH).value, sick_h)
        rep.check(w, "ساعات سنوية BG (← Annual!AL «المحتسب»)",
                  S.cell(r, C_ANNH).value, ann_h)
        sick_pay = sick_h / LEAVE_DENOM * sal
        ann_pay  = ann_h / LEAVE_DENOM * sal
        rep.check(w, "بدل مرضية BF", S.cell(r, C_SICKPAY).value, sick_pay)
        rep.check(w, "بدل سنوية BH", S.cell(r, C_ANNPAY).value, ann_pay)

        gross = base_pay + ot_sum + allow_sum + e["diff"] + sick_pay + ann_pay
        rep.check(w, "مجموع المستحق BI", S.cell(r, C_GROSS).value, gross)

        # --- الضمان BJ: عتبة 8 أيام على المدى F:AI (حتى اليوم 30) ---------
        ssc_rule = sal * 0.075 if ssc_days >= 8 else 0.0
        kind_bj, v_bj, _ = classify(r, C_SSC)
        if kind_bj == "formula":
            rep.check(w, f"الضمان BJ (أيام F:AI = {ssc_days})", v_bj, ssc_rule)
            ssc = ssc_rule
        elif kind_bj == "deleted":
            ssc = 0.0
            if ssc_rule > EPS:
                note_override(r, e["name"], "الضمان BJ", "خلية محذوفة",
                              f"المعادلة تعطي {ssc_rule:g} (أيام={ssc_days}) ولا خلية ⇒ 0")
        else:
            ssc = num(v_bj)
            note_override(r, e["name"], "الضمان BJ", KIND_AR[kind_bj],
                          f"الشيت={ssc:g} والمعادلة تعطي {ssc_rule:g} (أيام={ssc_days})")

        # --- السلف BK / باقي السلف BP -------------------------------------
        adv_row = r + OFF_ADV
        adv_rule = num(AD.cell(adv_row, AD_JULY).value) if AD else 0.0
        rem_rule = num(AD.cell(adv_row, AD_REMAIN).value) if AD else 0.0
        kind_bk, v_bk, _ = classify(r, C_ADV)
        if kind_bk == "formula":
            rep.check(w, "سلف BK (← السلف!Z عمود July)", v_bk, adv_rule)
            adv = adv_rule
        else:
            adv = num(v_bk)
            note_override(r, e["name"], "سلف BK", KIND_AR[kind_bk],
                          f"الشيت={adv:g} وشيت «السلف» يعطي {adv_rule:g}")
        rep.check(w, "باقي السلف BP (← السلف!AG)", S.cell(r, C_ADVREM).value, rem_rule)

        ded_sum = e["adv_old"] + adv + ssc + e["ded"]
        rep.check(w, "مجموع الاستقطاعات BN", S.cell(r, C_DEDSUM).value, ded_sum)
        net = gross - ded_sum
        rep.check(w, "صافي الراتب BO", S.cell(r, C_NET).value, net)
        net_bank = trunc2(net)
        rep.check(w, "صافي البنك BQ", S.cell(r, C_NETBANK).value, net_bank)

        kind_bv, v_bv, _ = classify(r, C_NAME2)
        if kind_bv == "formula":
            rep.check(w, "الاسم المكرر BV", v_bv, e["name"], kind="text")
        else:
            note_override(r, e["name"], "الاسم المكرر BV", KIND_AR[kind_bv],
                          f"اسم مكتوب يدوياً بدل =B{r} — تنقطع صلته بعمود الاسم")
        rep.check(w, "نظام العمل BY", S.cell(r, C_SYS).value, e["dtype"], kind="text")
        rep.check(w, "عدد أيام الدوام BZ (COUNT F:AJ)", S.cell(r, C_ATTDAYS).value, att_days)

        e["calc"] = {
            "tot": tot_hours, "req": req, "basic": eff_basic, "over1": eff_ot,
            "overph": eff_ph, "fri": fri, "over2": eff_rest, "cont": cont,
            "base_pay": base_pay, "ot_pay": ot_pay, "ph_pay": ph_pay,
            "rest_pay": rest_pay, "ot_sum": ot_sum, "allow_p": allow_p,
            "allow_sum": allow_sum, "sick_h": sick_h, "sick_pay": sick_pay,
            "ann_h": ann_h, "ann_pay": ann_pay, "gross": gross, "ssc": ssc,
            "ssc_rule": ssc_rule, "adv": adv, "rem": rem_rule, "ded_sum": ded_sum,
            "net": net, "net_bank": net_bank,
            "dw_basic": sum(basic), "dw_ot": sum(over1),
            "dw_rest": sum(over2), "dw_ph": sum(overph),
            "series": (actual, basic, over1, over2, overph),
        }

        # ============================================== المقارنة — شيت الدوام
        dr = r + OFF_DAWAM
        wd = f"الدوام!صف{dr} ({e['name']})"
        rep.check(wd, "الاسم B", DW.cell(dr, DW_NAME).value, e["name"], kind="text")
        rep.check(wd, "النمط C", DW.cell(dr, DW_TYPE).value, e["type"], kind="text")
        for bname, c0, csum, series in (
                ("الفعلي", DW_ORIG0, DW_ORIG_SUM, actual),
                ("Basic", DW_BASIC0, DW_BASIC_SUM, basic),
                ("Over_1", DW_OT0, DW_OT_SUM, over1),
                ("Over_2", DW_REST0, DW_REST_SUM, over2),
                ("Over-ph", DW_PH0, DW_PH_SUM, overph)):
            for d in range(days):
                rep.check(wd, f"{bname} يوم {d+1}", DW.cell(dr, c0 + d).value, series[d])
            rep.check(wd, f"مجموع {bname}", DW.cell(dr, csum).value, sum(series))
        for d in range(days):
            rv = roster[d]
            sv = DW.cell(dr, DW_ROST0 + d).value
            if rv == "PH":
                rep.check(wd, f"روستر يوم {d+1}", sv, "PH", kind="text")
            else:
                rep.check(wd, f"روستر يوم {d+1}", sv, rv)
        rep.check(wd, "مجموع الروستر GR", DW.cell(dr, DW_ROST_SUM).value, req)
        for dcol, scol in DW_MIRROR:
            sv, mv = S.cell(r, scol).value, DW.cell(dr, dcol).value
            lbl = f"مرآة {col_letter(dcol)} ← SALARY!{col_letter(scol)}"
            rep.check(wd, lbl, mv, sv, kind="text" if isinstance(sv, str) else "num")
        for dcol, src, off, lbl in ((DW_ANN_BAL, AN_, OFF_ANN, "IB رصيد سنوي ← Annual!AK"),
                                    (DW_SICK_BAL, SK, OFF_SICK, "IC رصيد مرضي ← Sick!AK")):
            if not src:
                continue
            bal = num(src.cell(r + off, LV_BAL1).value)
            if DWf.cell(dr, dcol).value is None:
                note_override(r, e["name"], f"الدوام!{col_letter(dcol)}", "خلية محذوفة",
                              f"{lbl.split('←')[0].strip()}: المصدر يعطي {bal:g} ولا خلية ⇒ فارغة")
            else:
                rep.check(wd, lbl, DW.cell(dr, dcol).value, bal)

        # ================================ المقارنة — Friday / البدلات
        # الصف الذي *يحمل* بيانات الموظف يُقرأ من معادلة الاسم، والصف الذي
        # *يقرأه* الكشف هو (صفه − 1). تطابقهما شرط سلامة يُفحص صراحةً.
        for sheet, sheet_f, sname, rowmap, read_row, extra in (
                (FR, FRf, "Friday", fri_map, fr_row, "fri"),
                (AL_, ALf, "البدلات", alw_map, r + OFF_ALLOW, "alw")):
            if not sheet:
                continue
            own = rowmap.get(r)
            if own is None:
                note_override(r, e["name"], f"{sname} (صف الموظف)", "صف مفقود",
                              "لا صف في هذا الشيت معادلة اسمه تشير إلى صف الموظف")
                continue
            ws = f"{sname}!صف{own} ({e['name']})"
            rep.check(ws, "الاسم B", sheet.cell(own, FR_NAME).value, e["name"], kind="text")
            rep.check(ws, "وصف النمط C (العنوان «راتب» مضلل)",
                      sheet.cell(own, FR_SHIFT).value, e["shift"], kind="text")
            rep.check(ws, "النمط E", sheet.cell(own, FR_TYPE).value, e["type"], kind="text")
            rep.check(ws, "أيام النمط D (VLOOKUP)", sheet.cell(own, FR_PATDAYS).value,
                      pat["on_days"] if pat else 0)
            if own != read_row:
                note_override(r, e["name"], f"{sname} (ربط الصف)", "صف منزاح",
                              f"بياناته في صف {own} بينما الكشف يقرأ صف {read_row} "
                              f"(«{txt(sheet.cell(read_row, FR_NAME).value)}»)")
            if extra == "fri":
                rep.check(ws, "مجموع الأسابيع AT", sheet.cell(own, FR_SUM).value,
                          sum(num(sheet.cell(own, c).value)
                              for c in range(FR_W0, FR_W5 + 1)))
                rep.check(ws, "نسبة الجمعة + عيد AU", sheet.cell(own, FR_SUM_EID).value,
                          sum(num(sheet.cell(own, c).value)
                              for c in range(FR_W0, FR_W5 + 1))
                          + num(sheet.cell(own, FR_EID).value))
            else:
                for col, lbl in ((AL_COUNT_ODD, "AK عدّاد أيام البدل (نطاقات النمط)"),
                                 (AL_COUNT_ALL, "AN عدّاد كل الأيام")):
                    cnt, _ = count_formula_cells(sheet, sheet_f.cell(own, col).value, own)
                    if cnt is not None:
                        rep.check(ws, lbl, sheet.cell(own, col).value, cnt)

        # ========================================== المقارنة — Annual / Sick
        for lname, LV, LVf, off, read_col in (("Annual", AN_, ANf, OFF_ANN, LV_TAKEN),
                                              ("Sick", SK, SKf, OFF_SICK, LV_SUM)):
            if not LV:
                continue
            lr = r + off
            wl = f"{lname}!صف{lr} ({e['name']})"
            rep.check(wl, "الاسم B", LV.cell(lr, 2).value, e["name"], kind="text")
            rep.check(wl, "نوع الدوام C", LV.cell(lr, 3).value, e["dtype"], kind="text")
            grid = [LV.cell(lr, LV_DAY0 + d).value for d in range(days)]
            rep.check(wl, "AI مجموع الشبكة اليومية", LV.cell(lr, LV_SUM).value,
                      sum(num(v) for v in grid))
            v_ak, shape = leave_eval(LV, LVf.cell(lr, LV_BAL1).value, "AK")
            if v_ak is not None:
                rep.check(wl, "AK الرصيد بعد الشهر", LV.cell(lr, LV_BAL1).value, v_ak)
                if shape != (lr, lr):
                    note_override(r, e["name"], f"{lname}!AK",
                                  "مرجع منزاح",
                                  f"=AJ{shape[0]}-AI{shape[1]} — يطرح مجموع صفٍ آخر")
            v_al, shape2 = leave_eval(LV, LVf.cell(lr, LV_TAKEN).value, "AL")
            if v_al is not None:
                rep.check(wl, "AL المحتسب", LV.cell(lr, LV_TAKEN).value, v_al)
                if shape2 and shape2[0] != lr:
                    note_override(r, e["name"], f"{lname}!AL", "مرجع منزاح",
                                  f"الشرط على AK{shape2[0]} بدل AK{lr} — يقرأ رصيد صفٍ آخر")

        # ============================================== المقارنة — السلف
        if AD:
            wadv = f"السلف!صف{adv_row} ({e['name']})"
            rep.check(wadv, "الاسم B", AD.cell(adv_row, 2).value, e["name"], kind="text")
            take = sum(num(AD.cell(adv_row, c).value) for c in range(AD_TAKE0, AD_TAKE_SUM))
            paid = sum(num(AD.cell(adv_row, c).value) for c in range(AD_PAY0, AD_PAY_SUM))
            rep.check(wadv, "S مجموع المسحوب", AD.cell(adv_row, AD_TAKE_SUM).value, take)
            rep.check(wadv, "AF مجموع المسدَّد", AD.cell(adv_row, AD_PAY_SUM).value, paid)
            rep.check(wadv, "AG الباقي", AD.cell(adv_row, AD_REMAIN).value, take - paid)

    # ======================================= كتلة الأنماط في Friday/البدلات
    for sheet, sname in ((FR, "Friday"), (AL_, "البدلات")):
        if not sheet:
            continue
        for code, p in patterns.items():
            pr = p["row"] + OFF_FRIDAY
            wp = f"{sname}!صف{pr} (نمط {code})"
            rep.check(wp, "B = رمز النمط", sheet.cell(pr, FR_NAME).value, code, kind="text")
            rep.check(wp, "C = رمز النمط", sheet.cell(pr, FR_SHIFT).value, code, kind="text")
            rep.check(wp, "E = رمز النمط", sheet.cell(pr, FR_TYPE).value, code, kind="text")
            rep.check(wp, "D = أيام النمط (COUNTIF>0)",
                      sheet.cell(pr, FR_PATDAYS).value, p["on_days"])
            rep.check(wp, "AK = أيام النمط (COUNTIF>0)",
                      sheet.cell(pr, FR_PAT_SUM).value, p["on_days"])
            for d in range(days):
                rv = p["roster"][d]
                rep.check(wp, f"نسخة روستر يوم {d+1}", sheet.cell(pr, FR_DAY0 + d).value,
                          "PH" if rv == "PH" else rv,
                          kind="text" if rv == "PH" else "num")

    # ============================================= صف الإجمالي (صف 86 وما بعده)
    # لا فلتر نشط على SALARY (الصفوف المخفية 17–25 و67–85 مخفية يدوياً وكلها
    # أصفار)، فـ SUBTOTAL(9,…) هنا = مجموع الكشف كله — بعكس كشف JPMC.
    wt = f"SALARY!صف{TOTALS_ROW} (الإجمالي)"

    def tot(key):
        return sum(e["calc"][key] for e in employees)

    for col, key, label in [
        (C_TOTAL, "tot", "Σ الساعات AK"), (C_REQ, "req", "Σ المطلوب AL"),
        (C_BASIC, "basic", "Σ الأساسي AM"), (C_OT, "over1", "Σ إضافي AN"),
        (C_EID, "overph", "Σ عيد AO"), (C_FRI, "fri", "Σ نسبة الجمعة AP"),
        (C_REST, "over2", "Σ راحة AQ"),
        (C_BASEPAY, "base_pay", "Σ الراتب الأساسي AV"),
        (C_OTPAY, "ot_pay", "Σ بدل الإضافي AW"),
        (C_RESTPAY, "rest_pay", "Σ بدل الراحة AY"),
        (C_OTSUM, "ot_sum", "Σ مجموع الإضافي AZ"),
        (C_ALLOWP, "allow_p", "Σ البدلات BA"),
        (C_ALLOWSUM, "allow_sum", "Σ مجموع البدلات BC"),
        (C_ANNPAY, "ann_pay", "Σ بدل سنوية BH"),
        (C_GROSS, "gross", "Σ المستحق BI"),
        (C_SSC, "ssc", "Σ الضمان BJ"),
        (C_ADV, "adv", "Σ سلف BK"),
        (C_ADVREM, "rem", "Σ باقي السلف BP"),
        (C_DEDSUM, "ded_sum", "Σ الاستقطاعات BN"),
        (C_NET, "net", "Σ الصافي BO"),
        (C_NETBANK, "net_bank", "Σ صافي البنك BQ"),
    ]:
        rep.check(wt, label, S.cell(TOTALS_ROW, col).value, tot(key))
    for col, attr, label in ((C_ALLOWPERS, "pers_allow", "Σ البدلات الشخصية BB"),
                             (C_DIFF, "diff", "Σ فروقات BD"),
                             (C_ADVOLD, "adv_old", "Σ سلف قديمة BL"),
                             (C_DED, "ded", "Σ الخصومات BM")):
        rep.check(wt, label, S.cell(TOTALS_ROW, col).value, sum(e[attr] for e in employees))
    # صفوف القالب 67..85 يجب أن تكون صفراً كي تبقى الإجماليات = مجموع الكشف
    tmpl_nonzero = [(r, col_letter(c), S.cell(r, c).value)
                    for r in range(EMP_LAST_ROW + 1, TEMPLATE_LAST + 1)
                    for c in (C_TOTAL, C_GROSS, C_DEDSUM, C_NET)
                    if abs(num(S.cell(r, c).value)) > EPS]
    rep.check(wt, "صفوف القالب 67–85 كلها أصفار", len(tmpl_nonzero), 0)

    # صف 87: قيد الاستمرار على مستوى الإجمالي
    rep.check("SALARY!AL87", "قيد الاستمرار الإجمالي AK86 = AM+AN+AQ+AO",
              S.cell(87, C_REQ).value,
              abs(tot("tot") - (tot("basic") + tot("over1") + tot("over2") + tot("overph")))
              <= EPS, kind="bool")

    # صفوف 88–90: ملخص قنوات الصرف
    cash_net = sum(e["calc"]["net"] for e in employees if e["bank"] == CASH_LABEL)
    n_cash = sum(1 for e in employees if e["bank"] == CASH_LABEL)
    n_chan = sum(1 for e in employees if e["bank"])
    rep.check("SALARY!BO88", "SUMIF قناة «نقدي»", S.cell(88, C_NET).value, cash_net)
    rep.check("SALARY!BQ88", "COUNTIF قناة «نقدي»", S.cell(88, C_NETBANK).value, n_cash)
    rep.check("SALARY!BO89", "الباقي = BO86 − BO88", S.cell(89, C_NET).value,
              tot("net") - cash_net)
    rep.check("SALARY!BQ89", "COUNTA(BU) − نقدي", S.cell(89, C_NETBANK).value,
              n_chan - n_cash)
    count_a = sum(1 for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                  if is_num(S.cell(r, C_NUM).value))
    rep.check("SALARY!BQ90", "قيد التطابق SUM(BQ88:BQ89) = COUNT(A27:A85)",
              S.cell(90, C_NETBANK).value, n_chan == count_a, kind="bool")

    # ================================= نسختا قنوات الصرف الملصوقتان (نقدي/بنك)
    channel_reports = []
    for sheet, sname, want_cash in ((CA, "نقدي", True), (BK_, "بنك", False)):
        if not sheet:
            continue
        by_name = {e["name"]: e for e in employees}
        live = [r for r in range(27, sheet.max_row + 1)
                if sheet.cell(r, C_NAME).value
                and str(sheet.cell(r, C_NAME).value).strip() not in ("", "0")]
        # أعمدة لم تُنسخ أصلاً (فارغة في كل الصفوف) — تُسجَّل مرة واحدة لا صفاً صفاً
        skipped = [c for c in range(1, SAL_LAST_COL + 1)
                   if all(sheet.cell(r, c).value is None for r in live)
                   and any(S.cell(by_name[str(sheet.cell(r, C_NAME).value)]["row"], c).value
                           is not None for r in live
                           if str(sheet.cell(r, C_NAME).value) in by_name)]
        rows, unmatched, diffs = 0, [], 0
        for r in live:
            rows += 1
            e = by_name.get(str(sheet.cell(r, C_NAME).value))
            if e is None:
                unmatched.append((r, str(sheet.cell(r, C_NAME).value) + " — لا صف له في الكشف"))
                continue
            ws = f"{sname}!صف{r} ({e['name']})"
            for c in range(1, SAL_LAST_COL + 1):
                if c in skipped:
                    continue
                sv, cv = sheet.cell(r, c).value, S.cell(e["row"], c).value
                before = len(rep.failed)
                rep.check(ws, f"{col_letter(c)} ← SALARY!{col_letter(c)}{e['row']}", sv, cv,
                          kind="text" if isinstance(cv, str) or isinstance(sv, str) else "num")
                diffs += len(rep.failed) - before
            if (e["bank"] == CASH_LABEL) != want_cash:
                unmatched.append((r, f"{e['name']} — قناته «{e['bank']}» وهو في شيت «{sname}»"))
        channel_reports.append((sname, rows, unmatched, diffs, skipped))

    # ======================================== مقارنة كتلة الأنماط بتقويم Roster
    roster_report = []
    if RO:
        jul = sorted((d.day, c) for c in range(1, RO.max_column + 1)
                     for d in [RO.cell(2, c).value]
                     if isinstance(d, datetime.datetime) and (d.year, d.month) == (2026, 7))
        for r in range(3, RO.max_row + 1):
            code = RO.cell(r, 2).value
            if code in (None, 0):
                continue
            code = str(code)
            p = patterns.get(code)
            if not p:
                roster_report.append((code, None, "لا نمط بهذا الرمز في كتلة SALARY"))
                continue
            ro_days = [RO.cell(r, c).value for _, c in jul]
            same = all(num(a) == num(b) and is_num(a) == is_num(b)
                       for a, b in zip(ro_days, p["raw"]))
            rep.check(f"Roster!صف{r} (نمط {code})",
                      "تموز 2026 يطابق كتلة الأنماط في SALARY", same, True, kind="bool")
            roster_report.append((code, same, RO.cell(r, 1).value))
        covered = {str(RO.cell(r, 2).value) for r in range(3, RO.max_row + 1)}
        roster_missing = [c for c in patterns if c not in covered]
    else:
        roster_missing = []

    # ============================================================== التقرير
    rep.line("─" * 84)
    rep.line("[1] نتيجة المطابقة خلية-خلية")
    rep.render_failures()
    rep.line("")

    rep.line("─" * 84)
    rep.line("[2] جدول الموظفين (القيم المعاد حسابها — طابقت الشيت ما لم يُذكر فرق أعلاه)")
    hdr = (f"{'صف':>3} {'الاسم':<32} {'نظام':<7} {'نمط':<4} {'راتب':>7} {'ساعات':>6} "
           f"{'أساسي':>6} {'إضافي':>6} {'راحة':>5} {'جمعة':>5} {'أيام':>4} "
           f"{'مستحق':>9} {'استقطاع':>8} {'صافي':>9}")
    rep.line(hdr)
    rep.line("-" * len(hdr))
    for e in employees:
        c = e["calc"]
        rep.line(f"{e['row']:>3} {e['name']:<32} {e['dtype']:<7} {e['type']:<4} "
                 f"{e['salary']:>7.1f} {c['tot']:>6.1f} {c['basic']:>6.1f} "
                 f"{c['over1']:>6.1f} {c['over2']:>5.1f} {c['fri']:>5.0f} "
                 f"{e['att_days']:>4} {c['gross']:>9.2f} {c['ded_sum']:>8.2f} "
                 f"{c['net']:>9.2f}")
    rep.line("-" * len(hdr))
    rep.line(f"{'':>3} {'الإجمالي':<32} {'':<7} {'':<4} {'':>7} {tot('tot'):>6.1f} "
             f"{tot('basic'):>6.1f} {tot('over1'):>6.1f} {tot('over2'):>5.1f} "
             f"{tot('fri'):>5.0f} {'':>4} {tot('gross'):>9.2f} "
             f"{tot('ded_sum'):>8.2f} {tot('net'):>9.2f}")
    rep.line("")

    # ---------------------------------------------------- التجاوزات اليدوية
    rep.line("─" * 84)
    rep.line("[3] التجاوزات: خلايا خرجت عن معادلة عمودها (محذوفة / يدوية / معادلة خاصة)")
    if not overrides:
        rep.line("    لا تجاوزات — كل الأعمدة المحسوبة على معادلتها القياسية.")
    else:
        rep.line(f"    ({len(overrides)} تجاوزاً)")
        for row, name, lbl, kind, detail in overrides:
            rep.line(f"      • صف {row:>2} {name:<32} | {lbl:<22} [{kind}] {detail}")
    rep.line("")
    rep.line("    مدخلات يدوية بحتة (أعمدة بلا معادلة أصلاً في القالب):")
    any_manual = False
    for e in employees:
        parts = [f"{lbl}={v:g}" for v, lbl in (
            (e["pers_allow"], "بدلات شخصية BB"), (e["diff"], "فروقات BD"),
            (e["adv_old"], "سلف قديمة BL"), (e["ded"], "خصومات BM")) if v]
        if parts:
            any_manual = True
            rep.line(f"      صف {e['row']:>2} — {e['name']}: " + "، ".join(parts))
    if not any_manual:
        rep.line("      لا مدخلات يدوية.")
    rep.line("")

    # ------------------------------------------- القواعد المثبتة والملاحظات
    rep.line("─" * 84)
    rep.line("[4] القواعد المثبتة والمشاكل المكتشفة")

    # (1) فرع «يوميات» الميت
    daily = [e for e in employees if e["dtype"] == "يوميات"]
    rep.line("")
    rep.line("    • فرع «يوميات» في معادلة الراتب الأساسي لا أثر له إطلاقاً:")
    rep.line("        AV = IF(AU=\"شهري\"; …; IF(AU=\"يوميات\"; (C/AL)*AM; AM*(C/AL)))")
    rep.line("        الفرعان الثاني والثالث **نفس الحساب حرفياً** — ضربان بترتيب مقلوب.")
    rep.line(f"        فـ {len(daily)} صفوف «يوميات» تُحسب بقاعدة «شفتات» تماماً: "
             f"الأساسي × (الراتب ÷ ساعات النمط).")
    for e in daily:
        c = e["calc"]
        rep.line(f"          صف {e['row']:>2} {e['name']:<32} نمط {e['type']:<3} "
                 f"راتب={e['salary']:>8.2f} أساسي={c['basic']:>6.1f} "
                 f"مطلوب={c['req']:>5.0f} ⇒ {c['base_pay']:>9.2f}")
    rep.line("      ⇒ الفرق الوحيد الذي يصنعه «يوميات» هو في بدل الإضافي والراحة "
             "(دينار للساعة بدل النسبة). وهذا يخالف كشفَي سمنترا (كل الساعات × ريت "
             "ساعة) وJPMC (يومية مسطّحة 14 د/8 ساعات) — **ثلاثة تعريفات مختلفة "
             "لكلمة «يوميات» في ثلاثة كشوف**.")

    # (2) الضمان: الصفر مقابل الفراغ
    rep.line("")
    rep.line("    • الضمان BJ: العتبة «≥ 8 أيام» تُقاس بـ COUNT(F:AI) — و COUNT تعدّ "
             "الصفر ولا تعدّ الفراغ:")
    for e in employees:
        zeros = sum(1 for v in e["raw"] if is_num(v) and v == 0)
        if zeros:
            rep.line(f"        صف {e['row']:>2} {e['name']:<32} خلايا مكتوب فيها صفر="
                     f"{zeros:>2}  فراغ={days - sum(1 for v in e['raw'] if is_num(v)):>2}  "
                     f"⇒ أيام العتبة={e['ssc_days']:>2}  ضمان={e['calc']['ssc']:g}")
    neg = [e for e in employees if e["calc"]["net"] < -EPS]
    if neg:
        for e in neg:
            rep.line(f"      ⚠⚠ صف {e['row']} {e['name']}: مجموع المستحق "
                     f"{e['calc']['gross']:.2f} واستقطاع {e['calc']['ded_sum']:.2f} "
                     f"⇒ **صافي سالب {e['calc']['net']:.3f} دينار**. لم يعمل ساعة "
                     f"واحدة، لكن أيامه مكتوبة أصفاراً لا فراغات فعدّتها COUNT "
                     f"واستُقطع منه الضمان.")
        rep.line("      ⇒ «لم يداوم» مكتوبة بطريقتين في الملف (خلية فارغة / خلية فيها 0)، "
                 "والمعادلة تعاملهما معاملتين مختلفتين. يُسأل العميل: هل استُقطع فعلاً؟")
    rep.line(f"      • ومدى العتبة F:AI ينتهي عند اليوم 30، بينما عدّاد أيام الدوام BZ "
             f"يستعمل F:AJ (31 يوماً) — عمودان يعدّان «أيام الدوام» بمديَين مختلفين.")
    mism = [e for e in employees if e["att_days"] != e["ssc_days"]]
    flip = [e for e in employees if e["att_days"] >= 8 > e["ssc_days"]]
    rep.line(f"        العمودان يختلفان في {len(mism)} صفاً من {len(employees)} "
             f"(كل من داوم اليوم 31).")
    if flip:
        rep.line("        ومنها ما يقلب نتيجة العتبة فعلاً:")
        for e in flip:
            rep.line(f"          ⚠ صف {e['row']:>2} {e['name']:<32} BZ={e['att_days']} "
                     f"(≥8) وعدّاد الضمان={e['ssc_days']} (<8) ⇒ لم يُقتطع الضمان")
    else:
        min_ssc = min((e["ssc_days"] for e in employees if e["att_days"]), default=0)
        rep.line(f"        لم يقلب الفرق نتيجة العتبة عند أحد هذا الشهر (أقل عدّاد ضمان "
                 f"= {min_ssc}) — لكنه سيقلبها في أي شهر يداوم فيه موظف 8 أيام آخرها "
                 f"اليوم 31.")

    # (3) شيت البدلات الميت
    rep.line("")
    n_alrows = sum(1 for r in range(FR_PAT_LAST + 2, (AL_.max_row + 1) if AL_ else 0)
                   if AL_ and AL_.cell(r, FR_NAME).value)
    empty_al = all(AL_.cell(r, AL_READ_COL).value is None
                   for r in range(1, AL_.max_row + 1)) if AL_ else True
    rep.line(f"    • ⚠⚠ شيت «البدلات» معطّل بالكامل: عمود «البدلات» BA في الكشف معادلته "
             f"=البدلات!AL، و**العمود AL في شيت البدلات فارغ تماماً** "
             f"({'لا خلية واحدة فيه' if empty_al else 'فيه قيم'}).")
    rep.line(f"        الشيت مبني كاملاً ({n_alrows} صفاً بشبكة 31 يوماً وعدّادات لكل نمط)، "
             f"وكل خلايا البدل اليومية فيه فارغة، والعمود الذي يقرأه الكشف ليس عمود "
             f"النتيجة أصلاً — العدّاد في AK والقراءة من AL.")
    rep.line(f"      ⇒ Σ البدلات BA = {tot('allow_p'):.2f} لكل الـ{len(employees)} صفاً. "
             f"باب بدلات كامل موجود شكلاً ومقطوع فعلاً — يُسأل العميل: هل يُفترض أن "
             f"تكون هناك بدلات هذا الشهر؟")

    # (3ب) انزياح صفوف شيت البدلات
    shifted = [o for o in overrides if o[3] == "صف منزاح"]
    if shifted or alw_broken or fri_broken:
        rep.line("")
        rep.line("    • ⚠⚠ ربط صفوف شيت «البدلات» بالكشف مكسور من منتصفه:")
        for r, f in alw_broken:
            rep.line(f"        صف {r} في «البدلات» معادلته {f} — مرجع ميت (#REF!): "
                     f"حُذف صف من SALARY فانكسر المرجع وانزاح كل ما بعده صفاً واحداً.")
        for r, f in fri_broken:
            rep.line(f"        صف {r} في «Friday» معادلته {f} — مرجع ميت (#REF!).")
        if shifted:
            rep.line(f"      ⇒ {len(shifted)} موظفين بياناتهم في صف والكشف يقرأ صفاً آخر:")
            for row, name, lbl, kind, detail in shifted:
                rep.line(f"        صف {row:>2} {name:<32} {detail}")
            rep.line("      لا أثر مالياً **هذا الشهر فقط** لأن عمود البدل فارغ أصلاً "
                     "(قيمة الصف الخطأ صفر كقيمة الصف الصحيح). لكن اللحظة التي يُدخَل "
                     "فيها أي بدل، سيستلم كل واحد من هؤلاء بدل زميله. عطل نائم لا "
                     "يظهر في أي مراجعة تنظر إلى الأرقام وحدها.")
        if alw_dupes or fri_dupes:
            rep.line(f"      (وفي منطقة القالب الفارغة صفوف تشير إلى صف SALARY نفسه مرتين: "
                     f"البدلات={dict(alw_dupes) or '—'}، Friday={dict(fri_dupes) or '—'} — "
                     f"أثر السحب نفسه، بلا موظف وراءه.)")

    # (4) الإجازات: مصدران غير متناظرين + مقام مثبَّت
    rep.line("")
    rep.line("    • الإجازات — ثلاث مشاكل في معادلتين:")
    rep.line("        1) المصدر غير متناظر: ساعات المرضية BE تُقرأ من Sick!AI (المجموع "
             "الخام)، وساعات السنوية BG من Annual!AL («المحتسب» = IF(الرصيد ≥ 0؛ "
             "المسحوب؛ الرصيد) أي المقصوص بالرصيد). فالسنوية تُقصّ عند نفاد الرصيد "
             "والمرضية لا تُقصّ.")
    rep.line(f"        2) المقام مثبَّت 240 في المعادلتين (BE/240×C و BG/240×C) بينما "
             f"مقام الشهري (8×A3) = {denom}. فساعة الإجازة أغلى من ساعة الراتب بنسبة "
             f"{denom/LEAVE_DENOM:.4f}.")
    rep.line("        3) لا قسمة على 3 هنا، بينما كشف JPMC يقسم بدل الإجازة على 3. "
             "**قاعدتان مختلفتان لبدل الإجازة نفسه بين كشفين لنفس الشهر.**")
    lv = [e for e in employees if e["calc"]["sick_h"] or e["calc"]["ann_h"]]
    if lv:
        rep.line(f"        المتأثرون ({len(lv)} صفاً):")
        for e in lv:
            c = e["calc"]
            rep.line(f"          صف {e['row']:>2} {e['name']:<32} "
                     f"مرضية={c['sick_h']:>5.1f}س ⇒ {c['sick_pay']:>7.2f}  "
                     f"سنوية={c['ann_h']:>7.2f}س ⇒ {c['ann_pay']:>7.2f}  "
                     f"(بمقام {denom} كانت ستكون "
                     f"{c['sick_h']/denom*e['salary']:.2f} و "
                     f"{c['ann_h']/denom*e['salary']:.2f})")

    # (5) مراجع منزاحة في Annual/Sick
    rep.line("")
    drift = [o for o in overrides if o[3] == "مرجع منزاح"]
    rep.line(f"    • مراجع منزاحة في شيتَي Annual/Sick: {len(drift)} خلية في صفوف "
             f"موظفين أحياء تقرأ رصيد الصف *التالي* أو *السابق* بدل صفها.")
    for o in drift:
        rep.line(f"        صف {o[0]:>2} {o[1]:<32} {o[2]:<12} {o[4]}")
    if drift:
        rep.line("      ⇒ لا تؤثر على الرواتب المصروفة هذا الشهر (الكشف يقرأ AI للمرضية "
                 "وAL للسنوية، وقيمها صحيحة حيث فُحصت)، لكنها تُفسد **الرصيد المعروض** "
                 "الذي يُرحَّل للشهر القادم — الخطأ يظهر الشهر التالي لا هذا الشهر.")

    # (6) صف الإجمالي
    rep.line("")
    rep.line("    • صف الإجمالي (86): لا فلتر نشط، والصفوف المخفية (17–25 أنماط غير "
             "مستعملة، 67–85 قالب فارغ) كلها أصفار ⇒ **الإجماليات صحيحة وتمثّل الكشف "
             "كله** — بعكس كشف JPMC حيث أخفى الفلتر 15 صفاً من 27.")
    rep.line("      لكن ثلاث خلايا في الصف نفسه معطوبة:")
    ba86 = flat(Sf.cell(TOTALS_ROW, C_ALLOWP).value)
    bf86 = flat(Sf.cell(TOTALS_ROW, C_SICKPAY).value)
    rep.line(f"        1) BA86 (Σ البدلات) = {ba86}")
    rep.line("           خطأ #DIV/0! مكتوب **كثابت** في الوسيط الأول لـ IFERROR، فالدالة "
             "تُخطئ دائماً وترجّع الوسيط الثاني. تعمل بالصدفة لأن كل البدلات أصفار.")
    rep.line(f"        2) BF86 (Σ بدل المرضية) = {bf86}")
    rep.line("           ليست SUBTOTAL أصلاً: معادلة الصف الواحد مطبَّقة على صف الإجمالي، "
             "وفيها **قسمة على 3 لا وجود لها في معادلة الصفوف**. مدخلاتها (BE86، C86) "
             "خاليتان ⇒ صفر دائماً، فمجموع بدل المرضية لا يظهر أبداً.")
    missing_tot = [col_letter(c) for c in (C_PHPAY, C_SICKH, C_ANNH)
                   if Sf.cell(TOTALS_ROW, c).value is None]
    rep.line(f"        3) أعمدة بلا خلية إجمالي إطلاقاً: {'، '.join(missing_tot)} "
             f"(بدل العطلة الرسمية، ساعات المرضية، ساعات السنوية).")
    rep.line(f"      • وقيد التطابق في BQ90 — SUM(BQ88:BQ89) = COUNT(A27:A85) — "
             f"**قيمته False**: عدّاد القنوات يغطي {n_chan} صفاً ذا قناة، بينما "
             f"COUNT(A27:A85) يعدّ {count_a} رقماً لأن صفوف القالب الفارغة 67–85 مرقّمة. "
             f"قيد سلامة مكتوب في الشيت ونتيجته خطأ دائماً ولا أحد يقرأه.")

    # (7) القنوات
    rep.line("")
    banks = Counter(e["bank"] for e in employees)
    rep.line(f"    • قنوات الصرف: {dict(banks)}")
    rep.line(f"      ملخص أسفل الكشف يجمع «نقدي» بـ SUMIF ويعتبر كل ما عداه «بنك» — "
             f"{n_cash} نقدي و{n_chan - n_cash} بنكاً، بسبعة بنوك مختلفة مكتوبة نصّاً "
             f"حرّاً في العمود BU (منها «بنك العربي» و«البنك العربي» — تهجئتان لبنك واحد).")
    for sname, rows, unmatched, diffs, skipped in channel_reports:
        rep.line(f"      • شيت «{sname}»: {rows} صفاً منسوخة بالقيم (بلا أي معادلة)، "
                 f"{'مطابقة تماماً للكشف الحيّ' if diffs == 0 else f'فيها {diffs} خلية مختلفة'}.")
        if skipped:
            rep.line(f"          ⚠ أعمدة لم تُنسخ إطلاقاً (فارغة في كل الصفوف): "
                     + "، ".join(f"{col_letter(c)} «{txt(S.cell(26, c).value).strip()}»"
                                 for c in skipped))
        for r, msg in unmatched:
            rep.line(f"          ⚠ صف {r}: {msg}")
    rep.line("      ⇒ الشيتان لقطتان جامدتان للكشف مقسومتان بالقناة. مطابقتهما اليوم لا "
             "تضمن شيئاً غداً: أي تعديل على SALARY بعد نسخهما لن ينتقل إليهما، ولا يوجد "
             "في الملف ما يكشف الانحراف.")

    # (8) Roster
    if RO:
        rep.line("")
        ok_n = sum(1 for _, s, _ in roster_report if s is True)
        bad = [(c, x) for c, s, x in roster_report if s is False]
        rep.line(f"    • ✓ تقويم النوبات Roster (2026-01-01 → 2027-02-07، "
                 f"{RO.max_column} عموداً) يطابق كتلة الأنماط في SALARY لتموز 2026 في "
                 f"{ok_n} أنماط من {len(roster_report)}.")
        for c, x in bad:
            rep.line(f"        ✗ النمط {c} لا يطابق")
        rep.line(f"      الأنماط غير الممثَّلة في Roster: {'، '.join(roster_missing)} — "
                 f"وهي أنماط غير نوبية (شهري/مقطوع/ناجح/طاعي) تُعرَّف داخل الكشف فقط.")
        rep.line("      وهذا يغلق المشكلة رقم [4] من كشف JPMC (نمط مسنَد لا يطابق جدول "
                 "المناوبات): هنا مصدر النمط واحد ومطابق.")

    # (9) قواعد مؤكَّدة عبر الكشوف الثلاثة
    rep.line("")
    rep.line("    • قواعد تأكَّدت للمرة الثالثة:")
    rep.line("        – التصنيف اليومي واحد في كل الكشوف: أساسي = MIN(الفعلي، الروستر)، "
             "إضافي = الفائض، يوم بلا روستر وعمل فيه ⇒ «عمل يوم راحة»، PH ⇒ عيد.")
    fri_rows = [e for e in employees if e["calc"]["fri"]]
    fri_desc = "، ".join("{} ({}، {:g} ساعة)".format(e["name"], e["dtype"], e["calc"]["fri"])
                         for e in fri_rows)
    fri_count_txt = "صف واحد" if len(fri_rows) == 1 else f"{len(fri_rows)} صفوف"
    only_monthly = "، وهو الصف الشهري الوحيد" if len(fri_rows) == 1 else ""
    rep.line(f"        – «اليومي ما إله جمعة»: نسبة الجمعة > 0 في {fri_count_txt} "
             f"فقط{only_monthly} ({fri_desc}) — وكل صفوف الشفتات واليوميات صفر.")
    rep.line("        – صافي البنك = TRUNC(الصافي، 2): قصّ لا تقريب.")
    rep.line("        – لا PH في تموز 2026 ⇒ فرع «العطلة الرسمية» ميت في الكشوف الثلاثة.")
    rep.line("")

    # ---------------------------------------------- فحوصات سلامة إضافية
    rep.line("─" * 84)
    rep.line("[5] فحوصات سلامة إضافية")
    dup = [n for n, c in Counter(e["name"] for e in employees).items() if c > 1]
    if dup:
        rep.line(f"    ✗ أسماء مكررة نصياً في SALARY: {dup} — تكسر INDEX/MATCH بالاسم "
                 f"في «الدوام» (يلتقط أول صف مطابق فقط).")
    else:
        rep.line("    ✓ لا تكرار في أسماء SALARY (شرط صحة INDEX/MATCH بالاسم في «الدوام»).")
    nums = [e["num"] for e in employees if is_num(e["num"])]
    gaps = [n for n in range(1, int(max(nums)) + 1) if n not in nums] if nums else []
    if gaps:
        rep.line(f"    ⚠ فجوات في الترقيم A: {gaps} — الترقيم يصل {int(max(nums))} "
                 f"لـ{len(employees)} موظفاً (موظف محذوف بقي رقمه شاغراً).")
    companies = Counter(txt(S.cell(r, C_COMPANY).value) for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1))
    rep.line(f"    اسم الشركة في الصفوف الحية: {dict(companies)}")
    depts = Counter(txt(S.cell(r, C_DEPT).value) for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1))
    rep.line(f"    الأقسام: {dict(depts)}")
    norefno = [e["row"] for e in employees if S.cell(e["row"], C_REFNO).value in (None, 0)]
    if norefno:
        rep.line(f"    ⚠ «الرقم المرجعي» BX فارغ في {len(norefno)} صفاً من {len(employees)} "
                 f"— الربط بشيت السلف يتم بموضع الصف لا بمفتاح.")
    # خلايا سائبة أسفل الكشف
    stray = []
    for r in range(TOTALS_ROW + 5, S.max_row + 1):
        for c in range(1, SAL_LAST_COL + 1):
            v, f = S.cell(r, c).value, Sf.cell(r, c).value
            if v is not None or f is not None:
                stray.append((r, col_letter(c), v, flat(f) if isinstance(f, str) and f.startswith("=") else None))
    if stray:
        rep.line(f"    ⚠ خلايا سائبة أسفل الكشف (صف {TOTALS_ROW+5} وما بعده): "
                 f"{len(stray)} خلية — بقايا مسوّدات وحسابات جانبية داخل ورقة الرواتب:")
        for r, cl, v, f in stray:
            if f:
                rep.line(f"        {cl}{r} = {v!r}  ← {f}")
        chans = Counter(txt(S.cell(r, C_BANK).value) for r, cl, v, f in stray if cl == "BU")
        if chans:
            rep.line(f"        (وكتلة أسماء/آيبان/بنوك مكرَّرة لموظفين موجودين أصلاً "
                     f"في الكشف: {sum(chans.values())} صفاً)")
    rep.line("")

    # ------------------------------------------------------------- الخلاصة
    rep.line("=" * 84)
    if rep.failed:
        rep.line(f"الخلاصة: ✗ يوجد {len(rep.failed)} فرقاً من أصل {rep.checked} "
                 f"خلية مفحوصة — راجع القسم [1].")
    else:
        rep.line(f"الخلاصة: ✓ تطابق تام — أعيد حساب الكشف كاملاً من المدخلات الخام "
                 f"وطابق الملف في كل الخلايا المفحوصة ({rep.checked} خلية) لكل الموظفين "
                 f"({len(employees)} صفاً) عبر عشرة شيتات، مع {len(overrides)} تجاوزاً "
                 f"موثّقاً في القسم [3].")
    rep.line("=" * 84)

    out = "\n".join(rep.lines)
    print(out)
    rpt_path = os.path.join(script_dir, "Phosphate_Salary_7_2026 — تقرير التحقق.txt")
    try:
        with open(rpt_path, "w", encoding="utf-8") as fh:
            fh.write(out + "\n")
        print(f"\n(حُفظ التقرير في: {rpt_path})")
    except OSError:
        pass
    sys.exit(1 if rep.failed else 0)


if __name__ == "__main__":
    main()
