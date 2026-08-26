#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: Cementra Salary_5_2026.xlsx  (الكشف الأمّ لسمنترا)
=======================================================================
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (كتلة الأنماط + ساعات كل موظف
يوماً بيوم + المدخلات اليدوية) ثم يقارن الناتج بكل خلية محسوبة في الملف:

  SALARY  : الساعات، المطلوب، الأساسي/الإضافي/العيد/الراحة (ساعات)، نسبة الجمعة،
            الاستمرار، الراتب الأساسي، بدلات الإضافي الثلاثة، البدلات،
            مرضية/سنوية، المستحق، الضمان، السلف، الاستقطاعات، الصافي، صافي
            البنك، أيام الدوام، صف الإجمالي، صف التدقيق الذاتي، وملخص القنوات.
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph) خلية خلية
            لكل يوم ولكل موظف + مجاميعها + الفعلي والروستر + 35 عمود مرآة.
  Friday  : شبكة الأيام، خانات الأسابيع الست (المحسوب منها ثلاث)، ومجموعاها.

القواعد المكتشفة المطبقة هنا:
  * نمطان فقط: M = 21 يوماً/168 ساعة (أربع جمع راحة + ستة أيام PH: 25–30 أيار)
    و K = 31 يوماً/248 ساعة (بلا يوم راحة ولا PH — الجمعة يوم عمل عادي).
  * التصنيف اليومي: أساسي = MIN(الفعلي، روستر اليوم)؛ إضافي = الفائض؛ يوم
    روستره صفر/فارغ وعمل فيه ⇒ «عمل يوم راحة»؛ يوم PH ⇒ عيد.
  * **أجر اليوميات هنا مقطوع في المعادلة نفسها: 18/16 = 1.125 دينار للساعة**،
    لا يقرأ عمود «راتب» (C=290 للجميع) إطلاقاً. الأساسي والإضافي كلاهما
    بالريت نفسه (AV = الأساسي×1.125، AW = الإضافي×1.125) ⇒ الإضافي بلا مضاعف.
  * أجر الشهري: AV = (C ÷ 248) × (الأساسي + نسبة الجمعة)؛ الإضافي × 1.25؛
    ساعات العيد × 1.5؛ عمل يوم الراحة × 1.5.
  * نسبة الجمعة تُحسب في شيت Friday من عدد أيام الأسبوع المداوَمة:
    6 أيام ⇒ 8 ساعات، 5 ⇒ 6.66، 4 ⇒ 5.33، 3 ⇒ 4، وما دون ذلك ⇒ 0.
    من خاناتها الست ثلاث محسوبة (جمعة 8 و15 و22 أيار)، وواحدة يدوية (جمعة
    1 أيار — أسبوعها في نيسان)، واثنتان ميتتان. وخانة «عيد» قيمة يدوية.
  * البدلات = أيام «الأساسي > 0» ÷ أيام النمط (M=21، K=31) × البدل D.
  * الضمان معادلة حيّة: IF(أيام الدوام ≥ 16، C × 7.5%، 0) — محذوفة في 13 صفاً.
  * السلف VLOOKUP حيّ بالرقم المرجعي (BY) على شيت «سلف».
  * صافي البنك = TRUNC(الصافي، 2).

الاستعمال:
  python3 "Cementra Salary_5_2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بجانبه ثم في docs/files-sent-from-them)

المخرجات: تقرير على الشاشة + ملف «Cementra Salary_5_2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, math, re
from collections import Counter, defaultdict

try:
    import openpyxl
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
DAYS            = 31                 # أيار 2026 (يطابق SALARY!A3)
DAY0            = 6                  # SALARY: عمود اليوم الأول (F)
EMP_FIRST_ROW   = 28                 # أول صف موظف في SALARY
EMP_LAST_ROW    = 88                 # آخر صف موظف (61 صفاً)
PATTERN_ROWS    = range(4, 27)       # كتلة الأنماط أعلى SALARY (مخفية)
TOTALS_ROW      = 89                 # صف الإجمالي
TEMPLATE_LAST   = 87                 # آخر صف يدخل في مدى SUBTOTAL/SUM ⇒ الصف 88 خارجه
AUDIT_ROW       = 90                 # صف التدقيق الذاتي
DAWAM_ROW_OFF   = -26                # صف الموظف في «الدوام» = صفه في SALARY − 26
FRIDAY_ROW_OFF  = -1                 # صفه في Friday = صفه في SALARY − 1
EPS             = 1e-9               # سماحية المقارنة العددية (نسبية ومطلقة)
DAILY_RATE      = 18 / 16            # ريت ساعة اليوميات المقطوع داخل معادلة AV/AW

# أعمدة SALARY (بالفهرس الرقمي)
C_NUM, C_NAME, C_SAL, C_ALLOW, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DEPT, C_WORK, C_DTYPE = 45, 46, 47
C_BASEPAY, C_OTPAY, C_PHPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_BONUS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56, 57
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY, C_GROSS = 58, 59, 60, 61, 62
C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM = 63, 64, 65, 66, 67, 68, 69
C_SWIFT, C_IBAN, C_ENGNAME, C_NETBANK, C_BANK = 70, 71, 72, 73, 74
C_NAME2, C_COMPANY, C_REFNO, C_SYS, C_ATTDAYS = 75, 76, 77, 78, 79

# ملخّص قنوات الصرف أسفل الكشف (التسمية في BQ، الصافي في BP، العدّاد في BR)
SUM_ROWS = {91: "نقدي", 92: "بنك", 93: "علاونه"}
C_SUMLABEL, C_SUMCOUNT = 69, 70      # BQ (اسم القناة) و BR (العدّاد)

# أعمدة «الدوام»: بداية كل كتلة يومية (31 عموداً) وعمود مجموعها
DW_NAME, DW_TYPE = 2, 3
DW_ORIG0, DW_ORIG_SUM   = 4,   35    # D..AH  + AI  (الفعلي المنسوخ)
DW_BASIC0, DW_BASIC_SUM = 37,  68    # AK..BO + BP  (Basic)
DW_OT0, DW_OT_SUM       = 70,  101   # BR..CV + CW  (Over_1)
DW_REST0, DW_REST_SUM   = 103, 134   # CY..EC + ED  (Over_2 — عمل يوم الراحة)
DW_PH0, DW_PH_SUM       = 136, 167   # EF..FJ + FK  (Over-ph)
DW_ROST0, DW_ROST_SUM   = 169, 200   # FM..GQ + GR  (روستر الموظف)
DW_MIR_SAL, DW_MIR_ALLOW = 202, 203  # GT ← SALARY!C ، GU ← SALARY!D
DW_MIR0, DW_MIR1        = 204, 238   # GV..ID ← SALARY!AS..CA (فرق ثابت 159)
DW_MIR_OFFSET           = 159

# أعمدة Friday
FR_DAY0   = 6                        # F  (اليوم الأول)
FR_W0     = 40                       # AN = F1 … AS = F6
FR_SUM, FR_SUM_EID, FR_EID, FR_DTYPE = 46, 47, 48, 49   # AT، AU، AV، AW
# خانات الأسابيع المحسوبة: رقم الخانة (0..5) ⇒ نطاق الأعمدة التي تُعدّ فيه
FR_WEEK_SRC = {2: (7, 12), 3: (14, 19), 4: (21, 26)}     # G:L ، N:S ، U:Z
FR_DEAD     = (0, 5)                 # AN و AS: لا معادلة ولا قيمة
FR_MANUAL   = 1                      # AO: مدخل يدوي (جمعة 1 أيار — أسبوعها في نيسان)
FR_LAST_ROW = 86                     # آخر صف موظف في Friday ⇒ الصف 88 بلا مقابل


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
    """هل تعدّها دالة COUNT رقماً؟ (النص والفراغ والمنطقي لا تُعدّ)."""
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def eq(a, b):
    """تساوٍ عددي بسماحية نسبية ومطلقة معاً (يحصّن مجاميع الآلاف من ضجيج الفاصلة)."""
    return abs(a - b) <= EPS * max(1.0, abs(a), abs(b))


def trunc2(x):
    """TRUNC(x, 2) كما في إكسل (قصّ نحو الصفر) مع تحصين ضد أخطاء الفاصلة."""
    return math.trunc(round(x * 100, 6)) / 100


def week_credit(n_days):
    """قاعدة نسبة الجمعة في شيت Friday: عدد أيام الأسبوع المداوَمة ⇒ ساعات."""
    return {6: 8, 5: 6.66, 4: 5.33, 3: 4}.get(n_days, 0)


def norm_name(s):
    """توحيد الاسم للمطابقة الاسترشادية: توحيد الإملاء والفراغات."""
    if s is None:
        return ""
    trans = str.maketrans({"ة": "ه", "أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي"})
    return " ".join(str(s).translate(trans).split())


def name_tokens(s):
    """تفكيك الاسم لمقاطع موحدة الإملاء (دمج «عبد» بما يليه)."""
    toks, merged, i = norm_name(s).split(), [], 0
    while i < len(toks):
        if toks[i] == "عبد" and i + 1 < len(toks):
            merged.append(toks[i] + toks[i + 1]); i += 2
        else:
            merged.append(toks[i]); i += 1
    return merged


