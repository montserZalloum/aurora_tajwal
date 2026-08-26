#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: JPMC & Shadeeh Salary_7_2026.xlsx
=======================================================
ثاني سكربت في سلسلة «سكربت لكل شيت» (الأول: Cementra Other Salary_7_2026).
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (أنماط الروستر + ساعات كل موظف
يوماً بيوم + الخلايا اليدوية) ثم يقارن الناتج بكل خلية محسوبة في الملف:

  SALARY  : مجموع الساعات، المطلوب، الأساسي/الإضافي/الراحة/العيد (ساعات)،
            نسبة الجمعة، الاستمرار، الراتب الأساسي، بدلات الإضافي والعطلة
            والراحة، البدلات، مرضية/سنوية، المستحق، الضمان، السلف،
            الاستقطاعات، الصافي، صافي البنك، أيام الدوام، صف الإجمالي وملخص
            قنوات الصرف.
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph)
            خلية خلية لكل يوم ولكل موظف + مجاميعها + مرآة الساعات والروستر
            + 37 عمود مرآة لأعمدة SALARY.
  Friday  : كتلة الأنماط + صفوف الموظفين (نسخة الساعات، أيام النمط، مجموع
            الأسابيع F1..F6 + عيد).

الفرق الجوهري عن كشف سمنترا: هذا الكشف يخلط نوعَي دوام في ملف واحد —
19 صف «يوميات» و8 صفوف «شهري» — فيفعّل فرعَي معادلة الراتب الأساسي معاً،
ويفعّل شيت Friday فعلياً (نسبة الجمعة > 0 للشهريين فقط).

القواعد المكتشفة المطبقة هنا:
  * التصنيف اليومي (شيت «الدوام»، مطابق لسمنترا): أساسي = MIN(الفعلي، روستر
    اليوم) في يوم عمل عادي؛ إضافي = MAX(الفعلي − الروستر، 0)؛ يوم روستره
    فارغ وعمل فيه ⇒ كل ساعاته «عمل يوم راحة» (Over_2)؛ يوم PH ⇒ «عيد»
    (Over-ph). لا PH في تموز 2026.
  * الراتب الأساسي (AV) ثلاثة فروع:
      شهري  : (الراتب ÷ (8×31)) × (ساعات الأساسي + نسبة الجمعة)
      يوميات: (ساعات الأساسي ÷ 8) × 14 دينار   ← يومية مسطّحة 14 د/8 ساعات
      غير ذلك (شفتات): ساعات الأساسي × (الراتب ÷ ساعات النمط المطلوبة)
  * بدل الإضافي (AW): شهري/شفتات ⇒ ساعات × (الراتب ÷ 248) × 1.25،
    يوميات ⇒ الساعات نفسها بالدينار (1 د/ساعة).
  * بدل العطلة الرسمية (AX): ساعات العيد × (الراتب ÷ 248) × 1.5 — لكل الأنواع.
  * بدل عمل يوم الراحة (AY): شهري ⇒ ×1.5، شفتات ⇒ ×1.25، يوميات ⇒ 1 د/ساعة.
  * البدلات (BA) تقسّط بأيام «الأساسي > 0» فقط: البدل × أيام الأساسي ÷ أيام النمط.
  * الضمان (BK) معادلة حية: IF(أيام الدوام > 16؛ الراتب × 7.5%؛ 0) — لكنها
    محذوفة من 12 صفاً ومستبدلة بقيمة يدوية في صف واحد (انظر القسم [4]).
  * سلف الشهر (BL): VLOOKUP بالرقم المرجعي في شيت «سلف» — حيّة هنا (بعكس
    سمنترا) مع 6 صفوف أُدخلت يدوياً فوق المعادلة.
  * الخصومات (BN): VLOOKUP إلى مرجع مكسور #REF! ⇒ IFERROR ⇒ صفر دائماً.
  * مرضية/سنوية: الساعات ÷ (8×31) × الراتب ÷ 3 (قاعدة «القسمة على 3»).
  * صافي البنك = TRUNC(الصافي، 2).

منهج التعامل مع التجاوزات: كل خلية في الأعمدة المحسوبة تُصنَّف أولاً — معادلة
قياسية / معادلة مختلفة / قيمة يدوية / خلية محذوفة — ثم:
  • المعادلة القياسية ⇒ تُفحص مقابل القيمة المعاد حسابها (فحص صارم).
  • غير ذلك ⇒ يُسجَّل كتجاوز في القسم [3] وتُعتمد قيمة الشيت في ما بعدها،
    كي تبقى بقية السلسلة الحسابية مفحوصة بدل أن تنهار كلها بفرق واحد.

الاستعمال:
  python3 "JPMC & Shadeeh Salary_7_2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بنفس اسم السكربت بجانبه)

المخرجات: تقرير على الشاشة + ملف «JPMC & Shadeeh Salary_7_2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, re, math
from collections import Counter, defaultdict

try:
    import openpyxl
    from openpyxl.utils import get_column_letter as col_letter
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl --break-system-packages")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
DAYS            = 31                 # تموز 2026 (يطابق SALARY!A3)
DAY0            = 6                  # SALARY: عمود اليوم الأول (F)
EMP_FIRST_ROW   = 28                 # أول صف موظف في SALARY
EMP_LAST_ROW    = 54                 # آخر صف موظف حي
PATTERN_ROWS    = range(4, 27)       # كتلة الأنماط أعلى SALARY
TOTALS_ROW      = 88                 # صف الإجمالي (SUBTOTAL على 28:87)
TEMPLATE_LAST   = 87                 # آخر صف يدخل في الإجماليات
DAWAM_ROW_OFF   = -26                # صف الموظف في «الدوام» = صفه في SALARY − 26
FRIDAY_ROW_OFF  = -1                 # صفه في Friday = صفه في SALARY − 1
REF_FIRST, REF_LAST = 92, 118        # جدول المرجع أسفل الكشف (مصدر XLOOKUP)
EPS             = 1e-9               # سماحية المقارنة العددية

# أعمدة SALARY (بالفهرس الرقمي)
C_NUM, C_NAME, C_SALARY, C_ALLOW, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DEPT, C_WORK, C_DTYPE = 45, 46, 47
C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_BONUS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56, 57
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY, C_GROSS = 58, 59, 60, 61, 62
C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM = 63, 64, 65, 66, 67, 68, 69
C_SWIFT, C_IBAN, C_ENGNAME, C_NETBANK, C_BANK, C_NAME2, C_COMPANY = 70, 71, 72, 73, 74, 75, 76
C_REFNO, C_SYS, C_ATTDAYS = 77, 78, 79

# أعمدة «الدوام»: بداية كل كتلة يومية (31 عموداً) وعمود مجموعها
DW_NAME, DW_TYPE = 2, 3
DW_ORIG0, DW_ORIG_SUM   = 4,   35    # D..AH  + AI  (الفعلي المنسوخ)
DW_BASIC0, DW_BASIC_SUM = 37,  68    # AK..BO + BP  (Basic)
DW_OT0, DW_OT_SUM       = 70,  101   # BR..CV + CW  (Over_1)
DW_REST0, DW_REST_SUM   = 103, 134   # CY..EC + ED  (Over_2 — عمل يوم الراحة)
DW_PH0, DW_PH_SUM       = 136, 167   # EF..FJ + FK  (Over-ph)
DW_ROST0, DW_ROST_SUM   = 169, 200   # FM..GQ + GR  (روستر الموظف)
# كتلة المرآة: الدوام GT..ID تعكس SALARY C،D ثم AS..CA بالترتيب
DW_MIRROR = [(202, C_SALARY), (203, C_ALLOW)] + [(204 + k, C_DEPT + k) for k in range(35)]

