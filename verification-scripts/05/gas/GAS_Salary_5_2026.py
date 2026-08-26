#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: GAS_Salary_5_2026.xlsx  (مشروع الغاز — نمطا شفتات تناوبيان)
==============================================================================
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (كتلة الأنماط + ساعات كل موظف
يوماً بيوم + المدخلات اليدوية) ثم يقارن الناتج بكل خلية محسوبة في الملف:

  SALARY  : الساعات، المطلوب، الأساسي/الإضافي/العيد/الراحة (ساعات)، نسبة الجمعة،
            الاستمرار، الراتب الأساسي، بدلات الإضافي الثلاثة، البدلات،
            مرضية/سنوية، المستحق، الضمان، السلف، الاستقطاعات، الصافي، صافي
            البنك، أيام الدوام، صف الإجمالي، صف التدقيق الذاتي، وملخص القنوات.
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph) خلية خلية
            لكل يوم ولكل موظف + مجاميعها + الفعلي والروستر + 37 عمود مرآة.
  Friday  : شبكة الأيام، خانات الأسابيع الست، ومجاميعها (كلها ميتة في هذا الملف).

القواعد المكتشفة المطبقة هنا:
  * أربعة أنماط: GAS1 = 13 يوماً/156 ساعة، GAS2 = 12 يوماً/144 ساعة (12 ساعة
    تناوبي متعاكسان)، K = 31 يوماً/248 ساعة بلا راحة ولا PH، M = 25 يوماً/200
    ساعة. المستعمل فعلاً: GAS1 و GAS2 و K فقط.
  * كلا نمطي الغاز يحملان ستة أيام PH (25–30 أيار)، ونمط K لا يحمل أياً منها.
  * التصنيف اليومي (كما في كل الكشوف السابقة): أساسي = MIN(الفعلي، روستر
    اليوم)؛ إضافي = الفائض؛ يوم روستره صفر/فارغ وعمل فيه ⇒ «عمل يوم راحة»؛
    يوم PH ⇒ عيد.
  * **قاعدة الشفتات**: AV = (الأساسي + Friday!AX) × (الراتب ÷ المطلوب) —
    أي مقام النمط (156 أو 144)، لا المقام التقويمي.
  * **لكن الإضافي والعيد والراحة للشفتات على المقام التقويمي 248**:
    AW = الإضافي × (الراتب ÷ 248) × 1.25، AX = العيد × (الراتب ÷ 248) × 1.5،
    AY = الراحة × (الراتب ÷ 248) × 1.25 ⇒ ساعة الإضافي أرخص من ساعة الأساسي.
  * **قاعدة اليوميات هنا تطبيق ثالث مختلف**: AV = (الأساسي ÷ 8) × 14 —
    أي 14 ديناراً لليوم و1.75 للساعة، ولا يُقرأ عمود «راتب» (290). وإضافيهم
    AW = عدد الساعات نفسه (دينار للساعة) — أي أرخص من ساعتهم العادية.
  * البدلات = أيام «الأساسي > 0» ÷ أيام النمط (GAS1=13، GAS2=12، K=31) × البدل D.
  * الضمان معادلة حيّة: IF(COUNT(F:AJ) > 8، الراتب × 7.5%، 0) — عتبة «> 8 أيام»
    مطبقة في الصفوف 28–46 بينما بقية القالب (47–80) ما زالت على «> 16».
  * السلف VLOOKUP بالرقم المرجعي على شيت «سلف» — محذوفة من أربعة صفوف.
  * «باقي السلف» BQ معادلته VLOOKUP بعمود رقم 4 على نطاق من ثلاثة أعمدة (A:C)
    ⇒ #REF! دائماً ⇒ صفر لكل الصفوف.
  * صافي البنك = TRUNC(الصافي، 2).

الاستعمال:
  python3 "GAS_Salary_5_2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بجانبه ثم في docs/files-sent-from-them)