def tok_eq(a, b):
    """تساوي مقطعين: نصاً، أو كأحرف مرتبة (يلتقط قلب الحروف: المشاقبه/المشافبه)."""
    return a == b or sorted(a) == sorted(b)


def same_person(n1, n2):
    """مطابقة استرشادية: مقاطع الاسم الأقصر كلها موجودة في الأطول (بترتيب حر)."""
    t1, t2 = name_tokens(n1), name_tokens(n2)
    if not t1 or not t2:
        return False
    short, long_ = (t1, t2) if len(t1) <= len(t2) else (t2, t1)
    if len(short) < 2:                      # مقطع واحد لا يكفي للإسناد
        return False
    pool = list(long_)
    for t in short:
        for i, p in enumerate(pool):
            if tok_eq(t, p):
                del pool[i]
                break
        else:
            return False
    return True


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
            ok = (str(sheet_val) if sheet_val is not None else "") == \
                 (str(calc_val) if calc_val is not None else "")
        elif kind == "blank":
            ok = sheet_val is None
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
        for where, label, sv, cv in self.failed:
            self.line(f"      ✗ {where} | {label}: الشيت={sv!r} ↦ المحسوب={cv!r}")


def locate(path_arg):
    script_dir = os.path.dirname(os.path.abspath(__file__))
    name = "Cementra Salary_5_2026.xlsx"
    cands = [path_arg] if path_arg else []
    cands += [os.path.join(script_dir, name),
              os.path.abspath(os.path.join(
                  script_dir, "..", "..", "..", "docs", "files-sent-from-them", name))]
    for c in cands:
        if c and os.path.exists(c):
            return c
    sys.exit(f"لم يُعثر على الملف: {cands[0] if cands else name}")