# أعمدة Friday
FR_NAME, FR_ALLOW, FR_PATDAYS, FR_TYPE, FR_DAY0 = 2, 3, 4, 5, 6
FR_PAT_SUM = 37                      # AK في كتلة الأنماط = COUNTIF(F:AJ,">0")
FR_W0, FR_W5, FR_SUM, FR_SUM_EID, FR_EID, FR_DTYPE = 40, 45, 46, 47, 48, 49
FR_PAT_FIRST, FR_PAT_LAST = 3, 25    # كتلة الأنماط في Friday (تقابل SALARY 4..26)

# ---------------------------------------------------------------- تجاوزات موثّقة
# صفوف تحمل معادلة غير قياسية في عمود محسوب، أعيد تنفيذ معادلتها كما هي:
#   AV31 = (20/11) × مجموع الساعات  ← اتفاق «20 ديناراً لليوم» على يوم 11 ساعة،
#          بدل قاعدة اليوميات (الأساسي÷8×14). يشمل كل الساعات لا الأساسي فقط.
BASEPAY_ALT_ROWS = {31: ("=(20/11)*AK@", lambda e: (20.0 / 11.0) * e["tot"])}
#   BI32 يستخدم مقام (8×30)=240 بدل (8×31)=248 — بقية أعمدة الصف على 248.
ANNPAY_DENOM_ALT = {32: 8 * 30}


def num(v):
    """قيمة الخلية كرقم بمنطق إكسل: الفراغ = 0، النص غير الرقمي = 0."""
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    return 0.0


def trunc2(x):
    """TRUNC(x, 2) كما في إكسل (قصّ نحو الصفر) مع تحصين ضد أخطاء الفاصلة."""
    return math.trunc(round(x * 100, 6)) / 100


def norm_name(s):
    """توحيد الاسم للمطابقة الاسترشادية: إسقاط لاحقة التمييز الرقمية والفراغات."""
    if s is None:
        return ""
    s = str(s).strip()
    while s and s[-1] in "0123456789":
        s = s[:-1].rstrip()
    return " ".join(s.split())


def name_tokens(s):
    """تفكيك الاسم لمقاطع موحدة الإملاء (ة→ه، أإآ→ا، دمج «عبد» بما يليه)."""
    s = norm_name(s)
    trans = str.maketrans({"ة": "ه", "أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي"})
    toks, merged = s.translate(trans).split(), []
    i = 0
    while i < len(toks):
        if toks[i] == "عبد" and i + 1 < len(toks):
            merged.append(toks[i] + toks[i + 1]); i += 2
        else:
            merged.append(toks[i]); i += 1
    return merged


def tok_eq(a, b):
    """تساوي مقطعين: نصاً، أو كأحرف مرتبة (يلتقط قلب الحروف: الشبرواي/الشباروي)."""
    return a == b or sorted(a) == sorted(b)


def same_person(n1, n2, min_common=3):
    """مطابقة استرشادية بعدد المقاطع المشتركة (أسماء الروستر ناقصة/مختلفة الإملاء)."""
    t1, t2 = name_tokens(n1), name_tokens(n2)
    if not t1 or not t2:
        return False
    pool, common = list(t2), 0
    for t in t1:
        for i, p in enumerate(pool):
            if tok_eq(t, p):
                del pool[i]; common += 1
                break
    return common >= min(min_common, len(t1), len(t2))


# مرجع خلية نسبي: أحرف عمود ثم رقم صف، بشرط ألا يسبقه $ (تثبيت) ولا حرف/رقم آخر.
# يسمح بما يسبقه «!» كي تُلتقط المراجع عبر الشيتات مثل الدوام!BP3 وFriday!AU27.
_REF_RE = re.compile(r"(?<![A-Z0-9$])([A-Z]{1,3})(\d+)(?![\d(])")