المخرجات: تقرير على الشاشة + ملف «GAS_Salary_5_2026 — تقرير التحقق.txt»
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
EMP_LAST_ROW    = 44                 # آخر صف موظف (17 صفاً)
PATTERN_ROWS    = range(4, 27)       # كتلة الأنماط أعلى SALARY (مخفية)
TOTALS_ROW      = 88                 # صف الإجمالي
TEMPLATE_LAST   = 87                 # آخر صف يدخل في مدى SUBTOTAL/SUM
AUDIT_ROW       = 89                 # صف التدقيق الذاتي
DAWAM_ROW_OFF   = -26                # صف الموظف في «الدوام» = صفه في SALARY − 26
FRIDAY_ROW_OFF  = -1                 # صفه في Friday = صفه في SALARY − 1
EPS             = 1e-9               # سماحية المقارنة العددية (نسبية ومطلقة)
DAILY_DAY_RATE  = 14                 # ريت يوم اليوميات المقطوع داخل معادلة AV
LEFTOVER_FIRST  = 91                 # أول صف في كتلة الضمان اليدوية المتروكة
LEFTOVER_LAST   = 105                # آخر صف فيها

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
SUM_ROWS = {90: "نقدي", 91: "بنك", 92: "علاونه"}
C_SUMLABEL, C_SUMCOUNT = 69, 70      # BQ (اسم القناة) و BR (العدّاد)
SUBTOT_DUP_ROW = 93                  # BP93 نسخة ثانية من SUBTOTAL الصافي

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
FR_SHIFT  = 50                       # AX — العمود الذي تجمعه معادلة الشفتات (فارغ)
FR_ALLOW, FR_PATDAYS, FR_TYPE = 3, 4, 5                 # C ← SALARY!D ، D، E
FR_FIRST_ROW, FR_LAST_ROW = 27, 86   # كتلة الموظفين في Friday
FR_TOTALS_ROW = 87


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
    """تساوي مقطعين: نصاً، أو كأحرف مرتبة (يلتقط قلب الحروف)."""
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
    name = "GAS_Salary_5_2026.xlsx"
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
    denom = 8 * days_in_month          # المقام التقويمي = 248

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
            # مقام البدل: عمود C في كتلة الأنماط = COUNT(F:AJ) لصف النمط
            "req_days": num(S.cell(r, C_SAL).value),
            # عمود D في Friday يعدّ بـ COUNTIF(">0") لا COUNT — يفترقان عند روستر فيه صفر
            "days_gt0": sum(1 for v in day_vals if is_num(v) and v > 0),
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
    sick_rows = []
    if SK:
        for r in range(2, SK.max_row + 1):
            nm = SK.cell(r, 2).value
            if nm:
                sick_by_name[str(nm)] += num(SK.cell(r, 3).value)
                sick_rows.append((SK.cell(r, 1).value, str(nm), num(SK.cell(r, 3).value)))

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
            "sal": num(S.cell(r, C_SAL).value),
            "allow": num(S.cell(r, C_ALLOW).value),
            "type": S.cell(r, C_TYPE).value,
            "dtype": str(S.cell(r, C_DTYPE).value or ""),  # يوميات / شهري / شفتات
            "daily": [S.cell(r, DAY0 + d).value for d in range(days_in_month)],
            # مدخلات يدوية / معادلات يُتحقق من بقائها
            "allow_f": Sf.cell(r, C_ALLOWP).value,
            "pers_allow": num(S.cell(r, C_ALLOWPERS).value),
            "bonus": num(S.cell(r, C_BONUS).value),
            "diff": num(S.cell(r, C_DIFF).value),
            "sick_f": Sf.cell(r, C_SICKH).value,
            "sick_manual": num(S.cell(r, C_SICKH).value),
            "ann_hours": num(S.cell(r, C_ANNH).value),
            "ssc_f": Sf.cell(r, C_SSC).value,
            "adv_f": Sf.cell(r, C_ADV).value,
            "dedsum_f": Sf.cell(r, C_DEDSUM).value,
            "adv_old": num(S.cell(r, C_ADVOLD).value),
            "refno": S.cell(r, C_REFNO).value,
            "bank": S.cell(r, C_BANK).value,
            "hidden": bool(Sf.row_dimensions[r].hidden),
            "src_row": first_row_of.get(name, r),
        })

    rep = Reporter()
    rep.line("=" * 78)
    rep.line("تقرير التحقق — GAS_Salary_5_2026.xlsx  (مشروع الغاز — نمطا شفتات تناوبيان)")
    rep.line("=" * 78)
    rep.line(f"الملف: {path}")
    rep.line(f"الشهر: 5/2026 — {days_in_month} يوماً (المقام التقويمي = {denom})")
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
    allow_overrides, ssc_over, adv_gone, sick_over, dedsum_gone = [], [], [], [], []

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

        # --- نسبة الجمعة: شبكة Friday كلها فارغة في هذا الملف --------------
        # (تُقرأ لا تُفترض: أي قيمة في الخانات الست تدخل الحساب كما هي)
        fr_slots = [num(FR.cell(fr_row, FR_W0 + i).value) if fr_row <= FR_LAST_ROW else 0.0
                    for i in range(6)]
        fr_weeks_sum = sum(fr_slots)
        fr_eid = num(FR.cell(fr_row, FR_EID).value) if fr_row <= FR_LAST_ROW else 0.0
        fri_calc = fr_weeks_sum + fr_eid                       # Friday!AU ⇒ SALARY!AP
        # معادلة الشفتات تجمع Friday!AX لا AU — عمود لا وجود لعنوانه أصلاً
        fr_shift = num(FR.cell(fr_row, FR_SHIFT).value) if fr_row <= FR_LAST_ROW else 0.0

        # --- معادلات الدفع -----------------------------------------------
        sal, dt = e["sal"], e["dtype"]
        if dt == "شهري":
            base_pay = (sal / denom) * (tot_basic + fri_calc)
        elif dt == "يوميات":
            base_pay = (tot_basic / 8) * DAILY_DAY_RATE
        else:                                        # شفتات وما عداه
            base_pay = (tot_basic + fr_shift) * (sal / req) if req else 0.0

        # الإضافي/العيد/الراحة كلها على المقام التقويمي 248 — حتى للشفتات
        if dt in ("شهري", "شفتات"):
            ot_pay = tot_over1 * (sal / denom) * 1.25
        else:
            ot_pay = tot_over1                        # يوميات: الساعة بدينار

        ph_pay = tot_overph * (sal / denom * 1.5)     # AX — بلا فرع لنوع الدوام
        if dt == "شهري":
            rest_pay = tot_over2 * (sal / denom * 1.5)
        elif dt == "شفتات":
            rest_pay = tot_over2 * (sal / denom * 1.25)
        else:
            rest_pay = tot_over2                      # يوميات: الساعة بدينار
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
        sick_rule = sick_by_name.get(e["name"], 0.0)
        sick_h = sick_rule if sick_by_formula else e["sick_manual"]
        if not sick_by_formula:
            sick_over.append({"row": r, "name": e["name"], "used": e["sick_manual"],
                              "rule": sick_rule, "sal": sal})
        sick_pay = sick_h / denom * sal / 3
        ann_pay  = e["ann_hours"] / denom * sal / 3

        gross = base_pay + ot_sum + allow_sum + e["diff"] + sick_pay + ann_pay

        # --- الاستقطاعات ---------------------------------------------------
        ssc_by_formula = isinstance(e["ssc_f"], str) and e["ssc_f"].startswith("=IF(COUNT(")
        ssc_thr = 8
        if ssc_by_formula:
            m = re.search(r">(\d+)", e["ssc_f"])
            ssc_thr = int(m.group(1)) if m else 8
        ssc_rule = sal * 0.075 if att_days > ssc_thr else 0.0
        ssc = ssc_rule if ssc_by_formula else num(S.cell(r, C_SSC).value)
        if not ssc_by_formula:
            ssc_over.append({"row": r, "name": e["name"], "days": att_days,
                             "rule": ssc_rule, "used": ssc,
                             "blank": e["ssc_f"] is None, "dtype": dt})

        adv_by_formula = isinstance(e["adv_f"], str) and e["adv_f"].startswith("=IFERROR(VLOOKUP(")
        adv_rule = adv_by_id.get(e["refno"], 0.0) if e["refno"] is not None else 0.0
        adv = adv_rule if adv_by_formula else num(S.cell(r, C_ADV).value)
        if not adv_by_formula:
            adv_gone.append({"row": r, "name": e["name"], "used": adv, "rule": adv_rule,
                             "refno": e["refno"], "blank": e["adv_f"] is None})

        ded_lookup = ded_by_name.get(e["name"], 0.0)
        dedsum_by_formula = isinstance(e["dedsum_f"], str) and e["dedsum_f"].startswith("=BM")
        ded_rule = e["adv_old"] + adv + ssc + ded_lookup
        ded_sum = ded_rule if dedsum_by_formula else num(S.cell(r, C_DEDSUM).value)
        if not dedsum_by_formula:
            dedsum_gone.append({"row": r, "name": e["name"], "used": ded_sum, "rule": ded_rule})
        net = gross - ded_sum
        net_bank = trunc2(net)
        # BQ: VLOOKUP بعمود 4 على نطاق A:C (ثلاثة أعمدة) ⇒ #REF! ⇒ IFERROR ⇒ 0
        adv_rem = 0.0

        e["calc"] = {
            "tot": tot_hours, "req": req, "basic": tot_basic, "over1": tot_over1,
            "overph": tot_overph, "fri": fri_calc, "over2": tot_over2,
            "cont": eq(tot_basic + tot_over1 + tot_over2 + tot_overph, tot_hours),
            "base_pay": base_pay, "ot_pay": ot_pay, "ph_pay": ph_pay,
            "rest_pay": rest_pay, "ot_sum": ot_sum, "allow_p": allow_p,
            "allow_rule": allow_rule, "allow_sum": allow_sum, "sick_h": sick_h,
            "sick_pay": sick_pay, "ann_pay": ann_pay, "gross": gross,
            "ssc": ssc, "ssc_rule": ssc_rule, "ssc_thr": ssc_thr, "adv": adv,
            "adv_rule": adv_rule, "ded_lookup": ded_lookup,
            "ded_sum": ded_sum, "net": net, "net_bank": net_bank,
            "att_days": att_days, "basic_days": basic_days, "adv_rem": adv_rem,
            "fr_slots": fr_slots, "fr_weeks_sum": fr_weeks_sum, "fr_eid": fr_eid,
            "daily": (basic, over1, over2, overph), "roster": roster,
        }

        # ============================================== المقارنة — SALARY
        w = f"SALARY!صف{r} ({e['name']})"
        rep.check(w, "مجموع الساعات AK", S.cell(r, C_TOTAL).value, tot_hours)
        rep.check(w, "المطلوب AL", S.cell(r, C_REQ).value, req)
        rep.check(w, "الأساسي AM", S.cell(r, C_BASIC).value, tot_basic)
        rep.check(w, "الإضافي 1.25 (ساعات) AN", S.cell(r, C_OT).value, tot_over1)
        rep.check(w, "العيد/PH (ساعات) AO", S.cell(r, C_EID).value, tot_overph)
        rep.check(w, "نسبة الجمعة AP", S.cell(r, C_FRI).value, fri_calc)
        rep.check(w, "عمل يوم الراحة (ساعات) AQ", S.cell(r, C_REST).value, tot_over2)
        rep.check(w, "الاستمرار AR", S.cell(r, C_CONT).value, e["calc"]["cont"], kind="bool")
        rep.check(w, "نوع الدوام AU", S.cell(r, C_DTYPE).value, dt, kind="text")
        rep.check(w, "الراتب الأساسي AV", S.cell(r, C_BASEPAY).value, base_pay)
        rep.check(w, "بدل الإضافي AW", S.cell(r, C_OTPAY).value, ot_pay)
        rep.check(w, "بدل العيد/PH AX", S.cell(r, C_PHPAY).value, ph_pay)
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
        rep.check(w, "باقي السلف BQ (VLOOKUP بعمود خارج المدى)",
                  S.cell(r, C_ADVREM).value, adv_rem)
        rep.check(w, "صافي البنك BU", S.cell(r, C_NETBANK).value, net_bank)
        rep.check(w, "الاسم المكرر BW", S.cell(r, C_NAME2).value, e["name"], kind="text")
        rep.check(w, "نظام العمل BZ", S.cell(r, C_SYS).value, dt, kind="text")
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
                  pat["req_hours"] if pat else 0.0)
        # 37 عمود مرآة: GT←C ، GU←D ، GV..ID ← AS..CA
        rep.check(wd, "مرآة الراتب GT", DW.cell(dr, DW_MIR_SAL).value, S.cell(r, C_SAL).value)
        rep.check(wd, "مرآة البدل GU", DW.cell(dr, DW_MIR_ALLOW).value, S.cell(r, C_ALLOW).value)
        for c in range(DW_MIR0, DW_MIR1 + 1):
            sv, cv = DW.cell(dr, c).value, S.cell(r, c - DW_MIR_OFFSET).value
            if cv is None or isinstance(cv, (int, float)):
                rep.check(wd, f"مرآة عمود {c - DW_MIR_OFFSET}", sv, cv)
            else:
                rep.check(wd, f"مرآة عمود {c - DW_MIR_OFFSET}", sv, cv, kind="text")

        # ============================================== المقارنة — Friday
        if fr_row <= FR_LAST_ROW:
            wf = f"Friday!صف{fr_row} ({e['name']})"
            rep.check(wf, "الاسم", FR.cell(fr_row, DW_NAME).value, e["name"], kind="text")
            rep.check(wf, "البدل C (⟵ SALARY!D لا «راتب» كما يقول العنوان)",
                      FR.cell(fr_row, FR_ALLOW).value, e["allow"])
            rep.check(wf, "أيام النمط D (COUNTIF>0 لا COUNT)",
                      FR.cell(fr_row, FR_PATDAYS).value,
                      own_pat["days_gt0"] if own_pat else 0.0)
            rep.check(wf, "النمط E", FR.cell(fr_row, FR_TYPE).value, e["type"], kind="text")
            for d in range(days_in_month):   # الشبكة فارغة تماماً في هذا الملف
                rep.check(wf, f"ساعات يوم {d+1}",
                          FR.cell(fr_row, FR_DAY0 + d).value, None, kind="blank")
            for i in range(6):
                rep.check(wf, f"خانة الأسبوع F{i+1}",
                          FR.cell(fr_row, FR_W0 + i).value, None, kind="blank")
            rep.check(wf, "خانة «عيد» AV", FR.cell(fr_row, FR_EID).value, None, kind="blank")
            rep.check(wf, "خانة AX (التي تجمعها معادلة الشفتات)",
                      FR.cell(fr_row, FR_SHIFT).value, None, kind="blank")
            rep.check(wf, "مجموع الأسابيع AT", FR.cell(fr_row, FR_SUM).value, fr_weeks_sum)
            rep.check(wf, "نسبة الجمعة + عيد AU", FR.cell(fr_row, FR_SUM_EID).value, fri_calc)
            rep.check(wf, "نوع الدوام AW", FR.cell(fr_row, FR_DTYPE).value, dt, kind="text")

    # ------------------------------------------ صفّا الإجمالي في Friday (87)
    rep.check("Friday!صف87 (الإجمالي)", "Σ مجموع الأسابيع AT",
              FR.cell(FR_TOTALS_ROW, FR_SUM).value,
              sum(num(FR.cell(rr, FR_SUM).value)
                  for rr in range(FR_FIRST_ROW, FR_LAST_ROW + 1)))
    rep.check("Friday!صف87 (الإجمالي)", "Σ خانة عيد AV",
              FR.cell(FR_TOTALS_ROW, FR_EID).value,
              sum(num(FR.cell(rr, FR_EID).value)
                  for rr in range(FR_FIRST_ROW, FR_LAST_ROW + 1)))

    # ================================================== صف الإجمالي (صف 88)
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
        (C_EID, "overph", "Σ العيد/PH AO"), (C_FRI, "fri", "Σ نسبة الجمعة AP"),
        (C_REST, "over2", "Σ الراحة AQ"),
        (C_BASEPAY, "base_pay", "Σ الراتب الأساسي AV"),
        (C_OTPAY, "ot_pay", "Σ بدل الإضافي AW"),
        (C_PHPAY, "ph_pay", "Σ بدل العيد/PH AX"),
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

    # ======================================== صف التدقيق الذاتي (صف 89)
    wa = f"SALARY!صف{AUDIT_ROW} (التدقيق الذاتي)"
    t_ak, t_am, t_an, t_ao, t_aq = (tot("tot"), tot("basic"), tot("over1"),
                                    tot("overph"), tot("over2"))
    rep.check(wa, "AL89: Σالساعات = Σ(أساسي+إضافي+راحة+عيد)",
              S.cell(AUDIT_ROW, C_REQ).value, eq(t_ak, t_am + t_an + t_aq + t_ao), kind="bool")
    rep.check(wa, "AR89: نفس الفحص",
              S.cell(AUDIT_ROW, C_CONT).value, eq(t_ak, t_am + t_an + t_ao + t_aq), kind="bool")
    rep.check(wa, "BJ89: Σالمستحق = AV+AZ+BD+BG+BI (بلا BE — فحص ناقص)",
              S.cell(AUDIT_ROW, C_GROSS).value,
              eq(tot("gross"), tot("base_pay") + tot("ot_sum") + tot("allow_sum")
                 + tot("sick_pay") + tot("ann_pay")), kind="bool")
    rep.check(wa, "BP89: Σالصافي = Σالمستحق − Σالاستقطاعات",
              S.cell(AUDIT_ROW, C_NET).value,
              eq(tot("net"), tot("gross") - tot("ded_sum")), kind="bool")

    # =============================== ملخّص قنوات الصرف أسفل الكشف (صفوف 90–93)
    ws_ = "SALARY!ملخص القنوات"
    cash_net = sum(e["calc"]["net"] for e in in_range
                   if str(e["bank"] or "").strip() == "نقدي")
    cash_cnt = sum(1 for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                   if str(S.cell(r, C_BANK).value or "").strip() == "نقدي")
    rep.check(ws_, "صافي «نقدي» BP90 (SUMIF)", S.cell(90, C_NET).value, cash_net)
    rep.check(ws_, "عدّاد «نقدي» BR90 (COUNTIF)", S.cell(90, C_SUMCOUNT).value, cash_cnt)
    rep.check(ws_, "صافي «بنك» BP91 (الإجمالي − نقدي)",
              S.cell(91, C_NET).value, tot("net") - cash_net)
    rep.check(ws_, "عدّاد «بنك» BR91 (معيار مكسور «=BQ91»)",
              S.cell(91, C_SUMCOUNT).value, 0)
    rep.check(ws_, "عدّاد «علاونه» BR92 (معيار مكسور «=BQ91»)",
              S.cell(92, C_SUMCOUNT).value, 0)
    rep.check(ws_, f"BP{SUBTOT_DUP_ROW} (نسخة ثانية من SUBTOTAL الصافي)",
              S.cell(SUBTOT_DUP_ROW, C_NET).value, tot("net"))

    # ============================================================== التقرير
    rep.line("─" * 78)
    rep.line("[1] نتيجة المطابقة خلية-خلية")
    rep.render_failures()
    rep.line("")

    rep.line("─" * 78)
    rep.line("[2] جدول الموظفين (القيم المعاد حسابها — طابقت الشيت ما لم يُذكر فرق أعلاه)")
    hdr = (f"{'صف':>3} {'الاسم':<29}{'نوع':<7}{'نمط':>5} {'ساعات':>7} {'أساسي':>7} "
           f"{'إضافي':>6} {'PH':>6} {'راحة':>6} {'أيام':>4} "
           f"{'مستحق':>9} {'استقطاع':>8} {'صافي':>9}")
    rep.line(hdr)
    rep.line("-" * len(hdr))
    for e in employees:
        c = e["calc"]
        rep.line(f"{e['row']:>3} {e['name']:<29}{e['dtype']:<7}{str(e['type'] or '—'):>5} "
                 f"{c['tot']:>7.2f} {c['basic']:>7.2f} {c['over1']:>6.2f} "
                 f"{c['overph']:>6.2f} {c['over2']:>6.2f} "
                 f"{c['att_days']:>4} {c['gross']:>9.2f} {c['ded_sum']:>8.2f} "
                 f"{c['net']:>9.2f}")
    rep.line("-" * len(hdr))
    rep.line(f"{'':>3} {'الإجمالي (صفوف 28–87)':<29}{'':<7}{'':>5} "
             f"{tot('tot'):>7.2f} {tot('basic'):>7.2f} {tot('over1'):>6.2f} "
             f"{tot('overph'):>6.2f} {tot('over2'):>6.2f} "
             f"{'':>4} {tot('gross'):>9.2f} {tot('ded_sum'):>8.2f} {tot('net'):>9.2f}")
    if out_range:
        rep.line(f"    ⚠ صفوف حيّة خارج مدى الإجمالي (28:{TEMPLATE_LAST}): "
                 + "، ".join(f"صف {e['row']} {e['name']}" for e in out_range))
    rep.line("")

    # -------------------------------------------------- ريتات الساعة الفعلية
    rep.line("─" * 78)
    rep.line("[3] ريت الساعة الفعلي لكل قناة — «الإضافي أرخص من الأساسي» في كل الأنماط")
    rep.line("    قاعدة الشفتات: الأساسي على مقام النمط (156 أو 144)، بينما الإضافي")
    rep.line("    والعيد والراحة على المقام التقويمي 248 ⇒ الساعة الإضافية أرخص.")
    rep.line(f"    {'النمط/النوع':<18}{'راتب':>6}{'أساسي/ساعة':>13}{'إضافي':>11}"
             f"{'عيد (PH)':>11}{'راحة':>10}{'إضافي÷أساسي':>14}")
    seen_rate = set()
    for e in employees:
        own_pat = patterns.get(str(e["type"]))
        req = own_pat["req_hours"] if own_pat else 0.0
        key = (e["dtype"], str(e["type"]), e["sal"])
        if key in seen_rate:
            continue
        seen_rate.add(key)
        if e["dtype"] == "يوميات":
            b = DAILY_DAY_RATE / 8
            o = 1.0
            ph = e["sal"] / denom * 1.5
            rs = 1.0
        elif e["dtype"] == "شفتات":
            b = e["sal"] / req if req else 0.0
            o = e["sal"] / denom * 1.25
            ph = e["sal"] / denom * 1.5
            rs = e["sal"] / denom * 1.25
        else:
            b = e["sal"] / denom
            o = e["sal"] / denom * 1.25
            ph = e["sal"] / denom * 1.5
            rs = e["sal"] / denom * 1.5
        rep.line(f"    {e['dtype'] + '/' + str(e['type']):<18}{e['sal']:>6g}"
                 f"{b:>13.5f}{o:>11.5f}{ph:>11.5f}{rs:>10.5f}"
                 f"{(o / b if b else 0):>13.1%}")
    daily = [e for e in employees if e["dtype"] == "يوميات"]
    shift = [e for e in employees if e["dtype"] == "شفتات"]
    rep.line(f"    ⇒ اليوميات ({len(daily)} صفاً): أساسي = (الأساسي ÷ 8) × 14 = 1.75 د/ساعة، "
             f"وإضافيهم = عدد الساعات نفسه (1 د/ساعة) — أي **57% من ساعتهم العادية**.")
    rep.line(f"      ساعاتهم الإضافية: {sum(e['calc']['over1'] for e in daily):g} ساعة "
             f"({sum(e['calc']['ot_pay'] for e in daily):.2f} دينار). لو دُفعت بريتهم "
             f"العادي × 1.25 لكانت "
             f"{sum(e['calc']['over1'] for e in daily) * (DAILY_DAY_RATE / 8) * 1.25:.2f} دينار.")
    rep.line(f"    ⇒ الشفتات ({len(shift)} صفاً): إضافيهم "
             f"{sum(e['calc']['over1'] for e in shift):g} ساعة و"
             f"عيدهم {sum(e['calc']['overph'] for e in shift):g} ساعة و"
             f"راحتهم {sum(e['calc']['over2'] for e in shift):g} ساعة — كلها على مقام 248 "
             f"بينما أساسيهم على 156/144.")
    rep.line("")

    # ------------------------------ الخلايا الخارجة عن معادلة عمودها (المعيار 3)
    rep.line("─" * 78)
    rep.line("[4] خلايا خرجت عن معادلة عمودها")

    rep.line(f"    • «البدلات BA» — قاعدة العمود: أيام الأساسي ÷ أيام النمط × البدل D.")
    if not allow_overrides:
        rep.line("      لا خلية خارجة عن القاعدة (المعادلة قائمة في كل الصفوف).")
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

    thrs = Counter(e["calc"]["ssc_thr"] for e in employees
                   if isinstance(e["ssc_f"], str))
    rep.line(f"    • «الضمان BK» — قاعدة العمود: IF(COUNT(F:AJ) > 8؛ الراتب × 7.5%؛ 0).")
    rep.line(f"      العتبة في صفوف الموظفين: {dict(thrs)} — وهي أدنى العتبات الأربع "
             f"المرصودة حتى الآن (تموز: 16 و20؛ سمنترا الأمّ: ≥16).")
    if not ssc_over:
        rep.line("      المعادلة قائمة في كل الصفوف.")
    else:
        d_sum = sum(o["used"] - o["rule"] for o in ssc_over)
        rep.line(f"      {len(ssc_over)} صفاً قيمته مقطوعة يدوياً فوق المعادلة:")
        for o in ssc_over:
            state = "فارغة" if o["blank"] else "قيمة يدوية"
            flag = ("  ← **دون العتبة: القاعدة تقول صفراً واقتُطع**"
                    if o["used"] and not o["rule"] else
                    ("  (يوافق القاعدة)" if eq(o["used"], o["rule"]) else ""))
            rep.line(f"      ✱ صف {o['row']:>2} — {o['name']:<29} [{o['dtype']}] "
                     f"أيام={o['days']:>2}  الخلية {state}={o['used']:g}  "
                     f"قاعدة العمود={o['rule']:g}{flag}")
        rep.line(f"      ⇒ فرق الضمان عن قاعدة العمود: {d_sum:+.2f} دينار.")
    rep.line("")

    rep.line(f"    • «سلف BL» — قاعدة العمود: VLOOKUP(الرقم المرجعي، سلف!A:C، 3).")
    if not adv_gone:
        rep.line("      المعادلة قائمة في كل الصفوف.")
    else:
        d_sum = sum(o["used"] - o["rule"] for o in adv_gone)
        rep.line(f"      {len(adv_gone)} صفاً حُذفت منه المعادلة (الخلية فارغة):")
        for o in adv_gone:
            flag = "  ← **له سند في شيت «سلف» ولم يُخصم**" if o["rule"] else ""
            rep.line(f"      ✱ صف {o['row']:>2} — {o['name']:<29} "
                     f"الرقم المرجعي={o['refno']}  الخلية={o['used']:g}  "
                     f"معادلة العمود كانت ستعطي={o['rule']:g}{flag}")
        rep.line(f"      ⇒ **سلف لم تُخصم بحذف المعادلة: {-d_sum:.2f} دينار** "
                 f"({sum(1 for o in adv_gone if o['rule'])} صفاً له سند فعلي).")
    rep.line("")

    rep.line(f"    • «ساعات المرضية BF» — قاعدة العمود: SUMIF(Sick!B؛ الاسم؛ Sick!C).")
    if not sick_over:
        rep.line("      المعادلة قائمة في كل الصفوف.")
    else:
        for o in sick_over:
            lost = (o["rule"] - o["used"]) / denom * o["sal"] / 3
            flag = ("  ← **اسمه في شيت Sick بـ%g ساعة والخلية صفر يدوي**" % o["rule"]
                    if o["rule"] else "")
            rep.line(f"      ✱ صف {o['row']:>2} — {o['name']:<29} "
                     f"الخلية={o['used']:g}  قاعدة العمود={o['rule']:g}{flag}")
            if lost:
                rep.line(f"          ⇒ بدل مرضية لم يُدفع: {lost:.2f} دينار "
                         f"(بقاعدة الساعات ÷ {denom} × الراتب ÷ 3).")
    rep.line("")

    if dedsum_gone:
        rep.line(f"    • «مجموع الاستقطاعات BO» — قاعدة العمود: BM+BL+BK+BN.")
        for o in dedsum_gone:
            rep.line(f"      ✱ صف {o['row']:>2} — {o['name']:<29} الخلية فارغة "
                     f"⇒ BP = BJ − 0. قاعدة العمود كانت ستعطي={o['rule']:g} "
                     f"(الفرق {o['used'] - o['rule']:+g} — غير ضار لأن استقطاعاته صفر).")
        rep.line("")

    # ---------------------------------------------- الضمان: مصدران متناقضان
    rep.line("─" * 78)
    rep.line("[5] الضمان — قاعدة حيّة وقائمة يدوية متروكة، تتناقضان")
    left = {}
    for r in range(LEFTOVER_FIRST, LEFTOVER_LAST + 1):
        nm = S.cell(r, C_NAME).value
        if nm:
            left[norm_name(nm)] = {
                "row": r, "name": str(nm), "ssc": num(S.cell(r, 6).value),
                "sal": S.cell(r, C_SAL).value, "allow": S.cell(r, C_ALLOW).value,
                "type": S.cell(r, C_TYPE).value,
            }
    rep.line(f"    تحت الكشف كتلة متروكة (الصفوف {LEFTOVER_FIRST}–{LEFTOVER_LAST}): "
             f"{len(left)} اسماً مع الراتب والبدل والنمط، وعمود F فيه قيم الضمان 21.75/0 — "
             f"أي **القائمة اليدوية التي كانت مصدر الضمان قبل أن يصير معادلة**.")
    conflict_pat, conflict_ssc, only_left, only_main = [], [], [], []
    emp_by_norm = {norm_name(e["name"]): e for e in employees}
    for k, v in left.items():
        e = emp_by_norm.get(k)
        if e is None:
            only_left.append(v)
            continue
        if str(v["type"]) != str(e["type"]):
            conflict_pat.append((e, v))
        if not eq(v["ssc"], e["calc"]["ssc"]):
            conflict_ssc.append((e, v))
    for k, e in emp_by_norm.items():
        if k not in left:
            only_main.append(e)
    rep.line(f"    ✗ **النمط يختلف بين القائمتين في {len(conflict_pat)} من {len(left)} اسماً** "
             f"(GAS1 ⇄ GAS2 — أي الشفت المعاكس تماماً):")
    for e, v in conflict_pat:
        rep.line(f"        {e['name']:<29} الكشف={e['type']}  الكتلة المتروكة={v['type']}")
    if only_left:
        rep.line(f"    ⚠ أسماء في الكتلة وليست في الكشف ({len(only_left)}): "
                 + "، ".join(v["name"] for v in only_left))
    if only_main:
        rep.line(f"    ⚠ أسماء في الكشف وليست في الكتلة ({len(only_main)}): "
                 + "، ".join(e["name"] for e in only_main))
    if conflict_ssc:
        rep.line(f"    ⚠ قيمة الضمان تختلف بين القائمة اليدوية والمدفوع فعلاً في "
                 f"{len(conflict_ssc)} صفاً:")
        for e, v in conflict_ssc:
            rep.line(f"        {e['name']:<29} القائمة={v['ssc']:g}  "
                     f"المدفوع={e['calc']['ssc']:g}  أيامه={e['calc']['att_days']}")
    manual_ssc = [o for o in ssc_over if o["used"]]
    if manual_ssc:
        rep.line(f"    ⇒ الصفوف الأربعة التي قُطعت فيها قيمة الضمان يدوياً "
                 f"({'، '.join(str(o['row']) for o in manual_ssc)}) قيمتها 21.75 "
                 f"مأخوذة من هذه القائمة حرفياً — واثنان منها دون عتبة «> 8 أيام» "
                 f"فاقتُطع منهما خلافاً للقاعدة الحيّة.")
    rep.line("")

    # ---------------------------------------------- السلف
    rep.line("─" * 78)
    rep.line("[6] السلف — معادلة حيّة بالرقم المرجعي، محذوفة من أربعة صفوف")
    no_ref = [e for e in employees if e["refno"] is None]
    hit = [e for e in employees if e["calc"]["adv"]]
    rep.line(f"    الرقم المرجعي BY معبّأ في {len(employees) - len(no_ref)} من "
             f"{len(employees)} صفاً.")
    rep.line(f"    خُصمت سلف في {len(hit)} صفاً بمجموع "
             f"{sum(e['calc']['adv'] for e in employees):g} دينار.")
    unapplied = []
    for eid, nm, amt in adv_list:
        if not amt:
            continue
        e = next((e for e in employees if same_person(e["name"], nm)), None)
        if e is not None and not e["calc"]["adv"]:
            unapplied.append((eid, nm, amt, e))
    if unapplied:
        rep.line(f"    ✗ **أسماء من هذا الكشف لها سندات في شيت «سلف» ولم تُخصم "
                 f"({len(unapplied)}، مجموعها {sum(a[2] for a in unapplied):g} دينار)** — "
                 f"وهي على سببين مختلفين:")
        for eid, nm, amt, e in unapplied:
            deleted = any(o["row"] == e["row"] for o in adv_gone)
            state = ("المعادلة محذوفة من الخلية" if deleted else
                     ("**سند بلا رقم وظيفي في شيت «سلف»** ⇒ VLOOKUP بالرقم لا يصيبه أبداً"
                      if eid is None else "المعادلة قائمة لكنها لم تصب"))
            rep.line(f"        صف {e['row']:>2} — {nm:<29} رقم {eid} بمبلغ {amt:g} "
                     f"({state})")
        rep.line(f"      ⇒ السبب الأول: حذف المعادلة، وقد أصاب **الصفوف التي لها سند "
                 f"بالضبط** — لا صفاً بلا سند، ولا سنداً بقيت معادلته. فهو اختيار لا سهو.")
    blank_id = [(nm, amt) for eid, nm, amt in adv_list if eid is None and amt]
    if blank_id:
        rep.line(f"      ⇒ السبب الثاني: **{len(blank_id)} سنداً في شيت «سلف» بلا رقم "
                 f"وظيفي أصلاً** (من {sum(1 for _, _, a in adv_list if a)} سنداً، "
                 f"مجموعها {sum(a for _, a in blank_id):g} دينار) — ومفتاح البحث هو الرقم "
                 f"لا الاسم، فهذه السندات **غير قابلة للخصم آلياً في أي كشف**. "
                 f"يخصّ هذا الكشفَ منها واحد: "
                 + "، ".join(f"{nm} ({amt:g})" for eid, nm, amt, e in unapplied
                             if eid is None) + ".")
    rep.line(f"    «باقي السلف» BQ: معادلته VLOOKUP(BY، سلف!A:C، **4**، 0) — والعمود 4 "
             f"خارج نطاق من ثلاثة أعمدة ⇒ #REF! ⇒ IFERROR ⇒ **صفر لكل الصفوف دائماً**. "
             f"وعمود «باقي سلف» D في شيت «سلف» فارغ أصلاً.")
    rep.line("")

    # ---------------------------------------------- Friday الميت
    rep.line("─" * 78)
    rep.line("[7] شيت Friday — ميت بالكامل، ومعادلة الشفتات تشير إلى عمود لا وجود له")
    rep.line(f"    شبكة الأيام F:AJ فارغة في كل الصفوف {FR_FIRST_ROW}–{FR_LAST_ROW}، "
             f"وخانات الأسابيع الست AN:AS فارغة، وخانة «عيد» AV فارغة ⇒ "
             f"AT = AU = 0 للجميع ⇒ **نسبة الجمعة صفر لكل الكشف**.")
    rep.line(f"    وهذا بلا أثر مالي هنا لأن لا صف واحد على «شهري» "
             f"(التوزيع: {dict(Counter(e['dtype'] for e in employees))}) — "
             f"والفرع الوحيد الذي يقرأ AP هو فرع الشهري.")
    rep.line(f"    ⚠ لكن **فرع الشفتات يجمع Friday!AX لا Friday!AU**: "
             f"AV = (الأساسي + Friday!AX) × (الراتب ÷ المطلوب). والعمود AX ليس له "
             f"عنوان أصلاً في الشيت (آخر عنوان هو AW «نوع الدوام») ⇒ مرجع معلّق: "
             f"أي نسبة جمعة تُدخل لن تصل الشفتات أبداً.")
    rep.line(f"    ⚠ وعنوان العمود C في Friday «راتب» بينما معادلته =SALARY!D (البدل)، "
             f"وعنوان D «عدد أيام الدوام» بينما قيمته أيام النمط من VLOOKUP.")
    rng = defaultdict(list)
    for r in range(FR_FIRST_ROW, FR_LAST_ROW + 1):
        f = FRf.cell(r, FR_PATDAYS).value
        m = re.search(r"\$C\$3:\$D\$(\d+)", f) if isinstance(f, str) else None
        if m:
            rng[m.group(1)].append(r)
    if len(rng) > 1:
        emp_rows = set(range(FR_FIRST_ROW, EMP_LAST_ROW + FRIDAY_ROW_OFF + 1))
        rep.line(f"    ⚠ نطاق VLOOKUP في العمود D غير موحّد (انزلاق نسخ): "
                 + "، ".join(f"$C$3:$D${k} في {len(v)} صفاً "
                             f"(منها {len(set(v) & emp_rows)} من صفوف الموظفين)"
                             for k, v in sorted(rng.items()))
                 + " — بلا أثر الآن لأن كتلة الأنماط تنتهي عند الصف 6.")
    rep.line("")

    # ---------------------------------------------- فحوصات سلامة
    rep.line("─" * 78)
    rep.line("[8] فحوصات سلامة إضافية")
    filt = Sf.auto_filter.ref
    hidden_all = [r for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                  if Sf.row_dimensions[r].hidden]
    rep.line(f"    فلتر SALARY نشط على النطاق {filt}. الصفوف المخفية داخل مدى "
             f"SUBTOTAL(28:{TEMPLATE_LAST}): {len(hidden_all)} — "
             + ("لا أثر." if not hidden_all else f"{hidden_all}"))
    hid_pat = [r for r in PATTERN_ROWS if Sf.row_dimensions[r].hidden]
    if hid_pat:
        rep.line(f"    ✓ الصفوف المخفية كلها في كتلة الأنماط ({min(hid_pat)}–{max(hid_pat)}) "
                 f"خارج مدى الإجمالي — لا صف موظف مخفي.")
    rep.line(f"    ✓ كتلة الموظفين (28–{EMP_LAST_ROW}) داخل مدى الإجمالي (28:{TEMPLATE_LAST}) "
             f"بالكامل — لا صف حيّ خارج المجاميع (بخلاف كشف سمنترا الأمّ).")
    dup = {n: c for n, c in Counter(e["name"] for e in employees).items() if c > 1}
    rep.line("    ✓ لا اسم مكرر نصياً — كل دوال MATCH بالاسم تصيب صفها."
             if not dup else f"    ✗ أسماء مكررة: {dup}")
    banks = Counter(str(e["bank"] or "").strip() for e in employees)
    rep.line(f"    قنوات الصرف: {dict(banks)}")
    third = [k for k in banks if k not in ("نقدي", "بنك")]
    if third:
        n3 = sum(banks[k] for k in third)
        rep.line(f"    ⚠ ملخص القنوات يعرف ثلاث تسميات فقط (نقدي/بنك/علاونه) ولا يعرف "
                 f"{third} ({n3} صفاً). ولأن «بنك» يُحسب بالطرح (BP91 = الإجمالي − نقدي) "
                 f"فالمبلغ لا يضيع، لكن **العدّ يضيع**: لا عدّاد يعرف كم صفاً على كل قناة.")
    rep.line(f"    ⚠ عدّادا «بنك» و«علاونه» معادلتهما COUNTIF(BV28:BV87,\"=BQ91\") — "
             f"نصّ حرفي لا مرجع خلية، وبنفس المرجع BQ91 في السطرين ⇒ صفر دائماً. "
             f"(نفس العطل الحرفي في سمنترا الأمّ وكشف الأقسام الأخرى.)")
    rep.line(f"    ⚠ IFERROR(#DIV/0!, SUBTOTAL(…)) حاضر في AZ{TOTALS_ROW} و BA{TOTALS_ROW} — "
             f"نفس النص المرصود في الفوسفات وتضامن وسمنترا. غير ضار.")
    diff_tot = sum(e["diff"] for e in in_range)
    rep.line(f"    ⚠ فحص BJ{AUDIT_ROW} الذاتي يقارن Σالمستحق بـ AV+AZ+BD+BG+BI **بلا BE** "
             f"(فروقات الرواتب) ⇒ يعطي TRUE هنا **صدفةً** لأن Σ فروقات = {diff_tot:g}. "
             f"الفحص مكسور كما هو في سمنترا الأمّ، لكنه هناك يعلن FALSE دائماً وهنا "
             f"يعلن TRUE دائماً — والثاني أخطر: نجاح كاذب لا إنذار كاذب.")
    ssc_thr_tmpl = Counter()
    for r in range(EMP_LAST_ROW + 1, TEMPLATE_LAST + 1):
        f = Sf.cell(r, C_SSC).value
        m = re.search(r">(\d+)", f) if isinstance(f, str) else None
        ssc_thr_tmpl[m.group(1) if m else "بلا معادلة"] += 1
    rep.line(f"    ⚠ عتبة الضمان في صفوف القالب الفارغة (تحت كتلة الموظفين): "
             f"{dict(ssc_thr_tmpl)} — أي أن تعديل العتبة إلى «> 8» طُبّق على الصفوف "
             f"الحيّة وحدها، وبقيت بقية القالب على «> 16». **أي موظف يُضاف تحت الصف 46 "
             f"سيُحسب ضمانه بعتبة أخرى.**")
    for col, lbl in ((C_SICKPAY, "بدل المرضية BG"), (C_ANNPAY, "بدل السنوية BI")):
        hard = [r for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                if isinstance(Sf.cell(r, col).value, str)
                and "8*$A$" not in Sf.cell(r, col).value]
        if hard:
            rep.line(f"    ⚠ مقام «{lbl}» مقطوع رقمياً في {len(hard)} صفاً "
                     f"({min(hard)}–{max(hard)}) بدل 8×A3={denom}.")
        else:
            rep.line(f"    ✓ مقام «{lbl}» = 8×A3 في كل الصفوف (لا قطع رقمي هنا).")
    rep.line(f"    ⚠ «نوع العمل» AT فارغ في كل الصفوف الـ{len(employees)} "
             f"(بينما Sheet1 يحمل «عامل» للجميع) ⇒ عمود المرآة GW في «الدوام» صفر.")
    rep.line(f"    ✓ «الخصومات»: شيت خصومات فيه صف العناوين فقط ⇒ VLOOKUP يرجع صفراً للجميع.")
    matched_sick = [n for n in sick_by_name if any(e["name"] == n for e in employees)]
    rep.line(f"    • «المرضية»: شيت Sick قائمة مركزية بـ{len(sick_by_name)} اسماً، "
             f"المتطابق منها مع هذا الكشف: {len(matched_sick)} "
             + (f"({'، '.join(matched_sick)}) — "
                f"**وهو نفسه الصف الذي أُدخل فيه صفر يدوي فوق المعادلة**."
                if matched_sick else "⇒ SUMIF صفر للجميع."))
    rep.line("")

    # ---------------------------------------------- مقارنة مع Sheet1
    if SH1:
        rep.line("─" * 78)
        rep.line("[9] مقارنة مع «Sheet1» — كشف مسطّح موازٍ داخل الملف نفسه")
        s1 = []
        for r in range(2, SH1.max_row + 1):
            nm = SH1.cell(r, 1).value
            if not nm or str(nm).strip() in ("", "الاسم"):
                continue
            s1.append({
                "row": r, "name": str(nm),
                "grid": sum(num(SH1.cell(r, c).value) for c in range(2, 33)),
                "hours": num(SH1.cell(r, 33).value),        # AG مجموع الساعات
                "ot": num(SH1.cell(r, 34).value),           # AH الاضافي
                "base": num(SH1.cell(r, 38).value),         # AL الراتب الاساسي
                "otpay": num(SH1.cell(r, 39).value),        # AM بدل اضافي
                "gross": num(SH1.cell(r, 44).value),        # AR مجموع المستحق
                "net": num(SH1.cell(r, 52).value),          # AZ صافي الراتب
                "ref": SH1.cell(r, 57).value,               # BE الرقم المرجعي
            })
        rep.line(f"    صفوفه: {len(s1)} مقابل {len(employees)} في SALARY. "
                 f"أعمدة الأجر فيه **قيم ملصقة بلا معادلة واحدة**، ولا يقرؤه الكشف "
                 f"ولا يُقرأ منه.")
        # (أ) شبكة أيامه مطابقة لشبكة SALARY؟
        grid_bad, agg_bad, n_bad, ref_bad, miss = [], [], [], [], []
        pool = list(s1)
        for e in in_range:
            x = next((y for y in pool if norm_name(y["name"]) == norm_name(e["name"])), None)
            if x is None:
                x = next((y for y in pool if same_person(y["name"], e["name"])), None)
            if x is None:
                miss.append(e["name"])
                continue
            pool.remove(x)
            e["s1"] = x
            if not eq(x["grid"], e["calc"]["tot"]):
                grid_bad.append((e, x))
            if abs(x["hours"] - x["grid"]) > 0.02:      # فوق ضجيج التقريب
                agg_bad.append((e, x))
            if not eq(x["net"], e["calc"]["net"]):
                n_bad.append((e, x))
            if x["ref"] != e["refno"]:
                ref_bad.append((e, x))
        rep.line(f"    ✓ شبكة أيامه نسخة طبق الأصل من شبكة SALARY: "
                 f"{len(grid_bad)} صفاً يختلف."
                 if not grid_bad else
                 f"    ✗ شبكة أيامه تختلف عن SALARY في {len(grid_bad)} صفاً.")
        if agg_bad:
            d = sum(x["hours"] - x["grid"] for _, x in agg_bad)
            rep.line(f"    ✗ **لكن عمود «مجموع الساعات» AG فيه لا يساوي مجموع شبكته "
                     f"في {len(agg_bad)} من {len(s1)} صفاً** — فرق مجموعه {d:+.2f} ساعة، "
                     f"**كله بالزيادة**. أي أن أعمدة الأجر فيه محسوبة على ساعات "
                     f"**ليست في الشيت نفسه ولا في الكشف**:")
            for e, x in sorted(agg_bad, key=lambda t: -abs(t[1]["hours"] - t[1]["grid"])):
                rep.line(f"        {e['name']:<29} شبكته={x['grid']:>7.2f}  "
                         f"AG={x['hours']:>7.2f}  الفرق={x['hours'] - x['grid']:+7.2f}  "
                         f"(SALARY={e['calc']['tot']:.2f})")
            rep.line(f"        (الفروق مضاعفات نظيفة من 4 ساعات في أغلبها — أي **أيام كاملة "
                     f"من نمط آخر**، لا خطأ فاصلة. وبقية الصفوف فرقها دون 0.02 ساعة "
                     f"وهو ضجيج تقريب لا أكثر.)")
        rate = 260 / denom
        fit = [x for x in s1 if x["hours"] and eq(round(x["hours"] * rate, 2), x["base"])]
        rep.line(f"    ريت Sheet1: الراتب الأساسي = مجموع الساعات × 260 ÷ {denom} "
                 f"= {rate:.7f} د/ساعة، مطابقاً في {len(fit)} من {len(s1)} صفاً — "
                 f"**راتب 260 لا 290/300، وبلا تمييز بين أساسي وإضافي، وبلا عيد ولا بدلات "
                 f"ولا ضمان ولا سلف**.")
        off = [x for x in s1 if x["hours"] and not eq(round(x["hours"] * rate, 2), x["base"])]
        for x in off:
            rep.line(f"        ✱ {x['name']:<29} AG={x['hours']:.4f}  "
                     f"AL={x['base']:g}  القاعدة={x['hours'] * rate:.2f}  "
                     f"الفرق={x['base'] - x['hours'] * rate:+.2f}")
        if n_bad:
            d = sum(x["net"] - e["calc"]["net"] for e, x in n_bad)
            rep.line(f"    ✗ **الصافي يختلف في {len(n_bad)} من {len(s1)} صفاً**، "
                     f"مجموع الفرق {d:+.2f} دينار "
                     f"(Sheet1 = {sum(x['net'] for x in s1):.2f} مقابل "
                     f"{tot('net'):.2f} في الكشف):")
            for e, x in sorted(n_bad, key=lambda t: -abs(t[1]["net"] - t[0]["calc"]["net"])):
                rep.line(f"        {e['name']:<29} [{e['dtype']}] "
                         f"Sheet1={x['net']:>8.2f}  الكشف={e['calc']['net']:>8.2f}  "
                         f"الفرق={x['net'] - e['calc']['net']:+8.2f}")
        if ref_bad:
            rep.line(f"    ✗ الرقم المرجعي يختلف في {len(ref_bad)} صفاً:")
            for e, x in ref_bad:
                rep.line(f"        {e['name']:<29} Sheet1={x['ref']}  الكشف={e['refno']}")
        else:
            rep.line(f"    ✓ الرقم المرجعي متطابق في كل الصفوف.")
        if miss:
            rep.line(f"    ⚠ أسماء في الكشف بلا صف في Sheet1 ({len(miss)}): "
                     + "، ".join(miss))
        if pool:
            rep.line(f"    ⚠ صفوف في Sheet1 بلا مقابل في الكشف ({len(pool)}): "
                     + "، ".join(f"{x['name']}" for x in pool))
        rep.line(f"    ⇒ الخلاصة: **ثلاث طبقات متناقضة داخل ملف واحد** — شبكة الأيام "
                 f"(متطابقة)، ومجموع ساعات Sheet1 (أكبر)، وأجر Sheet1 (براتب آخر وقاعدة "
                 f"أخرى). واتساق الشبكة وحده لا يعني اتساق الساعات، فضلاً عن الأجر — "
                 f"وهذا **المرة الثالثة** التي يتناقض فيها مصدران داخل ملف واحد في هذا الشهر.")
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
                 f"وصف التدقيق الذاتي وملخص القنوات وشيت Friday.")
    rep.line("=" * 78)

    out = "\n".join(rep.lines)
    print(out)
    # لا يُحفظ التقرير إلا عند فحص الملف الأصلي، كي لا يدهس تشغيلُ اختبار التخريب
    # (الذي يمرّر نسخة مخرَّبة) تقريرَ التطابق المحفوظ بجانب السكربت.
    if os.path.basename(path) == "GAS_Salary_5_2026.xlsx":
        rpt = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "GAS_Salary_5_2026 — تقرير التحقق.txt")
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