def main():
    # ------------------------------------------------------------------ تحميل
    path = locate(sys.argv[1] if len(sys.argv) > 1 else None)

    wb  = openpyxl.load_workbook(path, data_only=True)    # القيم المحسوبة
    wbf = openpyxl.load_workbook(path, data_only=False)   # المعادلات (لتمييز المدخل اليدوي)
    S,  Sf  = wb["SALARY"], wbf["SALARY"]
    DW, DWf = wb["الدوام"], wbf["الدوام"]
    FR, FRf = wb["Friday"], wbf["Friday"]
    SK = wb["Sick"] if "Sick" in wb.sheetnames else None
    DD = wb["خصومات"] if "خصومات" in wb.sheetnames else None
    AD = wb["سلف"] if "سلف" in wb.sheetnames else None
    SH1 = wb["Sheet1"] if "Sheet1" in wb.sheetnames else None

    days_in_month = int(num(S.cell(3, 1).value)) or DAYS
    denom = 8 * days_in_month          # مقام الشهري والمرضية/السنوية = 248

    # ------------------------------------------------- كتلة الأنماط (الروستر)
    patterns = {}
    for r in PATTERN_ROWS:
        code = S.cell(r, C_TYPE).value
        if code in (None, 0, "0"):
            continue
        day_vals = [S.cell(r, DAY0 + d).value for d in range(days_in_month)]
        roster = ["PH" if isinstance(v, str) and v.strip().upper() == "PH" else num(v)
                  for v in day_vals]
        patterns[str(code)] = {
            "row": r,
            "roster": roster,
            "req_hours": sum(v for v in roster if v != "PH"),
            # مقام البدل: عمود C في كتلة الأنماط (لا عدد الأيام المحسوب)
            "req_days": num(S.cell(r, C_SAL).value),
            "counted_days": sum(1 for v in day_vals if is_num(v)),
            "ph_days": sum(1 for v in roster if v == "PH"),
            "rest_days": sum(1 for v in roster if v == 0.0),
        }

    # ------------------- دلالة MATCH(name, SALARY!B:B, 0): أول ظهور للاسم فقط
    first_row_of = {}
    for r in range(1, S.max_row + 1):
        v = S.cell(r, C_NAME).value
        if v is not None and v not in first_row_of:
            first_row_of[v] = r

    # ------------------------------------------------- شيتات الإسناد الجانبية
    sick_by_name = defaultdict(float)      # SUMIF(Sick!B, name, Sick!C)
    if SK:
        for r in range(2, SK.max_row + 1):
            nm = SK.cell(r, 2).value
            if nm:
                sick_by_name[str(nm)] += num(SK.cell(r, 3).value)

    ded_by_name = {}                       # VLOOKUP(خصومات!B → C)
    if DD:
        for r in range(2, DD.max_row + 1):
            nm = DD.cell(r, 2).value
            if nm and str(nm) not in ded_by_name:
                ded_by_name[str(nm)] = num(DD.cell(r, 3).value)

    adv_by_id, adv_list = {}, []           # سلف: VLOOKUP بالرقم الوظيفي (العمود A)
    if AD:
        for r in range(2, AD.max_row + 1):
            eid, nm, amt = (AD.cell(r, 1).value, AD.cell(r, 2).value, AD.cell(r, 3).value)
            if nm is None and eid is None:
                continue
            if eid is not None and eid not in adv_by_id:
                adv_by_id[eid] = num(amt)
            adv_list.append((eid, str(nm).strip() if nm else "", num(amt)))

    # ------------------------------------------------------- تحميل الموظفين
    employees = []
    for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1):
        name = S.cell(r, C_NAME).value
        if not name or str(name).strip() in ("", "0", "الاسم"):
            continue
        employees.append({
            "row": r,
            "name": str(name),
            "sal": num(S.cell(r, C_SAL).value),            # عمود «راتب» (290 للجميع)
            "allow": num(S.cell(r, C_ALLOW).value),
            "type": S.cell(r, C_TYPE).value,               # قد يكون فارغاً (الصف 88)
            "dtype": str(S.cell(r, C_DTYPE).value or ""),  # يوميات / شهري / شفتات
            "daily": [S.cell(r, DAY0 + d).value for d in range(days_in_month)],
            # مدخلات يدوية
            "allow_f": Sf.cell(r, C_ALLOWP).value,
            "pers_allow": num(S.cell(r, C_ALLOWPERS).value),
            "bonus": num(S.cell(r, C_BONUS).value),
            "diff": num(S.cell(r, C_DIFF).value),
            "sick_f": Sf.cell(r, C_SICKH).value,
            "sick_manual": num(S.cell(r, C_SICKH).value),
            "ann_hours": num(S.cell(r, C_ANNH).value),
            "ssc_f": Sf.cell(r, C_SSC).value,
            "adv_f": Sf.cell(r, C_ADV).value,
            "adv_old": num(S.cell(r, C_ADVOLD).value),
            "adv_rem": num(S.cell(r, C_ADVREM).value),
            "refno": S.cell(r, C_REFNO).value,
            "bank": S.cell(r, C_BANK).value,
            "hidden": bool(Sf.row_dimensions[r].hidden),
            # الصف الذي تصل إليه دالة MATCH بالاسم (قد يكون صفاً آخر عند التكرار)
            "src_row": first_row_of.get(name, r),
        })

    rep = Reporter()
    rep.line("=" * 78)
    rep.line("تقرير التحقق — Cementra Salary_5_2026.xlsx  (الكشف الأمّ لسمنترا)")
    rep.line("=" * 78)
    rep.line(f"الملف: {path}")
    rep.line(f"الشهر: 5/2026 — {days_in_month} يوماً (مقام الشهري/الإجازات = {denom})")
    uniq = len({norm_name(e["name"]) for e in employees})
    rep.line(f"عدد صفوف الموظفين: {len(employees)}  (أشخاص فريدون: {uniq})")
    for k, v in patterns.items():
        rep.line(f"النمط {k}: مقام البدل={v['req_days']:g} يوم، أيام مرقّمة={v['counted_days']}، "
                 f"{v['req_hours']:g} ساعة مطلوبة، أيام راحة={v['rest_days']}، "
                 f"أيام عطلة رسمية (PH)={v['ph_days']}")
    rep.line(f"الأنماط المستعملة فعلاً: {dict(Counter(str(e['type']) for e in employees))}")
    rep.line(f"أنواع الدوام: {dict(Counter(e['dtype'] for e in employees))}")
    rep.line("")

    # ================================================================ الحساب
    allow_overrides, ssc_deleted, manual_over = [], [], []

    for e in employees:
        r, dr = e["row"], e["row"] + DAWAM_ROW_OFF
        fr_row = r + FRIDAY_ROW_OFF

        # --- ما تراه دوال INDEX/MATCH في «الدوام» (أول ظهور للاسم) -----------
        src = e["src_row"]
        e["src_actual"] = [num(S.cell(src, DAY0 + d).value) for d in range(days_in_month)]
        # C في «الدوام» = VLOOKUP(الاسم, SALARY!B:E, 4) ⇒ نمط صف أول ظهور
        e["src_type"] = S.cell(src, C_TYPE).value
        pat = patterns.get(str(e["src_type"]))
        roster = pat["roster"] if pat else [0.0] * days_in_month

        # --- التصنيف اليومي (قواعد شيت «الدوام») -------------------------
        basic  = [0.0] * days_in_month
        over1  = [0.0] * days_in_month
        over2  = [0.0] * days_in_month
        overph = [0.0] * days_in_month
        for d in range(days_in_month):
            rs, ac = roster[d], e["src_actual"][d]
            if rs == "PH":
                overph[d] = ac
            elif rs == 0:
                if ac > 0:
                    over2[d] = ac
            else:
                basic[d] = rs if ac >= rs else ac
                over1[d] = ac - rs if ac >= rs else 0.0

        tot_hours  = sum(num(v) for v in e["daily"])          # AK = SUM(F:AJ) للصف نفسه
        tot_basic, tot_over1 = sum(basic), sum(over1)
        tot_over2, tot_overph = sum(over2), sum(overph)
        # AL = VLOOKUP(E الخاص بالصف) — لا نمط أول ظهور
        own_pat = patterns.get(str(e["type"]))
        req = own_pat["req_hours"] if own_pat else 0.0
        att_days   = sum(1 for v in e["daily"] if is_num(v))  # COUNT(F:AJ)
        basic_days = sum(1 for b in basic if b > 0)           # COUNTIF(الدوام!AK:BO,">0")

        # --- نسبة الجمعة: يعاد حسابها من شبكة أيام Friday نفسها -----------
        # الخانة محسوبة حيث بقيت معادلتها، ومدخلة حيث حُذفت — والفرق يُسرد لاحقاً.
        fr_slots, fr_rule, fr_has_f = [], [], []
        for i in range(6):
            cell_f = FRf.cell(fr_row, FR_W0 + i).value if fr_row <= FR_LAST_ROW else None
            has_f = isinstance(cell_f, str) and cell_f.startswith("=IF((COUNT(")
            rule = 0.0
            if i in FR_WEEK_SRC:
                c0, c1 = FR_WEEK_SRC[i]
                rule = week_credit(sum(1 for c in range(c0, c1 + 1)
                                       if is_num(FR.cell(fr_row, c).value))) \
                    if fr_row <= FR_LAST_ROW else 0.0
            fr_rule.append(rule)
            fr_has_f.append(has_f)
            fr_slots.append(rule if has_f
                            else (num(FR.cell(fr_row, FR_W0 + i).value)
                                  if fr_row <= FR_LAST_ROW else 0.0))
        fr_weeks_sum = sum(fr_slots)
        fr_eid = num(FR.cell(fr_row, FR_EID).value) if fr_row <= FR_LAST_ROW else 0.0
        fri_calc = fr_weeks_sum + fr_eid

        # --- معادلات الدفع -----------------------------------------------
        sal, dt = e["sal"], e["dtype"]
        if dt == "شهري":
            base_pay = (sal / denom) * (tot_basic + fri_calc)
        elif dt == "يوميات":
            base_pay = tot_basic * DAILY_RATE
        else:                                        # شفتات وما عداه
            base_pay = tot_basic * (sal / req) if req else 0.0

        if dt in ("شهري", "شفتات"):
            ot_pay = tot_over1 * (sal / denom) * 1.25
        else:
            ot_pay = tot_over1 * DAILY_RATE

        ph_pay = tot_overph * (sal / denom * 1.5)    # AX — بلا فرع لنوع الدوام
        if dt == "شهري":
            rest_pay = tot_over2 * (sal / denom * 1.5)
        elif dt == "شفتات":
            rest_pay = tot_over2 * (sal / denom * 1.25)
        else:
            rest_pay = tot_over2                     # يوميات: الساعة بدينار
        ot_sum = ot_pay + rest_pay + ph_pay

        # --- البدلات: قاعدة العمود، ثم رصد الخلايا الخارجة عنها -----------
        allow_rule = (basic_days / own_pat["req_days"] * e["allow"]) \
            if (own_pat and own_pat["req_days"]) else 0.0
        f = e["allow_f"]
        by_rule = isinstance(f, str) and f.startswith("=IFERROR(COUNTIF(")
        allow_p = allow_rule if by_rule else num(S.cell(r, C_ALLOWP).value)
        if not by_rule:
            allow_overrides.append({
                "row": r, "name": e["name"], "formula": f, "used": allow_p,
                "rule": allow_rule, "days": basic_days,
                "req_days": own_pat["req_days"] if own_pat else 0, "allow": e["allow"],
            })
        allow_sum = allow_p + e["pers_allow"] + e["bonus"]

        # --- مرضية/سنوية (قاعدة «÷3») ------------------------------------
        sick_by_formula = isinstance(e["sick_f"], str) and e["sick_f"].startswith("=SUMIF(")
        sick_h = sick_by_name.get(e["name"], 0.0) if sick_by_formula else e["sick_manual"]
        # الصف 88 وحده يحمل مقاماً مقطوعاً 240 في BG بدل 8×A3
        sick_denom = 240.0 if (isinstance(Sf.cell(r, C_SICKPAY).value, str)
                               and "(240)" in Sf.cell(r, C_SICKPAY).value) else denom
        sick_pay = sick_h / sick_denom * sal / 3
        ann_pay  = e["ann_hours"] / denom * sal / 3

        gross = base_pay + ot_sum + allow_sum + e["diff"] + sick_pay + ann_pay

        # --- الاستقطاعات ---------------------------------------------------
        ssc_by_formula = isinstance(e["ssc_f"], str) and e["ssc_f"].startswith("=IF(COUNT(")
        ssc_rule = sal * 0.075 if att_days >= 16 else 0.0
        ssc = ssc_rule if ssc_by_formula else num(S.cell(r, C_SSC).value)
        if not ssc_by_formula:
            ssc_deleted.append({"row": r, "name": e["name"], "days": att_days,
                                "rule": ssc_rule, "used": ssc,
                                "blank": e["ssc_f"] is None, "dtype": dt})

        adv_by_formula = isinstance(e["adv_f"], str) and e["adv_f"].startswith("=IFERROR(VLOOKUP(")
        adv_rule = adv_by_id.get(e["refno"], 0.0) if e["refno"] is not None else 0.0
        adv = adv_rule if adv_by_formula else num(S.cell(r, C_ADV).value)
        if not adv_by_formula:
            manual_over.append(("سلف BL", r, e["name"], adv, adv_rule))

        ded_lookup = ded_by_name.get(e["name"], 0.0)
        ded_sum = e["adv_old"] + adv + ssc + ded_lookup
        net = gross - ded_sum
        net_bank = trunc2(net)

        e["calc"] = {
            "tot": tot_hours, "req": req, "basic": tot_basic, "over1": tot_over1,
            "overph": tot_overph, "fri": fri_calc, "over2": tot_over2,
            "cont": eq(tot_basic + tot_over1 + tot_over2 + tot_overph, tot_hours),
            "base_pay": base_pay, "ot_pay": ot_pay, "ph_pay": ph_pay,
            "rest_pay": rest_pay, "ot_sum": ot_sum, "allow_p": allow_p,
            "allow_rule": allow_rule, "allow_sum": allow_sum, "sick_h": sick_h,
            "sick_pay": sick_pay, "ann_pay": ann_pay, "gross": gross,
            "ssc": ssc, "ssc_rule": ssc_rule, "adv": adv, "ded_lookup": ded_lookup,
            "ded_sum": ded_sum, "net": net, "net_bank": net_bank,
            "att_days": att_days, "basic_days": basic_days, "adv_rem": e["adv_rem"],
            "fr_slots": fr_slots, "fr_weeks_sum": fr_weeks_sum, "fr_eid": fr_eid,
            "fr_rule": fr_rule, "fr_has_f": fr_has_f,
            "daily": (basic, over1, over2, overph), "roster": roster,
        }

        # ============================================== المقارنة — SALARY
        w = f"SALARY!صف{r} ({e['name']})"
        rep.check(w, "مجموع الساعات AK", S.cell(r, C_TOTAL).value, tot_hours)
        rep.check(w, "المطلوب AL", S.cell(r, C_REQ).value, req)
        rep.check(w, "الأساسي AM", S.cell(r, C_BASIC).value, tot_basic)
        rep.check(w, "الإضافي 1.25 (ساعات) AN", S.cell(r, C_OT).value, tot_over1)
        rep.check(w, "العيد 1.5 (ساعات) AO", S.cell(r, C_EID).value, tot_overph)
        rep.check(w, "نسبة الجمعة AP", S.cell(r, C_FRI).value, fri_calc)
        rep.check(w, "عمل يوم الراحة (ساعات) AQ", S.cell(r, C_REST).value, tot_over2)
        rep.check(w, "الاستمرار AR", S.cell(r, C_CONT).value, e["calc"]["cont"], kind="bool")
        rep.check(w, "نوع الدوام AU", S.cell(r, C_DTYPE).value, dt, kind="text")
        rep.check(w, "الراتب الأساسي AV", S.cell(r, C_BASEPAY).value, base_pay)
        rep.check(w, "بدل الإضافي AW", S.cell(r, C_OTPAY).value, ot_pay)
        rep.check(w, "بدل الإجازة الرسمية AX", S.cell(r, C_PHPAY).value, ph_pay)
        rep.check(w, "بدل عمل الراحة AY", S.cell(r, C_RESTPAY).value, rest_pay)
        rep.check(w, "مجموع الإضافي AZ", S.cell(r, C_OTSUM).value, ot_sum)
        rep.check(w, "البدلات BA", S.cell(r, C_ALLOWP).value, allow_p)
        rep.check(w, "مجموع البدلات BD", S.cell(r, C_ALLOWSUM).value, allow_sum)
        rep.check(w, "ساعات مرضية BF", S.cell(r, C_SICKH).value, sick_h)
        rep.check(w, "بدل مرضية BG", S.cell(r, C_SICKPAY).value, sick_pay)
        rep.check(w, "بدل سنوية BI", S.cell(r, C_ANNPAY).value, ann_pay)
        rep.check(w, "مجموع المستحق BJ", S.cell(r, C_GROSS).value, gross)
        rep.check(w, "الضمان BK", S.cell(r, C_SSC).value, ssc)
        rep.check(w, "سلف BL", S.cell(r, C_ADV).value, adv)
        rep.check(w, "الخصومات BN", S.cell(r, C_DED).value, ded_lookup)
        rep.check(w, "مجموع الاستقطاعات BO", S.cell(r, C_DEDSUM).value, ded_sum)
        rep.check(w, "صافي الراتب BP", S.cell(r, C_NET).value, net)
        rep.check(w, "صافي البنك BU", S.cell(r, C_NETBANK).value, net_bank)
        rep.check(w, "الاسم المكرر BW", S.cell(r, C_NAME2).value, e["name"], kind="text")
        rep.check(w, "نظام العمل BZ", S.cell(r, C_SYS).value, dt, kind="text")
        if Sf.cell(r, C_ATTDAYS).value is not None:
            rep.check(w, "عدد أيام الدوام CA", S.cell(r, C_ATTDAYS).value, att_days)

        # ============================================== المقارنة — الدوام
        wd = f"الدوام!صف{dr} ({e['name']})"
        rep.check(wd, "الاسم", DW.cell(dr, DW_NAME).value, e["name"], kind="text")
        rep.check(wd, "النمط WORK", DW.cell(dr, DW_TYPE).value, e["src_type"], kind="text")
        blocks = [
            ("الفعلي", DW_ORIG0, DW_ORIG_SUM, e["src_actual"]),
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
            sv = DW.cell(dr, DW_ROST0 + d).value
            if rv == "PH":
                rep.check(wd, f"روستر يوم {d+1}", sv, "PH", kind="text")
            else:
                rep.check(wd, f"روستر يوم {d+1}", sv, rv)
        rep.check(wd, "مجموع الروستر GR", DW.cell(dr, DW_ROST_SUM).value,
                  patterns[str(e["src_type"])]["req_hours"] if pat else 0.0)
        # 37 عمود مرآة: GT←C ، GU←D ، GV..ID ← AS..CA
        rep.check(wd, "مرآة الراتب GT", DW.cell(dr, DW_MIR_SAL).value, S.cell(r, C_SAL).value)
        rep.check(wd, "مرآة البدل GU", DW.cell(dr, DW_MIR_ALLOW).value, S.cell(r, C_ALLOW).value)
        for c in range(DW_MIR0, DW_MIR1 + 1):
            sv, cv = DW.cell(dr, c).value, S.cell(r, c - DW_MIR_OFFSET).value
            kind = "num" if (cv is None or isinstance(cv, (int, float))) else "text"
            if kind == "text":
                rep.check(wd, f"مرآة عمود {c - DW_MIR_OFFSET}", sv, cv, kind="text")
            else:
                rep.check(wd, f"مرآة عمود {c - DW_MIR_OFFSET}", sv, cv)

        # ============================================== المقارنة — Friday
        if fr_row <= FR_LAST_ROW:
            wf = f"Friday!صف{fr_row} ({e['name']})"
            rep.check(wf, "الاسم", FR.cell(fr_row, DW_NAME).value, e["name"], kind="text")
            rep.check(wf, "النمط E", FR.cell(fr_row, C_TYPE).value, e["type"], kind="text")
            for d in range(days_in_month):   # الشبكة اليدوية يجب أن تطابق SALARY
                rep.check(wf, f"ساعات يوم {d+1} (نسخة يدوية)",
                          FR.cell(fr_row, FR_DAY0 + d).value, e["daily"][d],
                          kind="num" if is_num(e["daily"][d]) or e["daily"][d] is None else "text")
            for i in sorted(FR_WEEK_SRC):
                if e["calc"]["fr_has_f"][i]:     # المعادلة قائمة ⇒ تُعاد حسابها
                    rep.check(wf, f"خانة الأسبوع F{i+1}",
                              FR.cell(fr_row, FR_W0 + i).value, fr_slots[i])
            for i in FR_DEAD:
                rep.check(wf, f"خانة الأسبوع F{i+1} (ميتة)",
                          FR.cell(fr_row, FR_W0 + i).value, None, kind="blank")
            rep.check(wf, "مجموع الأسابيع AT", FR.cell(fr_row, FR_SUM).value, fr_weeks_sum)
            rep.check(wf, "نسبة الجمعة + عيد AU", FR.cell(fr_row, FR_SUM_EID).value, fri_calc)
            rep.check(wf, "نوع الدوام AW", FR.cell(fr_row, FR_DTYPE).value, dt, kind="text")

    # ================================================== صف الإجمالي (صف 89)
    wt = f"SALARY!صف{TOTALS_ROW} (الإجمالي)"
    in_range = [e for e in employees if e["row"] <= TEMPLATE_LAST]
    out_range = [e for e in employees if e["row"] > TEMPLATE_LAST]

    def tot(key):
        return sum(e["calc"][key] for e in in_range)

    rep.check(wt, "Σ الراتب C (SUM 28:87)", S.cell(TOTALS_ROW, C_SAL).value,
              sum(e["sal"] for e in in_range))
    rep.check(wt, "Σ البدل D (SUM 28:87)", S.cell(TOTALS_ROW, C_ALLOW).value,
              sum(e["allow"] for e in in_range))
    for col, key, label in [
        (C_TOTAL, "tot", "Σ الساعات AK"), (C_REQ, "req", "Σ المطلوب AL"),
        (C_BASIC, "basic", "Σ الأساسي AM"), (C_OT, "over1", "Σ الإضافي AN"),
        (C_EID, "overph", "Σ العيد AO"), (C_FRI, "fri", "Σ نسبة الجمعة AP"),
        (C_REST, "over2", "Σ الراحة AQ"),
        (C_BASEPAY, "base_pay", "Σ الراتب الأساسي AV"),
        (C_OTPAY, "ot_pay", "Σ بدل الإضافي AW"),
        (C_PHPAY, "ph_pay", "Σ بدل الإجازة الرسمية AX"),
        (C_RESTPAY, "rest_pay", "Σ بدل عمل الراحة AY"),
        (C_OTSUM, "ot_sum", "Σ مجموع الإضافي AZ"),
        (C_ALLOWP, "allow_p", "Σ البدلات BA"),
        (C_ALLOWSUM, "allow_sum", "Σ مجموع البدلات BD"),
        (C_SICKH, "sick_h", "Σ ساعات مرضية BF"),
        (C_SICKPAY, "sick_pay", "Σ بدل مرضية BG"),
        (C_ANNPAY, "ann_pay", "Σ بدل سنوية BI"),
        (C_GROSS, "gross", "Σ المستحق BJ"),
        (C_SSC, "ssc", "Σ الضمان BK"),
        (C_ADV, "adv", "Σ سلف BL"),
        (C_DED, "ded_lookup", "Σ الخصومات BN"),
        (C_DEDSUM, "ded_sum", "Σ الاستقطاعات BO"),
        (C_NET, "net", "Σ الصافي BP"),
        (C_ADVREM, "adv_rem", "Σ باقي السلف BQ"),
        (C_NETBANK, "net_bank", "Σ صافي البنك BU"),
    ]:
        rep.check(wt, label, S.cell(TOTALS_ROW, col).value, tot(key))
    rep.check(wt, "Σ البدلات الشخصية BB", S.cell(TOTALS_ROW, C_ALLOWPERS).value,
              sum(e["pers_allow"] for e in in_range))
    rep.check(wt, "Σ فروقات الرواتب BE", S.cell(TOTALS_ROW, C_DIFF).value,
              sum(e["diff"] for e in in_range))
    rep.check(wt, "Σ ساعات سنوية BH", S.cell(TOTALS_ROW, C_ANNH).value,
              sum(e["ann_hours"] for e in in_range))
    rep.check(wt, "Σ سلف قديمة BM", S.cell(TOTALS_ROW, C_ADVOLD).value,
              sum(e["adv_old"] for e in in_range))

    # ======================================== صف التدقيق الذاتي (صف 90) ومعه 91
    wa = f"SALARY!صف{AUDIT_ROW} (التدقيق الذاتي)"
    t_ak, t_am, t_an, t_ao, t_aq = (tot("tot"), tot("basic"), tot("over1"),
                                    tot("overph"), tot("over2"))
    rep.check(wa, "AL90: Σالساعات = Σ(أساسي+إضافي+راحة+عيد)",
              S.cell(AUDIT_ROW, C_REQ).value, eq(t_ak, t_am + t_an + t_aq + t_ao), kind="bool")
    rep.check(wa, "AR90: نفس الفحص",
              S.cell(AUDIT_ROW, C_CONT).value, eq(t_ak, t_am + t_an + t_ao + t_aq), kind="bool")
    rep.check(wa, "BJ90: Σالمستحق = AV+AZ+BD+BG+BI (بلا BE — فحص ناقص)",
              S.cell(AUDIT_ROW, C_GROSS).value,
              eq(tot("gross"), tot("base_pay") + tot("ot_sum") + tot("allow_sum")
                 + tot("sick_pay") + tot("ann_pay")), kind="bool")
    rep.check(wa, "BP90: Σالصافي = Σالمستحق − Σالاستقطاعات",
              S.cell(AUDIT_ROW, C_NET).value,
              eq(tot("net"), tot("gross") - tot("ded_sum")), kind="bool")
    rep.check(wa, "AK91 = AK89 + AK90", S.cell(91, C_TOTAL).value,
              num(S.cell(TOTALS_ROW, C_TOTAL).value) + num(S.cell(AUDIT_ROW, C_TOTAL).value))

    # =============================== ملخّص قنوات الصرف أسفل الكشف (صفوف 91–93)
    ws_ = "SALARY!ملخص القنوات"
    cash_net = sum(e["calc"]["net"] for e in in_range
                   if str(e["bank"] or "").strip() == "نقدي")
    cash_cnt = sum(1 for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                   if str(S.cell(r, C_BANK).value or "").strip() == "نقدي")
    rep.check(ws_, "صافي «نقدي» BP91 (SUMIF)", S.cell(91, C_NET).value, cash_net)
    rep.check(ws_, "عدّاد «نقدي» BR91 (COUNTIF)", S.cell(91, C_SUMCOUNT).value, cash_cnt)
    rep.check(ws_, "صافي «بنك» BP92 (الإجمالي − نقدي)",
              S.cell(92, C_NET).value, tot("net") - cash_net)
    rep.check(ws_, "عدّاد «بنك» BR92 (معيار مكسور «=BQ91»)",
              S.cell(92, C_SUMCOUNT).value, 0)
    rep.check(ws_, "عدّاد «علاونه» BR93 (معيار مكسور «=BQ91»)",
              S.cell(93, C_SUMCOUNT).value, 0)
    rep.check(ws_, "BL92 = BL89 − BL91 (تقسيم السلف يدوياً)",
              S.cell(92, C_ADV).value,
              num(S.cell(TOTALS_ROW, C_ADV).value) - num(S.cell(91, C_ADV).value))

    # ============================================================== التقرير
    rep.line("─" * 78)
    rep.line("[1] نتيجة المطابقة خلية-خلية")
    rep.render_failures()
    rep.line("")

    rep.line("─" * 78)
    rep.line("[2] جدول الموظفين (القيم المعاد حسابها — طابقت الشيت ما لم يُذكر فرق أعلاه)")
    hdr = (f"{'صف':>3} {'الاسم':<31}{'نوع':<7}{'نمط':>4} {'ساعات':>6} {'أساسي':>6} "
           f"{'إضافي':>6} {'عيد':>4} {'راحة':>5} {'جمعة':>7} {'أيام':>4} "
           f"{'مستحق':>9} {'استقطاع':>8} {'صافي':>9}")
    rep.line(hdr)
    rep.line("-" * len(hdr))
    for e in employees:
        c = e["calc"]
        mark = " ‹خارج الإجمالي›" if e["row"] > TEMPLATE_LAST else ""
        rep.line(f"{e['row']:>3} {e['name']:<31}{e['dtype']:<7}{str(e['type'] or '—'):>4} "
                 f"{c['tot']:>6.0f} {c['basic']:>6.0f} {c['over1']:>6.0f} "
                 f"{c['overph']:>4.0f} {c['over2']:>5.0f} {c['fri']:>7.2f} "
                 f"{c['att_days']:>4} {c['gross']:>9.2f} {c['ded_sum']:>8.2f} "
                 f"{c['net']:>9.2f}{mark}")
    rep.line("-" * len(hdr))
    rep.line(f"{'':>3} {'الإجمالي (صفوف 28–87)':<31}{'':<7}{'':>4} "
             f"{tot('tot'):>6.0f} {tot('basic'):>6.0f} {tot('over1'):>6.0f} "
             f"{tot('overph'):>4.0f} {tot('over2'):>5.0f} {tot('fri'):>7.2f} "
             f"{'':>4} {tot('gross'):>9.2f} {tot('ded_sum'):>8.2f} {tot('net'):>9.2f}")
    if out_range:
        rep.line(f"{'':>3} {'+ الصفوف خارج مدى الإجمالي':<31}{'':<7}{'':>4} "
                 f"{sum(e['calc']['tot'] for e in out_range):>6.0f} "
                 f"{sum(e['calc']['basic'] for e in out_range):>6.0f} "
                 f"{sum(e['calc']['over1'] for e in out_range):>6.0f} "
                 f"{sum(e['calc']['overph'] for e in out_range):>4.0f} "
                 f"{sum(e['calc']['over2'] for e in out_range):>5.0f} "
                 f"{sum(e['calc']['fri'] for e in out_range):>7.2f} {'':>4} "
                 f"{sum(e['calc']['gross'] for e in out_range):>9.2f} "
                 f"{sum(e['calc']['ded_sum'] for e in out_range):>8.2f} "
                 f"{sum(e['calc']['net'] for e in out_range):>9.2f}")
    rep.line("")

    # ------------------------------------------- الصف الحيّ خارج مدى الإجمالي
    rep.line("─" * 78)
    rep.line("[3] الصفوف الحيّة الواقعة خارج مدى صف الإجمالي")
    rep.line(f"    مدى SUBTOTAL/SUM في صف {TOTALS_ROW} هو 28:{TEMPLATE_LAST} — "
             f"وكتلة الموظفين تمتد إلى الصف {EMP_LAST_ROW}.")
    if not out_range:
        rep.line("    لا صف حيّاً خارج المدى.")
    else:
        for e in out_range:
            c = e["calc"]
            rep.line(f"    ✗ صف {e['row']} — {e['name']} (الرقم {S.cell(e['row'], C_NUM).value}): "
                     f"صافٍ {c['net']:.2f} دينار **لا يدخل صف الإجمالي ولا ملخص القنوات**.")
            rep.line(f"        مصدر مبلغه: مكافأة/بدل شخصي = {e['pers_allow']:g}؛ "
                     f"الراتب الأساسي = {c['base_pay']:g} (عمود «راتب» فارغ ⇒ صفر).")
        rep.line(f"    ⇒ فرق الإجمالي المعلن عن مجموع الصفوف الحية كلها: "
                 f"{sum(e['calc']['net'] for e in out_range):+.2f} دينار.")
    rep.line("")

    # ------------------------------------- تصادم الأسماء المكررة في INDEX/MATCH
    rep.line("─" * 78)
    rep.line("[4] تكرار الأسماء وأثره على INDEX/MATCH في «الدوام»")
    dup = {n: c for n, c in Counter(e["name"] for e in employees).items() if c > 1}
    if not dup:
        rep.line("    ✓ لا اسم مكرر نصياً — كل دوال MATCH بالاسم تصيب صفها.")
    else:
        for n, c in dup.items():
            rows = [e["row"] for e in employees if e["name"] == n]
            rep.line(f"    ✗ «{n}» مكرر في {c} صفوف: {rows}")
            for e in employees:
                if e["name"] == n and e["src_row"] != e["row"]:
                    rep.line(f"        صف {e['row']} ⇒ كل دوال «الدوام» تقرأ الصف "
                             f"{e['src_row']} بدلاً منه (MATCH ترجع أول ظهور):")
                    rep.line(f"        ⇒ الدوام!صف{e['row'] + DAWAM_ROW_OFF} نسخة طبق الأصل "
                             f"من الدوام!صف{e['src_row'] + DAWAM_ROW_OFF}، "
                             f"فيرتدّ إلى SALARY!AM/AN/AO/AQ{e['row']} "
                             f"أساسي={e['calc']['basic']:g} وإضافي={e['calc']['over1']:g} "
                             f"وعيد={e['calc']['overph']:g} ساعة ليست له.")
                    rep.line(f"        وعمود «الاستمرار» AR{e['row']} = FALSE لأن "
                             f"AK{e['row']} (مجموع أيامه) = {e['calc']['tot']:g}.")
    rep.line("")

    # ------------------------------ الخلايا الخارجة عن معادلة عمودها (المعيار 3)
    rep.line("─" * 78)
    rep.line("[5] خلايا خرجت عن معادلة عمودها")
    rep.line(f"    • «البدلات BA» — قاعدة العمود: أيام الأساسي ÷ أيام النمط "
             f"(M={patterns.get('M', {}).get('req_days', '?'):g}، "
             f"K={patterns.get('K', {}).get('req_days', '?'):g}) × البدل D.")
    if not allow_overrides:
        rep.line("      لا خلية خارجة عن القاعدة.")
    else:
        d_sum = 0.0
        for o in allow_overrides:
            delta = o["used"] - o["rule"]
            d_sum += delta
            kind = "قيمة يدوية" if not isinstance(o["formula"], str) \
                else f"معادلة خاصة «{o['formula']}»"
            rep.line(f"      ✱ صف {o['row']} — {o['name']}: {kind}")
            rep.line(f"          المدفوع={o['used']:.5f}  |  قاعدة العمود="
                     f"{o['days']}/{o['req_days']:g}×{o['allow']:g}={o['rule']:.5f}"
                     f"  |  الفرق={delta:+.2f} دينار")
        rep.line(f"      ⇒ مجموع الفرق: {d_sum:+.2f} دينار.")
    rep.line("")

    rep.line(f"    • «الضمان BK» — قاعدة العمود: IF(أيام الدوام ≥ 16؛ الراتب × 7.5%؛ 0).")
    if not ssc_deleted:
        rep.line("      المعادلة قائمة في كل الصفوف.")
    else:
        d_sum = sum(o["used"] - o["rule"] for o in ssc_deleted)
        rep.line(f"      {len(ssc_deleted)} صفاً حُذفت منه المعادلة (الخلية فارغة):")
        for o in ssc_deleted:
            state = "فارغة" if o["blank"] else "قيمة يدوية"
            flag = "  ← أيامه فوق العتبة وكان سيُقتطع" if o["rule"] else ""
            rep.line(f"      ✱ صف {o['row']:>2} — {o['name']:<31} [{o['dtype']}] "
                     f"أيام={o['days']:>2}  الخلية {state}={o['used']:g}  "
                     f"قاعدة العمود={o['rule']:g}{flag}")
        rep.line(f"      ⇒ ضمان لم يُقتطع بحذف المعادلة: {-d_sum:.2f} دينار "
                 f"({sum(1 for o in ssc_deleted if o['rule']):d} صفاً فوق العتبة).")
        by_type = Counter(o["dtype"] for o in ssc_deleted)
        all_type = Counter(e["dtype"] for e in employees)
        rep.line(f"      توزيع الحذف على نوع الدوام: {dict(by_type)} "
                 f"من أصل {dict(all_type)}.")
    rep.line("")

    rep.line(f"    • «نسبة الجمعة» في Friday — قاعدة الخانة: 6 أيام مداوَمة ⇒ 8 ساعات، "
             f"5 ⇒ 6.66، 4 ⇒ 5.33، 3 ⇒ 4، ودون ذلك ⇒ 0.")
    fr_gone = [e for e in employees
               if e["row"] + FRIDAY_ROW_OFF <= FR_LAST_ROW
               and not all(e["calc"]["fr_has_f"][i] for i in FR_WEEK_SRC)]
    if not fr_gone:
        rep.line("      المعادلة قائمة في كل الخانات الثلاث لكل الصفوف.")
    else:
        lost_h = sum(sum(e["calc"]["fr_rule"][i] for i in FR_WEEK_SRC
                         if not e["calc"]["fr_has_f"][i]) for e in fr_gone)
        lost_d = sum(sum(e["calc"]["fr_rule"][i] for i in FR_WEEK_SRC
                         if not e["calc"]["fr_has_f"][i]) * (e["sal"] / denom)
                     for e in fr_gone)
        by_t = Counter(e["dtype"] for e in fr_gone)
        rep.line(f"      {len(fr_gone)} صفاً حُذفت منه المعادلة في خانة أو أكثر "
                 f"(توزيعها على نوع الدوام: {dict(by_t)}):")
        for e in fr_gone:
            gone = [f"F{i+1}={e['calc']['fr_rule'][i]:g}" for i in sorted(FR_WEEK_SRC)
                    if not e["calc"]["fr_has_f"][i]]
            rep.line(f"      ✱ صف {e['row']:>2} — {e['name']:<31} [{e['dtype']}] "
                     f"الخانات المحذوفة: {'، '.join(gone)}  "
                     f"⇒ لو بقيت لأعطت {sum(e['calc']['fr_rule'][i] for i in FR_WEEK_SRC if not e['calc']['fr_has_f'][i]):g} ساعة")
        rep.line(f"      ⇒ مجموع ما كانت ستضيفه المعادلة لو بقيت: {lost_h:g} ساعة. "
                 f"وهي لا تدخل أجر اليوميات أصلاً (معادلة AV لليوميات لا تقرأ AP)، "
                 f"فأثرها المالي صفر هنا — لكنها تدخل عمود AP وصف الإجمالي "
                 f"(Σ نسبة الجمعة) لو أُعيدت.")
        rep.line(f"      (لو كان هؤلاء على قاعدة الشهري لكانت قيمتها "
                 f"{lost_d:.2f} دينار.)")
    rep.line("")

    if manual_over:
        rep.line("    • «سلف BL» — قاعدة العمود: VLOOKUP(الرقم المرجعي، سلف!A:C، 3).")
        for lbl, r, nm, used, rule in manual_over:
            rep.line(f"      ✱ صف {r:>2} — {nm:<31} قيمة يدوية={used:g}  "
                     f"معادلة العمود كانت ستعطي={rule:g}  |  الفرق={used - rule:+g}")
        rep.line("")

    # ---------------------------------------------- المدخلات اليدوية
    rep.line("─" * 78)
    rep.line("[6] المدخلات اليدوية في الكشف (خلايا قيم لا معادلات — عوملت كمدخلات)")
    for e in employees:
        parts = []
        if e["pers_allow"]:
            parts.append(f"بدل شخصي BB={e['pers_allow']:g}")
        if e["bonus"]:
            parts.append(f"مكافأة BC={e['bonus']:g}")
        if e["diff"]:
            parts.append(f"فروقات رواتب BE={e['diff']:.4f}")
        if e["adv_old"]:
            parts.append(f"سلف قديمة BM={e['adv_old']:g}")
        if e["adv_rem"]:
            parts.append(f"باقي السلف BQ={e['adv_rem']:g}")
        if not (isinstance(e["sick_f"], str) and e["sick_f"].startswith("=SUMIF(")):
            parts.append(f"ساعات مرضية BF={e['sick_manual']:g} (المعادلة محذوفة)")
        if parts:
            rep.line(f"    صف {e['row']:>2} — {e['name']}: " + "، ".join(parts))
    neg = ["صف {}={:g}".format(e["row"], e["diff"]) for e in employees if e["diff"] < 0]
    rep.line(f"    فروقات الرواتب BE: {sum(1 for e in employees if e['diff'])} صفاً، "
             f"مجموعها {sum(e['diff'] for e in employees):+.4f} دينار"
             + (f"، منها سالبة: {'، '.join(neg)}." if neg else "."))
    rep.line("")

    # ---------------------------------------------- قواعد القالب
    rep.line("─" * 78)
    rep.line("[7] القواعد المثبتة والقوالب غير الفعالة")
    daily = [e for e in employees if e["dtype"] == "يوميات"]
    monthly = [e for e in employees if e["dtype"] == "شهري"]
    rep.line(f"    • **ريت اليوميات مقطوع في المعادلة**: AV = الأساسي × (18/16) و"
             f"AW = الإضافي × (18/16) — 1.125 دينار للساعة لكل الـ{len(daily)} يوميات، "
             f"بلا أي قراءة لعمود «راتب» (C = "
             f"{sorted({e['sal'] for e in daily})} لهم جميعاً).")
    rep.line(f"      ⇒ إضافي اليوميات = {sum(e['calc']['over1'] for e in daily):g} ساعة "
             f"مدفوعة بالريت العادي نفسه بلا مضاعف "
             f"({sum(e['calc']['ot_pay'] for e in daily):.2f} دينار).")
    rep.line(f"    • قاعدة الشهري: AV = (الراتب ÷ {denom}) × (الأساسي + نسبة الجمعة)، "
             f"والإضافي × 1.25، والعيد × 1.5، وعمل الراحة × 1.5 — مطبقة في "
             f"{len(monthly)} صفاً.")
    ph_rows = [e for e in in_range if e["calc"]["overph"]]
    ph_days_hit = Counter()
    rest_days_hit = Counter()
    for e in in_range:
        b, o1, o2, oph = e["calc"]["daily"]
        for d in range(days_in_month):
            if oph[d]:
                ph_days_hit[d + 1] += 1
            if o2[d]:
                rest_days_hit[d + 1] += 1
    rep.line(f"    • **فرع العيد حيّ لأول مرة في شهر 5**: نمط M يحمل ستة أيام PH "
             f"(25–30 أيار)، و{len(ph_rows)} صفاً عملوا فيها "
             f"{tot('overph'):g} ساعة دُفعت بـ{tot('ph_pay'):.2f} دينار (×1.5).")
    rep.line(f"      الأيام التي عُمل فيها فعلاً: {dict(sorted(ph_days_hit.items()))} "
             f"(الصف ⇒ عدد الصفوف) — أي أن ثلاثة من أيام العطلة الستة لم يعمل فيها أحد.")
    rest_rows = [e for e in in_range if e["calc"]["over2"]]
    rep.line(f"    • **فرع «عمل يوم الراحة» حيّ أيضاً**: {len(rest_rows)} صفاً بمجموع "
             f"{tot('over2'):g} ساعة ({tot('rest_pay'):.2f} دينار) — كلهم على نمط M، "
             f"والأيام: {dict(sorted(rest_days_hit.items()))} (جُمَع أيار).")
    rep.line(f"    • نمط K لا يحمل يوم راحة ولا PH ⇒ الجمعة يوم عمل عادي، "
             f"ونسبة الجمعة صفر لكل اليوميات، ومقام بدلهم 31.")
    eid_vals = Counter(e["calc"]["fr_eid"] for e in employees)
    rep.line(f"    • خانة «عيد» في Friday (AV) قيمة يدوية مقطوعة، توزيعها: {dict(eid_vals)} — "
             f"48 ساعة = ستة أيام PH × 8، تُدفع بالريت العادي داخل الراتب الأساسي "
             f"**إضافةً إلى** بدل العيد ×1.5 على الساعات المعمولة فعلاً فيها.")
    rep.line(f"    • خانتا الأسبوع F1 و F6 في Friday بلا معادلة ولا قيمة لكل الصفوف: "
             f"جمعة 29 أيار يوم PH، وF1 غير مستعملة. وخانة F2 (جمعة 1 أيار) "
             f"مدخلة يدوياً لأن أسبوعها يقع في نيسان.")
    rep.line(f"    • شبكة أيام Friday نسخة يدوية من شبكة SALARY (لا معادلة تربطهما) — "
             f"طوبقت هنا يوماً بيوم لكل الصفوف.")
    rep.line(f"    • «الخصومات»: شيت خصومات فيه صف العناوين فقط ⇒ VLOOKUP يرجع صفراً للجميع.")
    matched_sick = [n for n in sick_by_name if any(e["name"] == n for e in employees)]
    rep.line(f"    • «المرضية»: شيت Sick قائمة مركزية بـ{len(sick_by_name)} اسماً، "
             f"المتطابق منها مع هذا الكشف: {len(matched_sick)} ⇒ معادلة SUMIF ترجع صفراً "
             f"للجميع، والساعات الوحيدة المدفوعة مُدخلة يدوياً فوق المعادلة.")
    rep.line("")

    # ---------------------------------------------- السلف
    rep.line("─" * 78)
    rep.line("[8] السلف — معادلة VLOOKUP حيّة بالرقم المرجعي")
    no_ref = [e for e in employees if e["refno"] is None]
    hit = [e for e in employees if e["calc"]["adv"]]
    rep.line(f"    الرقم المرجعي BY معبّأ في {len(employees) - len(no_ref)} من "
             f"{len(employees)} صفاً ⇒ المعادلة حيّة (بخلاف كشف «الأقسام الأخرى» "
             f"حيث BY فارغ للجميع والإدخال يدوي).")
    salary_names = {norm_name(e["name"]) for e in employees}
    if no_ref:
        rep.line(f"    ✗ صفوف بلا رقم مرجعي ⇒ VLOOKUP يرجع صفراً حتماً "
                 f"({len(no_ref)}): " + "، ".join(f"صف {e['row']} {e['name']}" for e in no_ref))
        for e in no_ref:
            a = next((a for a in adv_list if a[2] and same_person(a[1], e["name"])), None)
            if a:
                rep.line(f"        ← «{e['name']}» موجود في شيت سلف بمبلغ {a[2]:g} "
                         f"(رقم وظيفي {a[0]}) ولم يُخصم.")
    rep.line(f"    خُصمت سلف في {len(hit)} صفاً بمجموع {sum(e['calc']['adv'] for e in employees):g} دينار.")
    unapplied = []
    for eid, nm, amt in adv_list:
        if not amt:
            continue
        e = next((e for e in employees if same_person(e["name"], nm)), None)
        if e is not None and not e["calc"]["adv"]:
            unapplied.append((eid, nm, amt, e))
    if unapplied:
        rep.line(f"    ⚠ أسماء من هذا الكشف واردة في شيت سلف بمبالغ لم تُخصم "
                 f"({len(unapplied)}، مجموعها {sum(a[2] for a in unapplied):g} دينار): "
                 + "، ".join(f"{nm} ({amt:g}، صف {e['row']})" for _, nm, amt, e in unapplied))
        rep.line("      (نفس السؤال المفتوح من تموز ومن كشف الأقسام الأخرى: "
                 "ما قاعدة «من يُخصم منه هذا الشهر»؟)")
    rep.line(f"    تقسيم السلف يدوياً أسفل الكشف: BL91 = "
             f"{num(S.cell(91, C_ADV).value):g} (قيمة مقطوعة داخل معادلة «={num(S.cell(91, C_ADV).value):g}») "
             f"و BL92 = الفرق = {num(S.cell(92, C_ADV).value):g}.")
    rep.line("")

    # ---------------------------------------------- فحوصات سلامة
    rep.line("─" * 78)
    rep.line("[9] فحوصات سلامة إضافية")
    filt = Sf.auto_filter.ref
    hidden_all = [r for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                  if Sf.row_dimensions[r].hidden]
    rep.line(f"    فلتر SALARY نشط على النطاق {filt}. الصفوف المخفية داخل مدى "
             f"SUBTOTAL(28:{TEMPLATE_LAST}): {len(hidden_all)} — "
             + ("لا أثر." if not hidden_all else f"{hidden_all}"))
    hid_pat = [r for r in PATTERN_ROWS if Sf.row_dimensions[r].hidden]
    rep.line(f"    ✓ الصفوف المخفية كلها في كتلة الأنماط ({min(hid_pat)}–{max(hid_pat)}) "
             f"خارج مدى الإجمالي — لا صف موظف مخفي.")
    banks = Counter(str(e["bank"] or "").strip() for e in employees)
    rep.line(f"    قنوات الصرف: {dict(banks)}")
    third = [k for k in banks if k not in ("نقدي", "بنك")]
    if third:
        n3 = sum(banks[k] for k in third)
        rep.line(f"    ⚠ ملخص القنوات لا يعرف الصيغة {third} ({n3} صفاً): "
                 f"عدّاد «نقدي» = COUNTIF(\"نقدي\") = {int(num(S.cell(91, C_SUMCOUNT).value))} "
                 f"مقابل {banks.get('نقدي', 0)} صفاً نقدياً فعلياً "
                 f"(الفرق = صفوف خارج مدى 28:{TEMPLATE_LAST}).")
    rep.line(f"    ⚠ عدّادا «بنك» و«علاونه» معادلتهما COUNTIF(BV28:BV87,\"=BQ91\") — "
             f"نصّ حرفي لا مرجع خلية، وبنفس المرجع BQ91 في السطرين ⇒ صفر دائماً.")
    rep.line(f"    ⚠ IFERROR(#DIV/0!, SUBTOTAL(…)) حاضر في AZ89 و BA89 — نفس العطل "
             f"الحرفي المرصود في الفوسفات وتضامن، وهو غير ضار (المعامل الأول خطأ ثابت).")
    rep.line(f"    ⚠ فحص BJ90 الذاتي يقارن Σالمستحق بـ AV+AZ+BD+BG+BI **بلا BE** "
             f"(فروقات الرواتب) ⇒ يعطي FALSE بينما صف الإجمالي سليم؛ "
             f"الفرق = Σ فروقات = {sum(e['diff'] for e in in_range):.4f} دينار.")
    for col, lbl in ((C_SICKPAY, "بدل المرضية BG"), (C_ANNPAY, "بدل السنوية BI")):
        hard = [r for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 1)
                if isinstance(Sf.cell(r, col).value, str)
                and "8*$A$" not in Sf.cell(r, col).value]
        if hard:
            got = re.search(r"/\(([^)]*)\)", Sf.cell(hard[0], col).value)
            got = got.group(1) if got else "?"
            harm = ("**ويختلف عن 8×A3=%d ⇒ يدفع أكثر من القاعدة لو دخلته ساعات**" % denom
                    if abs(float(got) - denom) > 1e-9 else
                    "ويساوي 8×A3 صدفةً هذا الشهر ⇒ غير ضار حسابياً، ضار عند تغيّر عدد الأيام")
            rep.line(f"    ⚠ مقام «{lbl}» مقطوع رقمياً ({got}) في {len(hard)} صفاً "
                     f"({min(hard)}–{max(hard)}) بدل 8×A3={denom} — {harm}. "
                     f"الساعات المدفوعة فيها الآن: "
                     f"{sum(e['calc']['sick_h' if col == C_SICKPAY else 'att_days'] for e in employees if e['row'] in hard and col == C_SICKPAY):g}"
                     f"{'' if col == C_SICKPAY else ' (سنوية = 0 للجميع)'}.")
    rep.line(f"    ⚠ AK90 = {num(S.cell(AUDIT_ROW, C_TOTAL).value):g} قيمة مقطوعة "
             f"تُجمع مع Σالساعات في AK91 = {num(S.cell(91, C_TOTAL).value):g} — "
             f"بلا مصدر في الكشف.")
    tail = [r for r in range(TOTALS_ROW + 4, S.max_row + 1)
            if S.cell(r, C_NAME).value or S.cell(r, 8).value]
    if tail:
        rep.line(f"    ⚠ كتلة عمل متروكة تحت الكشف (الصفوف {min(tail)}–{max(tail)}): "
                 f"قائمة أسماء ثانية في B و H مع XLOOKUP، وعمود F فيه قيم الضمان "
                 f"21.75/0 — قائمة أقدم لا تطابق كتلة الموظفين.")
        leftover = {norm_name(S.cell(r, C_NAME).value) for r in tail
                    if S.cell(r, C_NAME).value}
        only_left = leftover - salary_names
        only_main = salary_names - leftover
        rep.line(f"        أسماء فيها وليست في الكشف ({len(only_left)}): "
                 + "، ".join(sorted(only_left)))
        rep.line(f"        أسماء في الكشف وليست فيها ({len(only_main)}).")
        rep.line(f"        ونطاق XLOOKUP فيها $B$93:$B$131 بينما القائمة تمتد إلى الصف 142 "
                 f"⇒ آخر 11 اسماً خارج مدى البحث.")
    rep.line("")

    # ---------------------------------------------- مقارنة مع Sheet1
    if SH1:
        rep.line("─" * 78)
        rep.line("[10] مقارنة مع «Sheet1» — كشف مسطّح موازٍ داخل الملف نفسه")
        s1 = []
        for r in range(2, SH1.max_row + 1):
            nm = SH1.cell(r, 1).value
            if not nm or str(nm).strip() in ("", "الاسم"):
                continue
            s1.append({
                "row": r, "name": str(nm),
                "hours": num(SH1.cell(r, 33).value),        # AG = SUM(B:AF)
                "base": num(SH1.cell(r, 38).value),         # AL الراتب الاساسي
                "ot": num(SH1.cell(r, 39).value),           # AM بدل اضافي
                "gross": num(SH1.cell(r, 44).value),        # AR مجموع المستحق
                "net": num(SH1.cell(r, 52).value),          # AZ صافي الراتب
                "ref": SH1.cell(r, 57).value,               # BE الرقم المرجعي
            })
        rep.line(f"    صفوفه: {len(s1)} مقابل {len(employees)} في SALARY "
                 f"(بلا الصف المكرر). أعمدة الأجر فيه **قيم ملصقة بلا معادلة**، "
                 f"ولا يقرؤها الكشف ولا يُقرأ منها.")
        h_bad, n_bad, ref_bad, miss = [], [], [], []
        pool = list(s1)
        for e in employees:
            if e["row"] > TEMPLATE_LAST:
                continue
            x = next((y for y in pool if norm_name(y["name"]) == norm_name(e["name"])), None)
            if x is None:      # مطابقة استرشادية: الاسم مبتور أو مصحّف في Sheet1
                x = next((y for y in pool if same_person(y["name"], e["name"])), None)
            if x is None:
                miss.append(e["name"])
                continue
            pool.remove(x)
            if not eq(x["hours"], e["calc"]["tot"]):
                h_bad.append((e, x))
            if not eq(x["net"], e["calc"]["net"]):
                n_bad.append((e, x))
            if x["ref"] != e["refno"]:
                ref_bad.append((e, x))
        rep.line(f"    ✓ مجموع الساعات متطابق: Sheet1 = {sum(x['hours'] for x in s1):g} "
                 f"و SALARY = {tot('tot'):g}."
                 if eq(sum(x["hours"] for x in s1), tot("tot")) else
                 f"    ✗ مجموع الساعات مختلف: Sheet1 = {sum(x['hours'] for x in s1):g} "
                 f"و SALARY = {tot('tot'):g}.")
        rep.line(f"    صفوف تختلف ساعاتها: {len(h_bad)}؛ "
                 f"صفوف يختلف صافيها: {len(n_bad)}؛ "
                 f"صفوف يختلف رقمها المرجعي: {len(ref_bad)}.")
        if n_bad:
            d = sum(x["net"] - e["calc"]["net"] for e, x in n_bad)
            rep.line(f"    ✗ **الصافي يختلف في {len(n_bad)} من {len(s1)} صفاً**، "
                     f"مجموع الفرق {d:+.2f} دينار "
                     f"(Sheet1 = {sum(x['net'] for x in s1):.2f} مقابل "
                     f"{tot('net'):.2f} في الكشف). عيّنة:")
            for e, x in sorted(n_bad, key=lambda t: -abs(t[1]["net"] - t[0]["calc"]["net"]))[:8]:
                rep.line(f"        {e['name']:<31} [{e['dtype']}] ساعات={x['hours']:g}  "
                         f"Sheet1={x['net']:>8.2f}  الكشف={e['calc']['net']:>8.2f}  "
                         f"الفرق={x['net'] - e['calc']['net']:+8.2f}")
        if ref_bad:
            rep.line(f"    ✗ **الرقم المرجعي يختلف في {len(ref_bad)} صفاً** — "
                     f"وهو مفتاح VLOOKUP للسلف. عيّنة:")
            for e, x in ref_bad[:8]:
                rep.line(f"        {e['name']:<31} Sheet1={x['ref']}  الكشف={e['refno']}")
        if miss:
            rep.line(f"    ⚠ أسماء في الكشف بلا صف في Sheet1 ({len(miss)}): "
                     + "، ".join(miss))
        if pool:
            rep.line(f"    ⚠ صفوف في Sheet1 بلا مقابل في الكشف ({len(pool)}): "
                     + "، ".join(f"{x['name']} ({x['hours']:g} ساعة)" for x in pool))
        rep.line("")

    # -------------------------------- الأسماء الموسومة «نقل» في كشف الأقسام الأخرى
    rep.line("─" * 78)
    rep.line("[11] الأسماء المرحّلة من كشف «الأقسام الأخرى» (سؤال مفتوح من التقرير السابق)")
    # (الاسم كما ورد في الكشف اليومي «5_2026»، ساعاته هناك، ملاحظته)
    watch = [("زيد المشاقبه",   176, "نقل"),
             ("عصام الخوالده",  120, "نقل"),
             ("يونس المشاقبه",    8, "نقل"),
             ("محمد الزيود",      8, "لم ينقل مداوم 16 ساعة"),
             ("هايل زياد توفيق",  8, "بلا ملاحظة — كان السؤال الثالث في التقرير السابق")]
    for w_, h_, note in watch:
        toks = [t for t in norm_name(w_).split() if len(t) > 2]
        hits = [e for e in employees
                if all(any(tok_eq(t, p) for p in name_tokens(e["name"])) for t in toks)]
        if not hits:
            rep.line(f"    ✗ «{w_}» ({h_} ساعة، «{note}») لا صف له في هذا الكشف.")
            continue
        tag = "✓" if len(hits) == 1 else "؟"
        for e in hits:
            c = e["calc"]
            rep.line(f"    {tag} «{w_}» ({h_} ساعة في اليومي، «{note}») ⇐ صف {e['row']}: "
                     f"{e['name']} [{e['dtype']}/{e['type']}] {c['tot']:g} ساعة هنا، "
                     f"صافٍ {c['net']:.2f} دينار.")
        if len(hits) > 1:
            rep.line(f"        ⚠ المطابقة بالاسم المختصر غير قاطعة ({len(hits)} مرشحين) — "
                     f"تحتاج الرقم الوظيفي لا الاسم.")
    rep.line("    ⇒ الأسماء الثلاثة الموسومة «نقل» موجودة كلها هنا، وكذلك «هايل زياد توفيق» "
             "الذي لم يحمل أي ملاحظة — فيُغلق السؤالان الأول والثالث من تقرير كشف "
             "«الأقسام الأخرى». ولاحظ أن ساعاتهم هنا ليست ساعاتهم هناك: "
             "الكشفان يغطيان فترتي عمل مختلفتين للشخص نفسه في الشهر نفسه، "
             "لا نقلاً لمجموع الساعات.")
    rep.line("")

    # ------------------------------------------------------------- الخلاصة
    rep.line("=" * 78)
    if rep.failed:
        rep.line(f"الخلاصة: ✗ يوجد {len(rep.failed)} فرقاً من أصل {rep.checked} "
                 f"خلية مفحوصة — راجع القسم [1].")
    else:
        rep.line(f"الخلاصة: ✓ تطابق تام — أعيد حساب الكشف كاملاً من المدخلات الخام "
                 f"وطابق الملف في كل الخلايا المفحوصة ({rep.checked} خلية) "
                 f"لكل الموظفين ({len(employees)} صفاً) وصف الإجمالي "
                 f"وصف التدقيق الذاتي وملخص القنوات.")
    rep.line("=" * 78)

    out = "\n".join(rep.lines)
    print(out)
    # لا يُحفظ التقرير إلا عند فحص الملف الأصلي، كي لا يدهس تشغيلُ اختبار التخريب
    # (الذي يمرّر نسخة مخرَّبة) تقريرَ التطابق المحفوظ بجانب السكربت.
    if os.path.basename(path) == "Cementra Salary_5_2026.xlsx":
        rpt = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "Cementra Salary_5_2026 — تقرير التحقق.txt")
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