def norm_formula(f, row):
    """توحيد نص المعادلة لمقارنة أشكال العمود الواحد بين الصفوف.

    تُستبدل أرقام الصفوف *النسبية* في مراجع الخلايا غير المثبَّتة بـ $:
      رقم صف الخلية نفسها      ⇒ @
      صفه المقابل في «الدوام»  ⇒ @D   (= الصف − 26)
      صفه المقابل في Friday    ⇒ @F   (= الصف − 1)
    فتتطابق مثلاً =الدوام!BP2 في الصف 28 مع =الدوام!BP3 في الصف 29، بينما
    تبقى الثوابت العددية (مثل 33 في VLOOKUP) والمراجع المثبَّتة ($B$92) كما هي.
    """
    if not isinstance(f, str) or not f.startswith("="):
        return None
    rel = {row: "@", row + DAWAM_ROW_OFF: "@D", row + FRIDAY_ROW_OFF: "@F"}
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
            ok = (sheet_val if sheet_val is not None else "") == (calc_val if calc_val is not None else "")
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
    default_path = os.path.join(script_dir, "JPMC & Shadeeh Salary_7_2026.xlsx")
    path = sys.argv[1] if len(sys.argv) > 1 else default_path
    if not os.path.exists(path):
        sys.exit(f"لم يُعثر على الملف: {path}")

    import warnings
    warnings.filterwarnings("ignore")
    wb  = openpyxl.load_workbook(path, data_only=True)    # القيم المحسوبة
    wbf = openpyxl.load_workbook(path, data_only=False)   # نصوص المعادلات
    S,  DW,  FR  = wb["SALARY"],  wb["الدوام"],  wb["Friday"]
    Sf, DWf, FRf = wbf["SALARY"], wbf["الدوام"], wbf["Friday"]
    SK = wb["Sick"] if "Sick" in wb.sheetnames else None
    AD = wb["سلف"] if "سلف" in wb.sheetnames else None
    RO = wb["Roster"] if "Roster" in wb.sheetnames else None
    LEGACY = [n for n in wb.sheetnames if n.startswith("Sheet1")]

    days_in_month = int(num(S.cell(3, 1).value)) or DAYS
    denom = 8 * days_in_month          # مقام الشهري والمرضية/السنوية = 248

    # ------------------------------------------- الشكل القياسي لكل عمود محسوب
    # (الشكل الأكثر تكراراً بين صفوف الموظفين — أي انحراف عنه يُسجَّل كتجاوز)
    std_form = {}
    for c in range(1, C_ATTDAYS + 1):
        forms = Counter()
        for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1):
            nf = norm_formula(Sf.cell(r, c).value, r)
            if nf:
                forms[nf] += 1
        if forms:
            std_form[c] = forms.most_common(1)[0][0]

    def classify(r, c):
        """تصنيف خلية: ('formula'|'alt'|'manual'|'deleted', القيمة)."""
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
            "req_days": sum(1 for v in day_vals if isinstance(v, (int, float))),
            "off_days": [d + 1 for d, v in enumerate(day_vals)
                         if not isinstance(v, (int, float))],
        }

    # ------------------------------------------------- شيتات الإسناد الجانبية
    sick_by_name = defaultdict(float)      # SUMIF(Sick!B, name, Sick!C)
    if SK:
        for r in range(2, SK.max_row + 1):
            nm = SK.cell(r, 2).value
            if nm:
                sick_by_name[str(nm)] += num(SK.cell(r, 3).value)

    adv_by_id, adv_list = {}, []           # سلف: VLOOKUP بالرقم الوظيفي
    if AD:
        for r in range(2, AD.max_row + 1):
            eid, nm = AD.cell(r, 1).value, AD.cell(r, 2).value
            amt, rem = num(AD.cell(r, 3).value), num(AD.cell(r, 4).value)
            if eid is None and nm is None:
                continue
            if eid is not None and eid not in adv_by_id:
                adv_by_id[eid] = amt
            adv_list.append((eid, str(nm).strip() if nm else "", amt, rem))

    # جدول المرجع أسفل الكشف: الاسم → (الراتب، البدل، النمط، الضمان، القناة)
    refmap = {}
    for r in range(REF_FIRST, REF_LAST + 1):
        nm = S.cell(r, 2).value
        if not nm:
            continue
        refmap[str(nm)] = {
            "row": r, "salary": S.cell(r, 3).value, "allow": S.cell(r, 4).value,
            "type": S.cell(r, 5).value, "ssc": S.cell(r, 6).value,
            "iban": S.cell(r, 7).value, "eng": S.cell(r, 8).value,
            "prev_net": S.cell(r, 9).value, "channel": S.cell(r, 10).value,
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
            "salary": num(S.cell(r, C_SALARY).value),
            "allow": num(S.cell(r, C_ALLOW).value),
            "type": str(S.cell(r, C_TYPE).value or ""),
            "dtype": str(S.cell(r, C_DTYPE).value or ""),   # يوميات/شهري/شفتات
            "daily": [S.cell(r, DAY0 + d).value for d in range(days_in_month)],
            # مدخلات يدوية بحتة (لا معادلات في هذه الأعمدة أصلاً)
            "pers_allow": num(S.cell(r, C_ALLOWPERS).value),
            "bonus": num(S.cell(r, C_BONUS).value),
            "diff": num(S.cell(r, C_DIFF).value),
            "ann_hours": num(S.cell(r, C_ANNH).value),
            "adv_old": num(S.cell(r, C_ADVOLD).value),
            "adv_rem": num(S.cell(r, C_ADVREM).value),
            "refno": S.cell(r, C_REFNO).value,
            "bank": S.cell(r, C_BANK).value,
        })

    rep = Reporter()
    overrides = []      # (صف، الاسم، العمود، النوع، الوصف)

    def note_override(e, col_label, kind, detail):
        overrides.append((e["row"], e["name"], col_label, kind, detail))

    rep.line("=" * 78)
    rep.line("تقرير التحقق — JPMC & Shadeeh Salary_7_2026.xlsx")
    rep.line("=" * 78)
    rep.line(f"الملف: {path}")
    rep.line(f"الشهر: 7/2026 — {days_in_month} يوماً (مقام الشهري/الإجازات = {denom})")
    dt_mix = Counter(e["dtype"] for e in employees)
    rep.line(f"عدد صفوف الموظفين: {len(employees)} — أنظمة الدوام: {dict(dt_mix)}")
    pat_desc = "، ".join(
        f"{k}: {v['req_days']} يوم/{v['req_hours']:g} ساعة" for k, v in patterns.items())
    rep.line(f"الأنماط المعرفة: {pat_desc}")
    rep.line("")

    # ================================================== [أ] كتلة الأنماط نفسها
    for code, p in patterns.items():
        r = p["row"]
        w = f"SALARY!صف{r} (نمط {code})"
        rep.check(w, "B = E (رمز النمط)", S.cell(r, 2).value, code, kind="text")
        rep.check(w, "C = عدد أيام النمط", S.cell(r, 3).value, p["req_days"])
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
        req        = pat["req_hours"] if pat else 0.0
        pat_days   = pat["req_days"] if pat else 0
        att_days   = sum(1 for v in e["daily"] if isinstance(v, (int, float)))
        basic_days = sum(1 for b in basic if b > 0)
        e["tot"] = tot_hours

        w = f"SALARY!صف{r} ({e['name']})"
        rep.check(w, "مجموع الساعات AK", S.cell(r, C_TOTAL).value, tot_hours)
        rep.check(w, "المطلوب AL", S.cell(r, C_REQ).value, req)

        # --- أعمدة الساعات المنقولة من «الدوام» (AM/AN/AO/AQ) --------------
        # حيث المعادلة قائمة نفحصها؛ وحيث حُذفت أو أُدخلت يدوياً نسجّلها تجاوزاً
        # ونعتمد قيمة الشيت كي تبقى بقية السلسلة مفحوصة.
        eff = {}
        for col, label, calc_v in ((C_BASIC, "الأساسي AM", tot_basic),
                                   (C_OT, "إضافي AN", tot_over1),
                                   (C_EID, "عيد AO", tot_overph),
                                   (C_REST, "عمل يوم الراحة AQ", tot_over2)):
            kind, v, _ = classify(r, col)
            if kind == "formula":
                rep.check(w, label + " (مرآة الدوام)", v, calc_v)
                eff[col] = calc_v
            elif kind == "deleted":
                eff[col] = 0.0
                if abs(calc_v) > EPS:
                    note_override(e, label, KIND_AR[kind],
                                  f"الدوام يحسب {calc_v:g} ساعة ولا خلية تنقلها ⇒ 0")
            else:
                eff[col] = num(v)
                note_override(e, label, KIND_AR[kind],
                              f"الشيت={num(v):g} بينما الدوام={calc_v:g}")

        eff_basic, eff_ot = eff[C_BASIC], eff[C_OT]
        eff_ph, eff_rest = eff[C_EID], eff[C_REST]

        # --- نسبة الجمعة (من Friday: F1..F6 + عيد — مدخلات يدوية) ---------
        fr_row = r + FRIDAY_ROW_OFF
        fr_weeks = [num(FR.cell(fr_row, c).value) for c in range(FR_W0, FR_W5 + 1)]
        fr_eid   = num(FR.cell(fr_row, FR_EID).value)
        fri_calc = sum(fr_weeks) + fr_eid
        rep.check(w, "نسبة الجمعة AP (مرآة Friday)", S.cell(r, C_FRI).value, fri_calc)

        cont = abs((eff_basic + eff_ot + eff_rest + eff_ph) - tot_hours) <= EPS
        rep.check(w, "الاستمرار AR", S.cell(r, C_CONT).value, cont, kind="bool")

        # --- معادلات الدفع -----------------------------------------------
        sal, dt = e["salary"], e["dtype"]

        # الراتب الأساسي AV (ثلاثة فروع + تجاوز موثّق)
        kind_av, v_av, nf_av = classify(r, C_BASEPAY)
        if dt == "شهري":
            base_pay = (sal / denom) * (eff_basic + fri_calc)
        elif dt == "يوميات":
            base_pay = (eff_basic / 8.0) * 14.0
        else:                                   # شفتات وأي نوع آخر
            base_pay = eff_basic * (sal / req) if req else 0.0
        if kind_av == "formula":
            rep.check(w, "الراتب الأساسي AV", v_av, base_pay)
        elif kind_av == "alt" and r in BASEPAY_ALT_ROWS:
            shape, fn = BASEPAY_ALT_ROWS[r]
            alt = fn(e)
            rep.check(w, f"الراتب الأساسي AV (معادلة خاصة {shape})", v_av, alt)
            note_override(e, "الراتب الأساسي AV", "معادلة خاصة",
                          f"{shape} ⇒ {alt:.2f} بدل قاعدة {dt} ⇒ {base_pay:.2f}")
            base_pay = alt
        else:
            note_override(e, "الراتب الأساسي AV", KIND_AR[kind_av],
                          f"الشيت={num(v_av):.2f} بينما قاعدة «{dt}» تعطي {base_pay:.2f}")
            base_pay = num(v_av)

        # بدل الإضافي AW / العطلة الرسمية AX / عمل يوم الراحة AY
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

        ot_rule   = eff_ot * (sal / denom) * 1.25 if dt in ("شهري", "شفتات") else eff_ot
        ph_rule   = eff_ph * (sal / denom * 1.5)
        rest_rule = (eff_rest * (sal / denom * 1.5) if dt == "شهري"
                     else eff_rest * (sal / denom * 1.25) if dt == "شفتات"
                     else eff_rest)
        ot_pay   = pay_col(C_OTPAY,   "بدل إضافي AW",        ot_rule)
        ph_pay   = pay_col(C_PHPAY,   "بدل العطلة الرسمية AX", ph_rule)
        rest_pay = pay_col(C_RESTPAY, "بدل عمل يوم الراحة AY", rest_rule)
        ot_sum = ot_pay + rest_pay + ph_pay
        rep.check(w, "مجموع الإضافي AZ", S.cell(r, C_OTSUM).value, ot_sum)

        # البدلات BA: أيام الأساسي ÷ أيام النمط × البدل
        allow_p = (basic_days / pat_days * e["allow"]) if pat_days else 0.0
        allow_p = pay_col(C_ALLOWP, "البدلات BA", allow_p)
        allow_sum = allow_p + e["pers_allow"] + e["bonus"]
        rep.check(w, "مجموع البدلات BD", S.cell(r, C_ALLOWSUM).value, allow_sum)

        # مرضية / سنوية
        sick_h   = sick_by_name.get(e["name"], 0.0)
        rep.check(w, "ساعات مرضية BF", S.cell(r, C_SICKH).value, sick_h)
        sick_pay = sick_h / denom * sal / 3
        rep.check(w, "بدل مرضية BG", S.cell(r, C_SICKPAY).value, sick_pay)
        ann_denom = ANNPAY_DENOM_ALT.get(r, denom)
        ann_pay = e["ann_hours"] / ann_denom * sal / 3
        kind_bi, v_bi, _ = classify(r, C_ANNPAY)
        rep.check(w, f"بدل سنوية BI (مقام {ann_denom})", v_bi, ann_pay)
        if r in ANNPAY_DENOM_ALT and abs(e["ann_hours"]) > EPS:
            note_override(e, "بدل سنوية BI", "مقام مختلف",
                          f"المقام {ann_denom} بدل {denom} ⇒ {ann_pay:.2f} "
                          f"بدل {e['ann_hours']/denom*sal/3:.2f}")

        gross = base_pay + ot_sum + allow_sum + e["diff"] + sick_pay + ann_pay
        rep.check(w, "مجموع المستحق BJ", S.cell(r, C_GROSS).value, gross)

        # الضمان BK: معادلة العتبة، أو محذوفة، أو يدوية
        ssc_rule = sal * 0.075 if att_days > 16 else 0.0
        kind_bk, v_bk, _ = classify(r, C_SSC)
        if kind_bk == "formula":
            rep.check(w, "الضمان BK", v_bk, ssc_rule)
            ssc = ssc_rule
        elif kind_bk == "deleted":
            ssc = 0.0
            if ssc_rule > EPS:
                note_override(e, "الضمان BK", "خلية محذوفة",
                              f"المعادلة تعطي {ssc_rule:g} (أيام={att_days}) ولا خلية ⇒ 0")
        else:
            ssc = num(v_bk)
            note_override(e, "الضمان BK", "قيمة يدوية",
                          f"الشيت={ssc:g} والمعادلة تعطي {ssc_rule:g} (أيام={att_days})")
        e["ssc"] = ssc

        # سلف الشهر BL: VLOOKUP بالرقم المرجعي أو قيمة يدوية
        adv_rule = adv_by_id.get(e["refno"], 0.0) if e["refno"] is not None else 0.0
        kind_bl, v_bl, _ = classify(r, C_ADV)
        if kind_bl == "formula":
            rep.check(w, "سلف BL (VLOOKUP بالرقم المرجعي)", v_bl, adv_rule)
            adv = adv_rule
        else:
            adv = num(v_bl)
            note_override(e, "سلف BL", KIND_AR[kind_bl],
                          f"الشيت={adv:g} وشيت «سلف» بالرقم {e['refno']}={adv_rule:g}")
        e["adv"] = adv

        # الخصومات BN: VLOOKUP إلى #REF! ⇒ IFERROR ⇒ صفر
        rep.check(w, "الخصومات BN (مرجع مكسور ⇒ 0)", S.cell(r, C_DED).value, 0.0)

        ded_sum = e["adv_old"] + adv + ssc + 0.0
        rep.check(w, "مجموع الاستقطاعات BO", S.cell(r, C_DEDSUM).value, ded_sum)
        net = gross - ded_sum
        rep.check(w, "صافي الراتب BP", S.cell(r, C_NET).value, net)
        net_bank = trunc2(net)
        rep.check(w, "صافي البنك BU", S.cell(r, C_NETBANK).value, net_bank)
        rep.check(w, "الاسم المكرر BW", S.cell(r, C_NAME2).value, e["name"], kind="text")
        rep.check(w, "نظام العمل BZ", S.cell(r, C_SYS).value, e["dtype"], kind="text")
        rep.check(w, "عدد أيام الدوام CA", S.cell(r, C_ATTDAYS).value, att_days)

        # --- أعمدة الراتب/البدل المسحوبة من جدول المرجع (XLOOKUP) ----------
        ref = refmap.get(e["name"])
        for col, key, label in ((C_SALARY, "salary", "الراتب C"),
                                (C_ALLOW, "allow", "البدل D"),
                                (C_TYPE, "type", "النمط E")):
            kind_x, v_x, _ = classify(r, col)
            if kind_x == "formula":
                exp = (ref or {}).get(key)
                exp = 0 if exp is None else exp
                rep.check(w, f"{label} (XLOOKUP)", v_x, exp,
                          kind="text" if key == "type" else "num")
            elif ref is not None and (ref.get(key) or 0) != (v_x or 0):
                note_override(e, label, KIND_AR[kind_x],
                              f"الكشف={v_x!r} وجدول المرجع={ref.get(key)!r}")

        e["calc"] = {
            "tot": tot_hours, "req": req, "basic": eff_basic, "over1": eff_ot,
            "overph": eff_ph, "fri": fri_calc, "over2": eff_rest, "cont": cont,
            "base_pay": base_pay, "ot_pay": ot_pay, "ph_pay": ph_pay,
            "rest_pay": rest_pay, "ot_sum": ot_sum, "allow_p": allow_p,
            "allow_sum": allow_sum, "sick_h": sick_h, "sick_pay": sick_pay,
            "ann_pay": ann_pay, "gross": gross, "ssc": ssc, "adv": adv,
            "ded_sum": ded_sum, "net": net, "net_bank": net_bank,
            "att_days": att_days, "basic_days": basic_days,
            "dw_basic": tot_basic, "dw_ot": tot_over1,
            "dw_rest": tot_over2, "dw_ph": tot_overph,
            "daily": (basic, over1, over2, overph), "actual": actual, "roster": roster,
        }

        # ============================================== المقارنة — الدوام
        dr = r + DAWAM_ROW_OFF
        wd = f"الدوام!صف{dr} ({e['name']})"
        rep.check(wd, "الاسم", DW.cell(dr, DW_NAME).value, e["name"], kind="text")
        rep.check(wd, "النمط", DW.cell(dr, DW_TYPE).value, e["type"], kind="text")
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
        rep.check(wd, "مجموع الروستر GR", DW.cell(dr, DW_ROST_SUM).value, req)
        # كتلة المرآة: 37 عموداً تعكس SALARY حرفياً (الخلية الفارغة تُقرأ صفراً)
        for dcol, scol in DW_MIRROR:
            sv = S.cell(r, scol).value
            mv = DW.cell(dr, dcol).value
            lbl = f"مرآة {col_letter(dcol)} ← SALARY!{col_letter(scol)}"
            if isinstance(sv, str):
                rep.check(wd, lbl, mv, sv, kind="text")
            else:
                rep.check(wd, lbl, mv, num(sv))

        # ============================================== المقارنة — Friday
        wf = f"Friday!صف{fr_row} ({e['name']})"
        rep.check(wf, "الاسم B", FR.cell(fr_row, FR_NAME).value, e["name"], kind="text")
        rep.check(wf, "البدل C (العنوان «راتب» مضلل)",
                  FR.cell(fr_row, FR_ALLOW).value, e["allow"])
        rep.check(wf, "النمط E", FR.cell(fr_row, FR_TYPE).value, e["type"], kind="text")
        rep.check(wf, "أيام النمط D", FR.cell(fr_row, FR_PATDAYS).value, pat_days)
        for d in range(days_in_month):
            rep.check(wf, f"نسخة ساعات يوم {d+1}",
                      FR.cell(fr_row, FR_DAY0 + d).value, actual[d])
        rep.check(wf, "مجموع الأسابيع AT", FR.cell(fr_row, FR_SUM).value, sum(fr_weeks))
        rep.check(wf, "نسبة الجمعة + عيد AU", FR.cell(fr_row, FR_SUM_EID).value, fri_calc)
        rep.check(wf, "نوع الدوام AW", FR.cell(fr_row, FR_DTYPE).value,
                  e["dtype"], kind="text")

    # ============================================ كتلة الأنماط في شيت Friday
    for code, p in patterns.items():
        fr = p["row"] + FRIDAY_ROW_OFF
        wp = f"Friday!صف{fr} (نمط {code})"
        rep.check(wp, "B = رمز النمط", FR.cell(fr, FR_NAME).value, code, kind="text")
        rep.check(wp, "C = رمز النمط", FR.cell(fr, FR_ALLOW).value, code, kind="text")
        rep.check(wp, "E = رمز النمط", FR.cell(fr, FR_TYPE).value, code, kind="text")
        rep.check(wp, "D = أيام النمط", FR.cell(fr, FR_PATDAYS).value, p["req_days"])
        rep.check(wp, "AK = أيام النمط", FR.cell(fr, FR_PAT_SUM).value, p["req_days"])
        for d in range(days_in_month):
            rv = p["roster"][d]
            rep.check(wp, f"نسخة روستر يوم {d+1}", FR.cell(fr, FR_DAY0 + d).value,
                      rv if rv != "PH" else "PH", kind="text" if rv == "PH" else "num")

    # ================================================== صف الإجمالي (صف 88)
    # تنبيه بنيوي: صف 88 يستعمل SUBTOTAL(9,…) وعلى الشيت فلتر نشط على عمود
    # BT (اسم الموظف بالإنجليزي). SUBTOTAL يتجاهل الصفوف التي يخفيها الفلتر،
    # فالإجماليات المعروضة تخص الصفوف الظاهرة فقط لا الكشف كله. أما C88 وD88
    # فمعادلتهما SUM عادية ⇒ تشمل الجميع. نتحقق من كل واحدة بمنطقها الصحيح.
    hidden_rows = {r for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1)
                   if Sf.row_dimensions[r].hidden}
    visible = [e for e in employees if e["row"] not in hidden_rows]

    wt = f"SALARY!صف{TOTALS_ROW} (الإجمالي)"
    def tot_calc(key, rows=None):
        return sum(e["calc"][key] for e in (rows if rows is not None else employees))
    rep.check(wt, "Σ الراتب C (SUM — كل الصفوف)", S.cell(TOTALS_ROW, C_SALARY).value,
              sum(e["salary"] for e in employees))
    rep.check(wt, "Σ البدل D (SUM — كل الصفوف)", S.cell(TOTALS_ROW, C_ALLOW).value,
              sum(e["allow"] for e in employees))
    for col, key, label in [
        (C_TOTAL, "tot", "Σ الساعات AK"), (C_REQ, "req", "Σ المطلوب AL"),
        (C_BASIC, "basic", "Σ الأساسي AM"), (C_OT, "over1", "Σ إضافي AN"),
        (C_EID, "overph", "Σ عيد AO"), (C_FRI, "fri", "Σ نسبة الجمعة AP"),
        (C_REST, "over2", "Σ راحة AQ"),
        (C_BASEPAY, "base_pay", "Σ الراتب الأساسي AV"),
        (C_OTPAY, "ot_pay", "Σ بدل الإضافي AW"),
        (C_PHPAY, "ph_pay", "Σ بدل العطلة AX"),
        (C_RESTPAY, "rest_pay", "Σ بدل الراحة AY"),
        (C_OTSUM, "ot_sum", "Σ مجموع الإضافي AZ"),
        (C_ALLOWP, "allow_p", "Σ البدلات BA"),
        (C_ALLOWSUM, "allow_sum", "Σ مجموع البدلات BD"),
        (C_SICKH, "sick_h", "Σ ساعات مرضية BF"),
        (C_SICKPAY, "sick_pay", "Σ بدل مرضية BG"),
        (C_ANNPAY, "ann_pay", "Σ بدل سنوية BI"),
        (C_GROSS, "gross", "Σ المستحق BJ"),
        (C_SSC, "ssc", "Σ الضمان BK"),
        (C_ADV, "adv", "Σ سلف BL"),
        (C_DEDSUM, "ded_sum", "Σ الاستقطاعات BO"),
        (C_NET, "net", "Σ الصافي BP"),
        (C_NETBANK, "net_bank", "Σ صافي البنك BU"),
    ]:
        rep.check(wt, label + " (SUBTOTAL — الظاهر فقط)",
                  S.cell(TOTALS_ROW, col).value, tot_calc(key, visible))
    for col, attr, label in [(C_ALLOWPERS, "pers_allow", "Σ البدلات الشخصية BB"),
                             (C_DIFF, "diff", "Σ فروقات BE"),
                             (C_ANNH, "ann_hours", "Σ ساعات سنوية BH"),
                             (C_ADVOLD, "adv_old", "Σ سلف قديمة BM"),
                             (C_ADVREM, "adv_rem", "Σ باقي السلف BQ")]:
        rep.check(wt, label + " (SUBTOTAL — الظاهر فقط)", S.cell(TOTALS_ROW, col).value,
                  sum(e[attr] for e in visible))
    rep.check(wt, "Σ الخصومات BN", S.cell(TOTALS_ROW, C_DED).value, 0.0)

    # ملخص قنوات الصرف أسفل الكشف (صفوف 89/90)
    # BP89 = SUMIF — دالة عادية لا يتأثر بالفلتر ⇒ يشمل كل الصفوف،
    # بينما BP90 = BP88 − BP89 يطرح مجموعاً غير مفلتر من مجموع مفلتر.
    cash_net = sum(e["calc"]["net"] for e in employees
                   if str(e["bank"] or "").strip() == "نقدي")
    rep.check("SALARY!BP89", "SUMIF قناة «نقدي» (كل الصفوف)",
              S.cell(89, C_NET).value, cash_net)
    rep.check("SALARY!BP90", "الباقي = BP88 (مفلتر) − BP89 (غير مفلتر)",
              S.cell(90, C_NET).value, tot_calc("net", visible) - cash_net)

    # ============================================================== التقرير
    rep.line("─" * 78)
    rep.line("[1] نتيجة المطابقة خلية-خلية")
    rep.render_failures()
    rep.line("")

    rep.line("─" * 78)
    rep.line("[2] جدول الموظفين (القيم المعاد حسابها — طابقت الشيت ما لم يُذكر فرق أعلاه)")
    hdr = (f"{'صف':>3} {'الاسم':<32} {'نظام':<7} {'راتب':>5} {'ساعات':>6} {'أساسي':>6} "
           f"{'إضافي':>6} {'راحة':>5} {'جمعة':>6} {'أيام':>4} {'مستحق':>9} "
           f"{'استقطاع':>8} {'صافي':>9}")
    rep.line(hdr)
    rep.line("-" * len(hdr))
    for e in employees:
        c = e["calc"]
        rep.line(f"{e['row']:>3} {e['name']:<32} {e['dtype']:<7} {e['salary']:>5.0f} "
                 f"{c['tot']:>6.1f} {c['basic']:>6.1f} {c['over1']:>6.1f} "
                 f"{c['over2']:>5.0f} {c['fri']:>6.2f} {c['att_days']:>4} "
                 f"{c['gross']:>9.2f} {c['ded_sum']:>8.2f} {c['net']:>9.2f}")
    tots = [tot_calc(k) for k in ("tot", "basic", "over1", "over2", "fri",
                                  "gross", "ded_sum", "net")]
    rep.line("-" * len(hdr))
    rep.line(f"{'':>3} {'الإجمالي':<32} {'':<7} {'':>5} {tots[0]:>6.1f} {tots[1]:>6.1f} "
             f"{tots[2]:>6.1f} {tots[3]:>5.0f} {tots[4]:>6.2f} {'':>4} "
             f"{tots[5]:>9.2f} {tots[6]:>8.2f} {tots[7]:>9.2f}")
    rep.line("")

    # ---------------------------------------------------- التجاوزات اليدوية
    rep.line("─" * 78)
    rep.line("[3] التجاوزات: خلايا خرجت عن معادلة عمودها (محذوفة / يدوية / معادلة خاصة)")
    if not overrides:
        rep.line("    لا تجاوزات — كل الأعمدة المحسوبة على معادلتها القياسية.")
    else:
        rep.line(f"    ({len(overrides)} تجاوزاً)")
        for row, name, col_label, kind, detail in overrides:
            rep.line(f"      • صف {row:>2} {name:<32} | {col_label:<24} [{kind}] {detail}")
    rep.line("")
    rep.line("    مدخلات يدوية بحتة (أعمدة بلا معادلة أصلاً في القالب):")
    any_manual = False
    for e in employees:
        parts = []
        for val, lbl in ((e["pers_allow"], "بدلات شخصية"), (e["bonus"], "مكافأة"),
                         (e["diff"], "فروقات"), (e["ann_hours"], "ساعات سنوية"),
                         (e["adv_old"], "سلف قديمة"), (e["adv_rem"], "باقي السلف")):
            if val:
                parts.append(f"{lbl}={val:g}")
        if parts:
            any_manual = True
            rep.line(f"      صف {e['row']:>2} — {e['name']}: " + "، ".join(parts))
    if not any_manual:
        rep.line("      لا مدخلات يدوية.")
    rep.line("")

    # ------------------------------------------- اختبار القواعد والملاحظات
    rep.line("─" * 78)
    rep.line("[4] القواعد المثبتة والملاحظات")

    rep.line("    • ⚠⚠ صف الإجمالي مفلتر: فلتر نشط على عمود BT «اسم الموظف بالإنجليزي» "
             "يُخفي صفوفاً، وصف 88 كله SUBTOTAL(9,…) الذي يتجاهل ما يخفيه الفلتر.")
    rep.line(f"        ظاهر: {len(visible)} صفاً — مخفي: {len(employees) - len(visible)} صفاً "
             f"(الصفوف {sorted(hidden_rows)})")
    rep.line(f"        {'':<22}{'المعروض في صف 88':>18} {'الحقيقي (27 صفاً)':>18} {'الفرق':>12}")
    for key, lbl in (("tot", "الساعات AK"), ("gross", "المستحق BJ"),
                     ("ded_sum", "الاستقطاعات BO"), ("net", "الصافي BP")):
        shown, real = tot_calc(key, visible), tot_calc(key)
        rep.line(f"        {lbl:<22}{shown:>18.2f} {real:>18.2f} {real-shown:>12.2f}")
    rep.line("        (C88 وD88 معادلتهما SUM لا SUBTOTAL ⇒ تجمعان الجميع — "
             "فالصف الواحد يخلط مجموعين على نطاقين مختلفين.)")
    rep.line("        (وBP89 «نقدي» دالة SUMIF لا تتأثر بالفلتر أصلاً، وصفّا الموظفَين "
             "النقديَّين مخفيان ⇒ BP90 = مفلتر − غير مفلتر: رقم بلا معنى.)")
    rep.line("      ⇒ الأرقام التي تُقرأ من صف الإجمالي ليست إجمالي الكشف. يُسأل العميل: "
             "هل صُرف على أساس الظاهر أم على الكشف كله؟")
    rep.line("")

    rep.line("    • ساعات إضافي محسوبة في «الدوام» لكنها لا تصل الكشف (العمود AN محذوف):")
    lost = [e for e in employees
            if abs(e["calc"]["dw_ot"] - e["calc"]["over1"]) > EPS]
    if not lost:
        rep.line("        لا شيء — كل ساعات الإضافي منقولة.")
    else:
        lost_h = paid_extra = lost_jd = 0.0
        for e in employees:
            c = e["calc"]
            d = c["dw_ot"] - c["over1"]
            if abs(d) > EPS:
                lost_h += max(d, 0.0)
                paid_extra += max(-d, 0.0)
                rate = (e["salary"] / denom * 1.25) if e["dtype"] in ("شهري", "شفتات") else 1.0
                lost_jd += d * rate
                rep.line(f"        صف {e['row']:>2} {e['name']:<32} {e['dtype']:<7} "
                         f"الدوام={c['dw_ot']:>5.1f}  الكشف={c['over1']:>5.1f}  "
                         f"الفرق={d:>5.1f} ساعة ≈ {d*rate:>7.2f} دينار")
        rep.line(f"      ⇒ {lost_h:g} ساعة إضافي محسوبة في «الدوام» ولم تُدفع "
                 f"(≈ {lost_jd:.2f} ديناراً صافياً بعد خصم {paid_extra:g} ساعة زائدة). "
                 f"كل المتأثرين «شهري»، والعمود موجود ومعبّأ لبقية الصفوف "
                 f"⇒ الحذف انتقائي لا قاعدة عامة.")
    rep.line("")

    rep.line("    • عمود الراحة AQ: مقارنة الكشف بالدوام")
    for e in employees:
        c = e["calc"]
        if abs(c["dw_rest"] - c["over2"]) > EPS:
            rep.line(f"        صف {e['row']:>2} {e['name']:<32} "
                     f"الدوام={c['dw_rest']:g} والكشف={c['over2']:g}")
    rep.line("")

    rep.line("    • الضمان: ثلاثة مصادر متضاربة (معادلة العتبة / جدول المرجع / المقتطع فعلاً):")
    ref_ok = ref_bad = 0
    for e in employees:
        ref = refmap.get(e["name"])
        ref_ssc = num((ref or {}).get("ssc"))
        rule = e["salary"] * 0.075 if e["calc"]["att_days"] > 16 else 0.0
        ref_txt = "غير مدرج" if ref is None else f"{ref_ssc:g}"
        if ref is not None and abs(ref_ssc - e["ssc"]) <= EPS:
            ref_ok += 1
        elif ref is not None:
            ref_bad += 1
        flag = ""
        if ref is None:
            flag = "  ← الاسم أصلاً خارج جدول المرجع"
        elif abs(ref_ssc - e["ssc"]) > EPS:
            flag = "  ← يخالف جدول المرجع"
        elif abs(rule - e["ssc"]) > EPS:
            flag = "  ← يطابق جدول المرجع ويخالف معادلة العتبة"
        if flag:
            rep.line(f"        صف {e['row']:>2} {e['name']:<32} أيام={e['calc']['att_days']:>2} "
                     f"مقتطع={e['ssc']:g}  معادلة={rule:g}  جدول المرجع={ref_txt}{flag}")
    n_ssc = sum(1 for e in employees if e["ssc"])
    rep.line(f"      ⇒ اقتُطع الضمان من {n_ssc} من {len(employees)}. عمود «الضمان» في جدول "
             f"المرجع (F92:F118) هو القائمة الحاكمة عملياً ({ref_ok} توافقاً مقابل "
             f"{ref_bad} خلافاً)، ومعادلة العتبة (أيام>16) معطّلة بحذف الخلية في 12 صفاً "
             f"ومستبدلة بقيمة يدوية في صف واحد. القائمة قرار خارجي — يُسأل العميل عن "
             f"مصدرها وعن الخلافَين المتبقيين.")
    rep.line("")

    rep.line("    • نسبة الجمعة (Friday): مفعّلة للشهريين فقط —")
    for e in employees:
        if e["calc"]["fri"]:
            rep.line(f"        صف {e['row']:>2} {e['name']:<32} {e['dtype']:<7} "
                     f"نمط {e['type']:<3} نسبة={e['calc']['fri']:g} ساعة "
                     f"≈ {e['calc']['fri']*e['salary']/denom:.2f} دينار")
    zero_fri = [e for e in employees if not e["calc"]["fri"]]
    rep.line(f"      ⇒ {len(zero_fri)} صفاً بنسبة صفر، كلهم "
             f"{sorted({e['dtype'] for e in zero_fri})} — يؤكد «اليومي ما إله جمعة». "
             f"وقيم F1..F6 مدخلات يدوية بلا معادلة: 8 ساعات للأسبوع الكامل و6.66/5.33/4 "
             f"للأسابيع الناقصة، و16 لأنماط الراحة المزدوجة (M1). "
             f"معادلات الأسابيع الموجودة في صف النمط 3 من شيت Friday غير مستعملة.")
    rep.line("")

    rep.line("    • يومية «اليوميات» مسطّحة 14 ديناراً لكل 8 ساعات أساسي (AV = الأساسي÷8×14)، "
             "والإضافي والراحة بدينار للساعة (AW = AN، AY = AQ) — لا علاقة لعمود «راتب» "
             "(290) بأجر اليومي، بل يُستعمل فقط في الضمان والمرضية/السنوية.")
    rep.line("    • قاعدة الشهري: (الراتب ÷ 248) × (ساعات الأساسي + نسبة الجمعة)، "
             "والإضافي ×1.25، والراحة ×1.5، والعطلة الرسمية ×1.5.")
    rep.line("    • عمود «الخصومات» BN معادلته VLOOKUP إلى مرجع محذوف (#REF!) "
             "مغلّفة بـ IFERROR ⇒ صفر دائماً لكل الصفوف: باب خصم معطّل بالكامل.")
    rep.line("    • صافي البنك = TRUNC(الصافي، 2) — قصّ لا تقريب.")
    rep.line("")

    # ---------------------------------------------- فحوصات سلامة إضافية
    rep.line("─" * 78)
    rep.line("[5] فحوصات سلامة إضافية")
    dup = [n for n, c in Counter(e["name"] for e in employees).items() if c > 1]
    if dup:
        rep.line(f"    ✗ أسماء مكررة نصياً في SALARY (تكسر مطابقة الدوام بالاسم): {dup}")
    else:
        rep.line("    ✓ لا تكرار في أسماء SALARY (شرط صحة INDEX/MATCH بالاسم في «الدوام»).")
    banks = Counter(str(e["bank"] or "").strip() for e in employees)
    rep.line(f"    قنوات الصرف: {dict(banks)}")
    odd = [b for b in banks if b not in ("نقدي", "بنك", "محفظة", "علاونه", "")]
    if odd:
        rep.line(f"    ⚠ قيم قناة خارج التصنيف الثلاثي (نقدي/بنك/محفظة): {odd} — "
                 f"ملخص القنوات أسفل الكشف يجمع «نقدي» بـ SUMIF ويعتبر الباقي بنكاً، "
                 f"فتذوب هذه القيم في خانة «بنك».")
    rep.line(f"    ⚠ عدّادات COUNTIF في BR89:BR91 مكتوبة \"=BQ90\" كنص حرفي ⇒ صفر دائماً "
             f"(عدّاد قنوات معطّل).")
    companies = Counter(str(S.cell(r, C_COMPANY).value) for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1))
    rep.line(f"    اسم الشركة في الصفوف الحية: {dict(companies)}")
    tmpl_co = {str(S.cell(r, C_COMPANY).value) for r in range(EMP_LAST_ROW + 1, TEMPLATE_LAST + 1)}
    rep.line(f"    (صفوف القالب الفارغة 55–87 ما زالت تحمل اسم شركة أخرى: {tmpl_co} — "
             f"أثر قالب منسوخ.)")
    # أسماء في جدول المرجع بلا صف في الكشف
    emp_names = {e["name"] for e in employees}
    extra_ref = [n for n in refmap if n not in emp_names]
    if extra_ref:
        rep.line(f"    ⚠ أسماء في جدول المرجع (92–118) بلا صف في الكشف: {extra_ref}")
    missing_ref = [e["name"] for e in employees if e["name"] not in refmap]
    if missing_ref:
        rep.line(f"    ⚠ أسماء في الكشف بلا صف في جدول المرجع: {missing_ref} — "
                 f"XLOOKUP يرجّع 0 فتُكتب أعمدة الراتب/البدل/النمط يدوياً فوق المعادلة، "
                 f"وتُفقد صلة الصف بمصدر بياناته.")
    rep.line("")

    # ---------------------------------------------- مقارنة مع شيت Roster
    if RO:
        rep.line("─" * 78)
        rep.line("[6] مقارنة النمط المسنَد بجدول المناوبات الفعلي «Roster»")
        rep.line("    (Roster يحمل D/OFF ليوم كل موظف — يجب أن تطابق أيام OFF أيام الفراغ في نمطه)")
        ro_rows = []
        for r in range(3, RO.max_row + 1):
            nm = RO.cell(r, 2).value
            if not nm:
                continue
            offs = [d + 1 for d in range(days_in_month)
                    if str(RO.cell(r, 5 + d).value or "").strip().upper() == "OFF"]
            blanks = [d + 1 for d in range(days_in_month) if RO.cell(r, 5 + d).value is None]
            ro_rows.append((r, str(nm), RO.cell(r, 3).value, RO.cell(r, 4).value, offs, blanks))
        matched, mismatched = set(), []
        for e in employees:
            pat = patterns.get(e["type"])
            if not pat:
                continue
            hits = [x for x in ro_rows if same_person(e["name"], x[1])]
            if not hits:
                rep.line(f"        ؟ صف {e['row']:>2} {e['name']:<32} — لا صف مطابق في Roster")
                continue
            for h in hits:
                matched.add(h[0])
            sites = "، ".join(sorted({str(h[2]) for h in hits}))
            off_sets = [set(h[4]) for h in hits]
            pat_off = set(pat["off_days"])
            ok = any(s == pat_off for s in off_sets)
            mark = "✓" if ok else "✗"
            detail = ""
            if not ok:
                mismatched.append(e)
                detail = (f"  نمط {e['type']} راحته {sorted(pat_off)} ↦ "
                          f"Roster {[sorted(s) for s in off_sets]}")
            rep.line(f"        {mark} صف {e['row']:>2} {e['name']:<32} نمط {e['type']:<3} "
                     f"موقع: {sites}{detail}")
        if mismatched:
            rep.line(f"      ⇒ {len(mismatched)} صفاً نمطه المسنَد لا تطابق أيام راحته أيام "
                     f"OFF في Roster (العدد الكلي للأيام يطابق، لكن مواقع الراحة تختلف). "
                     f"وهذا ليس تفصيلاً شكلياً: النمط هو ما يقسّم ساعات اليوم إلى «أساسي» "
                     f"و«إضافي» و«عمل يوم راحة»، فانزياح يوم واحد يعيد تصنيف ساعات يومين.")
        unmatched = [x for x in ro_rows if x[0] not in matched]
        if unmatched:
            rep.line(f"      أسماء في Roster بلا مقابل في الكشف ({len(unmatched)}): " +
                     "، ".join(f"{x[1]} ({x[2]})" for x in unmatched))
        rep.line("      ملاحظة: أسماء Roster مختصرة/مختلفة الإملاء والمطابقة استرشادية "
                 "(3 مقاطع مشتركة)، وبعض الأشخاص لهم صفّان في Roster (موقعان).")
        rep.line("")

    # ------------------------------ مقارنة مع اللقطات الجامدة Sheet1 / Sheet1 (2)
    if LEGACY:
        rep.line("─" * 78)
        rep.line("[7] الشيتات الجامدة " + " و".join(LEGACY) +
                 " — نسخة موازية لنفس الموظفين بأرقام مختلفة تماماً")
        for nm in LEGACY:
            L = wb[nm]
            names = [L.cell(r, 1).value for r in range(2, 40) if L.cell(r, 1).value]
            hours = sum(num(L.cell(r, 33).value) for r in range(2, 40))   # AG مجموع الساعات
            net = sum(num(L.cell(r, 52).value) for r in range(2, 40))     # AZ صافي الراتب
            rep.line(f"        {nm:<12} صفوف={len(names):>2}  Σ ساعات={hours:>8.1f}  "
                     f"Σ صافي={net:>9.2f}   (بلا معادلات — قيم ملصوقة)")
        rep.line(f"        الكشف الحيّ   صفوف={len(employees):>2}  Σ ساعات={tot_calc('tot'):>8.1f}  "
                 f"Σ صافي={tot_calc('net'):>9.2f}")
        rep.line("      ⚠ نفس الأسماء الـ27 لكن بيوم 12 ساعة بدل 11، وبأعمدة مختلفة "
                 "(«بدل استمرار»، «مصنع») غير موجودة في الكشف الحيّ. الشيتان متطابقان في "
                 "الإجماليات ومختلفان في 701 خلية من التفاصيل. قيم ملصوقة لا تغذّي أي "
                 "معادلة، لكن وجود لقطتَي رواتب أخريين لنفس الشهر داخل ملف الرواتب نفسه "
                 "مصدر لبس. يُسأل العميل: ما هذه النسخ وأيها اعتُمد؟")
        rep.line("")

    # ------------------------------------------------------------- الخلاصة
    rep.line("=" * 78)
    if rep.failed:
        rep.line(f"الخلاصة: ✗ يوجد {len(rep.failed)} فرقاً من أصل {rep.checked} "
                 f"خلية مفحوصة — راجع القسم [1].")
    else:
        rep.line(f"الخلاصة: ✓ تطابق تام — أعيد حساب الكشف كاملاً من المدخلات الخام "
                 f"وطابق الملف في كل الخلايا المفحوصة ({rep.checked} خلية) "
                 f"لكل الموظفين ({len(employees)} صفاً) وكتلة الأنماط وصف الإجمالي "
                 f"وملخص القنوات، مع {len(overrides)} تجاوزاً موثّقاً في القسم [3].")
    rep.line("=" * 78)

    out = "\n".join(rep.lines)
    print(out)
    rpt_path = os.path.join(script_dir, "JPMC & Shadeeh Salary_7_2026 — تقرير التحقق.txt")
    try:
        with open(rpt_path, "w", encoding="utf-8") as f:
            f.write(out + "\n")
        print(f"\n(حُفظ التقرير في: {rpt_path})")
    except OSError:
        pass
    sys.exit(1 if rep.failed else 0)


if __name__ == "__main__":
    main()
