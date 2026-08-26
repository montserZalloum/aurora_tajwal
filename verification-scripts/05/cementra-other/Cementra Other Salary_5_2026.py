#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: Cementra Other Salary_5_2026.xlsx
========================================================
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (أنماط الروستر + ساعات كل موظف
يوماً بيوم + الخلايا اليدوية) ثم يقارن الناتج بكل خلية محسوبة في الملف:

  SALARY  : مجموع الساعات، المطلوب، الأساسي/الإضافي/الراحة/العيد (ساعات)،
            نسبة الجمعة، الاستمرار، الراتب الأساسي، بدل العيد وبدل الراحة،
            البدلات، مرضية/سنوية، المستحق، الاستقطاعات، الصافي، صافي البنك،
            أيام الدوام، صف الإجمالي، وملخّص قنوات الصرف أسفل الكشف.
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph)
            خلية خلية لكل يوم ولكل موظف + مجاميعها + مرآة الساعات والروستر.
  Friday  : نسبة الجمعة الأسبوعية (F1..F6 + عيد) لكل موظف.

القواعد المكتشفة المطبقة هنا (كلهم يوميات — نمط KK):
  * نمط KK في أيار = 31 يوماً × 8 ساعات = 248 (بلا يوم راحة واحد، والجمعة يوم
    عمل عادي) — بخلاف تموز حيث KK = 26 يوماً/208 ساعات. **الرمز نفسه بمعنى
    مختلف بين الشهرين**، فالمطلوب ومقام البدل يتغيّران معه.
  * التصنيف اليومي: أساسي = MIN(الفعلي، روستر اليوم) في يوم عمل عادي؛
    إضافي = MAX(الفعلي − الروستر، 0)؛ يوم روستره فارغ وعمل فيه ⇒ كل ساعاته
    «عمل يوم راحة» (عمود عنوانه «ساعات الاجازة الرسمية» — العنوان مضلل)؛
    يوم PH ⇒ كل ساعاته «عيد». نمط M يحمل ستة أيام PH (25–30 أيار) لكن لا موظف
    عليه في هذا الكشف ⇒ فرعا الراحة والعيد ميتان هنا.
  * أجر اليوميات مسطّح: الراتب الأساسي = كل الساعات (بما فيها الإضافي) × ريت
    الساعة (عمود «راتب» = ريت ساعة: 1.125 / 1.25 / 2.25). عمود «بدل إضافي»
    (AW) محذوف من الصفوف الحية ⇒ الإضافي بلا أجر منفصل.
  * البدلات تقسّط بأيام «الأساسي > 0»: البدل × أيام الأساسي ÷ أيام النمط (31).
    ثلاث خلايا خرجت عن هذه القاعدة يدوياً — يسردها التقرير بقيمة الفرق.
  * مرضية/سنوية: الساعات ÷ (8×31) × الريت ÷ 3 (قاعدة «القسمة على 3»).
  * الضمان وسلف الشهر وسلف قديمة وباقي السلف: قيم يدوية (ليست معادلات) —
    تُعامل كمدخلات ويُبنى عليها التحقق من الاستقطاعات والصافي.
  * صافي البنك = TRUNC(الصافي، 2).

الاستعمال:
  python3 "Cementra Other Salary_5_2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بنفس اسم السكربت بجانبه، ثم في docs/files-sent-from-them)

المخرجات: تقرير على الشاشة + ملف «Cementra Other Salary_5_2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, math
from collections import Counter, defaultdict

try:
    import openpyxl
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl --break-system-packages")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
DAYS            = 31                 # أيار 2026 (يطابق SALARY!A3)
DAY0            = 6                  # SALARY: عمود اليوم الأول (F)
EMP_FIRST_ROW   = 28                 # أول صف موظف في SALARY
EMP_LAST_ROW    = 39                 # آخر صف موظف حي (الصف 40 مفرَّغ تماماً)
PATTERN_ROWS    = range(4, 27)       # كتلة الأنماط أعلى SALARY
TOTALS_ROW      = 88                 # صف الإجمالي (SUBTOTAL على 28:87)
TEMPLATE_LAST   = 87                 # آخر صف يدخل في الإجماليات
DAWAM_ROW_OFF   = -26                # صف الموظف في «الدوام» = صفه في SALARY − 26
FRIDAY_ROW_OFF  = -1                 # صفه في Friday = صفه في SALARY − 1
EPS             = 1e-9               # سماحية المقارنة العددية (نسبية ومطلقة)

# أعمدة SALARY (بالفهرس الرقمي)
C_NUM, C_NAME, C_RATE, C_ALLOW, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DEPT, C_WORK, C_DTYPE = 45, 46, 47
C_BASEPAY, C_OTPAY, C_RESTPAY, C_EIDPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_BONUS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56, 57
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY, C_GROSS = 58, 59, 60, 61, 62
C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM = 63, 64, 65, 66, 67, 68, 69
C_IBAN, C_ENGNAME, C_NETBANK, C_BANK, C_NAME2, C_COMPANY = 71, 72, 73, 74, 75, 76
C_REFNO, C_SYS, C_ATTDAYS = 77, 78, 79

# ملخّص قنوات الصرف أسفل الكشف
SUM_CASH_ROW, SUM_BANK_ROW, SUM_ALW_ROW, SUM_ALL_ROW = 90, 91, 92, 93

# أعمدة «الدوام»: بداية كل كتلة يومية (31 عموداً) وعمود مجموعها
DW_NAME, DW_TYPE = 2, 3
DW_ORIG0, DW_ORIG_SUM   = 4,   35    # D..AH  + AI  (الفعلي المنسوخ)
DW_BASIC0, DW_BASIC_SUM = 37,  68    # AK..BO + BP  (Basic)
DW_OT0, DW_OT_SUM       = 70,  101   # BR..CV + CW  (Over_1)
DW_REST0, DW_REST_SUM   = 103, 134   # CY..EC + ED  (Over_2 — عمل يوم الراحة)
DW_PH0, DW_PH_SUM       = 136, 167   # EF..FJ + FK  (Over-ph)
DW_ROST0, DW_ROST_SUM   = 169, 200   # FM..GQ + GR  (روستر الموظف)
DW_MIR_BASEPAY, DW_MIR_GROSS, DW_MIR_NET = 207, 221, 227   # GY, HM, HS

# أعمدة Friday: الأسابيع الستة + عمود العيد + المجموعان
FR_W0, FR_W5, FR_EID, FR_SUM, FR_SUM_EID = 40, 45, 48, 46, 47  # AN..AS, AV, AT, AU

# أعمدة الكشف اليومي «5_2026» (مصدر التعبئة الميداني)
DL_NAME, DL_DEPT, DL_DAY0, DL_TOT, DL_RATE, DL_ALLOW, DL_TYPE, DL_ALLOWV, DL_NOTE = \
    2, 3, 4, 35, 36, 37, 38, 39, 40


def num(v):
    """قيمة الخلية كرقم بمنطق إكسل: الفراغ = 0، النص غير الرقمي = 0."""
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    return 0.0


def eq(a, b):
    """تساوٍ عددي بسماحية نسبية ومطلقة معاً (يحصّن مجاميع الآلاف من ضجيج الفاصلة)."""
    return abs(a - b) <= EPS * max(1.0, abs(a), abs(b))


def trunc2(x):
    """TRUNC(x, 2) كما في إكسل (قصّ نحو الصفر) مع تحصين ضد أخطاء الفاصلة."""
    return math.trunc(round(x * 100, 6)) / 100


def norm_name(s):
    """توحيد الاسم للمطابقة الاسترشادية: إسقاط لاحقة التمييز «1» والفراغات الزائدة."""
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


def same_person(n1, n2):
    """مطابقة استرشادية: مقاطع الاسم الأقصر كلها موجودة في الأطول (بترتيب حر)."""
    t1, t2 = name_tokens(n1), name_tokens(n2)
    if not t1 or not t2:
        return False
    short, long_ = (t1, t2) if len(t1) <= len(t2) else (t2, t1)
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
            ok = (sheet_val or "") == (calc_val or "")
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
    name = "Cementra Other Salary_5_2026.xlsx"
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
    DW = wb["الدوام"]
    FR = wb["Friday"]
    SK = wb["Sick"] if "Sick" in wb.sheetnames else None
    DD = wb["خصومات"] if "خصومات" in wb.sheetnames else None
    AD = wb["سلف"] if "سلف" in wb.sheetnames else None
    DAILY  = wb["5_2026"] if "5_2026" in wb.sheetnames else None
    DAILYf = wbf["5_2026"] if "5_2026" in wbf.sheetnames else None

    days_in_month = int(num(S.cell(3, 1).value)) or DAYS
    denom = 8 * days_in_month          # مقام الشهري والمرضية/السنوية = 248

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
            "ph_days": sum(1 for v in roster if v == "PH"),
            "rest_days": sum(1 for v in roster if v == 0.0),
        }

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

    adv_by_id, adv_list = {}, []           # سلف: بالرقم الوظيفي + قائمة بالاسم
    if AD:
        for r in range(2, AD.max_row + 1):
            nm, amt, eid = AD.cell(r, 2).value, AD.cell(r, 3).value, AD.cell(r, 1).value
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
            "rate": num(S.cell(r, C_RATE).value),
            "allow": S.cell(r, C_ALLOW).value,             # قد تكون فارغة
            "type": str(S.cell(r, C_TYPE).value or ""),
            "dtype": str(S.cell(r, C_DTYPE).value or ""),  # يوميات/شهري/شفتات
            "daily": [S.cell(r, DAY0 + d).value for d in range(days_in_month)],
            # مدخلات يدوية
            "allow_f": Sf.cell(r, C_ALLOWP).value,         # معادلة عمود البدلات أو قيمة يدوية
            "pers_allow": num(S.cell(r, C_ALLOWPERS).value),
            "bonus": num(S.cell(r, C_BONUS).value),
            "diff": num(S.cell(r, C_DIFF).value),
            "ann_hours": num(S.cell(r, C_ANNH).value),
            "ssc": num(S.cell(r, C_SSC).value),
            "adv": S.cell(r, C_ADV).value,
            "adv_old": num(S.cell(r, C_ADVOLD).value),
            "refno": S.cell(r, C_REFNO).value,
            "bank": S.cell(r, C_BANK).value,
            "hidden": bool(Sf.row_dimensions[r].hidden),
        })

    rep = Reporter()
    rep.line("=" * 78)
    rep.line("تقرير التحقق — Cementra Other Salary_5_2026.xlsx")
    rep.line("=" * 78)
    rep.line(f"الملف: {path}")
    rep.line(f"الشهر: 5/2026 — {days_in_month} يوماً (مقام الشهري/الإجازات = {denom})")
    rep.line(f"عدد صفوف الموظفين: {len(employees)} "
             f"(أشخاص فريدون بعد إسقاط لاحقة التمييز: "
             f"{len({norm_name(e['name']) for e in employees})})")
    for k, v in patterns.items():
        rep.line(f"النمط {k}: {v['req_days']} يوم عمل / {v['req_hours']:g} ساعة مطلوبة، "
                 f"أيام راحة={v['rest_days']}، أيام عطلة رسمية (PH)={v['ph_days']}")
    used = Counter(e["type"] for e in employees)
    rep.line(f"الأنماط المستعملة فعلاً: {dict(used)}")
    rep.line("")

    # ================================================================ الحساب
    allow_overrides = []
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
        att_days   = sum(1 for v in e["daily"] if isinstance(v, (int, float)))
        basic_days = sum(1 for b in basic if b > 0)

        # --- نسبة الجمعة (من Friday: F1..F6 + عيد — مدخلات يدوية) ---------
        fr_row = r + FRIDAY_ROW_OFF
        fr_weeks = [num(FR.cell(fr_row, c).value) for c in range(FR_W0, FR_W5 + 1)]
        fr_eid   = num(FR.cell(fr_row, FR_EID).value)
        fri_calc = sum(fr_weeks) + fr_eid

        # --- معادلات الدفع -----------------------------------------------
        rate = e["rate"]
        if e["dtype"] == "شهري":
            base_pay = (rate / denom) * (tot_basic + fri_calc)
        else:  # يوميات (وكل الصفوف الحية هنا يوميات): أجر مسطّح على كل الساعات
            base_pay = tot_hours * rate

        ot_pay   = 0.0                                   # عمود AW محذوف من الصفوف الحية
        eid_pay  = tot_overph * (rate / denom * 1.5)     # AX
        if e["dtype"] == "شهري":                          # AY
            rest_pay = tot_over2 * (rate / denom * 1.5)
        elif e["dtype"] == "شفتات":
            rest_pay = tot_over2 * (rate / denom * 1.25)
        else:
            rest_pay = tot_over2                          # يوميات: الساعة بدينار
        ot_sum = ot_pay + eid_pay + rest_pay

        # --- البدلات: قاعدة العمود، ثم رصد الخلايا الخارجة عنها -----------
        allow_rule = 0.0
        if pat and pat["req_days"]:
            allow_rule = basic_days / pat["req_days"] * num(e["allow"])
        f = e["allow_f"]
        by_rule = isinstance(f, str) and f.startswith("=IFERROR(COUNTIF(")
        allow_p = allow_rule if by_rule else num(S.cell(r, C_ALLOWP).value)
        if not by_rule:
            allow_overrides.append({
                "row": r, "name": e["name"], "formula": f,
                "used": allow_p, "rule": allow_rule, "days": basic_days,
                "req_days": pat["req_days"] if pat else 0, "allow": num(e["allow"]),
            })
        allow_sum = allow_p + e["pers_allow"] + e["bonus"]

        sick_h   = sick_by_name.get(e["name"], 0.0)
        sick_pay = sick_h / denom * rate / 3
        ann_pay  = e["ann_hours"] / denom * rate / 3

        gross = base_pay + ot_sum + allow_sum + e["diff"] + sick_pay + ann_pay

        # سلف الشهر: قيمة يدوية إن وُجدت، وإلا معادلة VLOOKUP بالرقم المرجعي
        adv_cell = e["adv"]
        if isinstance(adv_cell, (int, float)):
            adv = float(adv_cell)
        else:
            adv = adv_by_id.get(e["refno"], 0.0) if e["refno"] is not None else 0.0

        ded_lookup = ded_by_name.get(e["name"], 0.0)
        ded_sum = e["adv_old"] + adv + e["ssc"] + ded_lookup
        net = gross - ded_sum
        net_bank = trunc2(net)

        e["calc"] = {
            "tot": tot_hours, "req": req, "basic": tot_basic, "over1": tot_over1,
            "overph": tot_overph, "fri": fri_calc, "over2": tot_over2,
            "cont": eq(tot_basic + tot_over1 + tot_over2 + tot_overph, tot_hours),
            "base_pay": base_pay, "ot_pay": ot_pay, "rest_pay": rest_pay,
            "eid_pay": eid_pay, "ot_sum": ot_sum, "allow_p": allow_p,
            "allow_rule": allow_rule, "allow_sum": allow_sum, "sick_h": sick_h,
            "sick_pay": sick_pay, "ann_pay": ann_pay, "gross": gross, "adv": adv,
            "ded_lookup": ded_lookup, "ded_sum": ded_sum, "net": net,
            "net_bank": net_bank, "att_days": att_days, "basic_days": basic_days,
            "adv_rem": num(S.cell(r, C_ADVREM).value),
            "daily": (basic, over1, over2, overph), "actual": actual, "roster": roster,
        }

        # ============================================== المقارنة — SALARY
        w = f"SALARY!صف{r} ({e['name']})"
        rep.check(w, "مجموع الساعات AK", S.cell(r, C_TOTAL).value, tot_hours)
        rep.check(w, "المطلوب AL", S.cell(r, C_REQ).value, req)
        rep.check(w, "الأساسي AM", S.cell(r, C_BASIC).value, tot_basic)
        rep.check(w, "إضافي 1.25 (ساعات) AN", S.cell(r, C_OT).value, tot_over1)
        rep.check(w, "عيد (ساعات) AO", S.cell(r, C_EID).value, tot_overph)
        rep.check(w, "نسبة الجمعة AP", S.cell(r, C_FRI).value, fri_calc)
        rep.check(w, "عمل يوم الراحة (ساعات) AQ", S.cell(r, C_REST).value, tot_over2)
        rep.check(w, "الاستمرار AR", S.cell(r, C_CONT).value, e["calc"]["cont"], kind="bool")
        rep.check(w, "نوع الدوام AU", S.cell(r, C_DTYPE).value, e["dtype"], kind="text")
        rep.check(w, "الراتب الأساسي AV", S.cell(r, C_BASEPAY).value, base_pay)
        rep.check(w, "بدل إضافي AW (عمود محذوف)", S.cell(r, C_OTPAY).value, ot_pay)
        rep.check(w, "بدل الإجازة الرسمية AX", S.cell(r, C_RESTPAY).value, eid_pay)
        rep.check(w, "بدل عمل الراحة AY", S.cell(r, C_EIDPAY).value, rest_pay)
        rep.check(w, "مجموع الإضافي AZ", S.cell(r, C_OTSUM).value, ot_sum)
        rep.check(w, "البدلات BA", S.cell(r, C_ALLOWP).value, allow_p)
        rep.check(w, "مجموع البدلات BD", S.cell(r, C_ALLOWSUM).value, allow_sum)
        rep.check(w, "ساعات مرضية BF", S.cell(r, C_SICKH).value, sick_h)
        rep.check(w, "بدل مرضية BG", S.cell(r, C_SICKPAY).value, sick_pay)
        rep.check(w, "بدل سنوية BI", S.cell(r, C_ANNPAY).value, ann_pay)
        rep.check(w, "مجموع المستحق BJ", S.cell(r, C_GROSS).value, gross)
        if not isinstance(adv_cell, (int, float)):
            rep.check(w, "سلف (معادلة) BL", S.cell(r, C_ADV).value, adv)
        rep.check(w, "الخصومات BN", S.cell(r, C_DED).value, ded_lookup)
        rep.check(w, "مجموع الاستقطاعات BO", S.cell(r, C_DEDSUM).value, ded_sum)
        rep.check(w, "صافي الراتب BP", S.cell(r, C_NET).value, net)
        rep.check(w, "صافي البنك BU", S.cell(r, C_NETBANK).value, net_bank)
        rep.check(w, "الاسم المكرر BW", S.cell(r, C_NAME2).value, e["name"], kind="text")
        rep.check(w, "نظام العمل BZ", S.cell(r, C_SYS).value, e["dtype"], kind="text")
        rep.check(w, "عدد أيام الدوام CA", S.cell(r, C_ATTDAYS).value, att_days)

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
        rep.check(wd, "مرآة الراتب الأساسي GY", DW.cell(dr, DW_MIR_BASEPAY).value, base_pay)
        rep.check(wd, "مرآة المستحق HM", DW.cell(dr, DW_MIR_GROSS).value, gross)
        rep.check(wd, "مرآة الصافي HS", DW.cell(dr, DW_MIR_NET).value, net)

        # ============================================== المقارنة — Friday
        wf = f"Friday!صف{fr_row} ({e['name']})"
        rep.check(wf, "الاسم", FR.cell(fr_row, DW_NAME).value, e["name"], kind="text")
        rep.check(wf, "مجموع الأسابيع AT", FR.cell(fr_row, FR_SUM).value, sum(fr_weeks))
        rep.check(wf, "نسبة الجمعة + عيد AU", FR.cell(fr_row, FR_SUM_EID).value, fri_calc)

    # ================================================== صف الإجمالي (صف 88)
    wt = f"SALARY!صف{TOTALS_ROW} (الإجمالي)"

    def tot_calc(key):
        return sum(e["calc"][key] for e in employees)

    rep.check(wt, "Σ ريت الساعة C", S.cell(TOTALS_ROW, C_RATE).value,
              sum(e["rate"] for e in employees))
    rep.check(wt, "Σ البدل D", S.cell(TOTALS_ROW, C_ALLOW).value,
              sum(num(e["allow"]) for e in employees))
    for col, key, label in [
        (C_TOTAL, "tot", "Σ الساعات AK"), (C_REQ, "req", "Σ المطلوب AL"),
        (C_BASIC, "basic", "Σ الأساسي AM"), (C_OT, "over1", "Σ إضافي AN"),
        (C_EID, "overph", "Σ عيد AO"), (C_FRI, "fri", "Σ نسبة الجمعة AP"),
        (C_REST, "over2", "Σ راحة AQ"),
        (C_BASEPAY, "base_pay", "Σ الراتب الأساسي AV"),
        (C_OTPAY, "ot_pay", "Σ بدل إضافي AW"),
        (C_RESTPAY, "eid_pay", "Σ بدل الإجازة الرسمية AX"),
        (C_EIDPAY, "rest_pay", "Σ بدل عمل الراحة AY"),
        (C_OTSUM, "ot_sum", "Σ مجموع الإضافي AZ"),
        (C_ALLOWP, "allow_p", "Σ البدلات BA"),
        (C_ALLOWSUM, "allow_sum", "Σ مجموع البدلات BD"),
        (C_SICKH, "sick_h", "Σ ساعات مرضية BF"),
        (C_SICKPAY, "sick_pay", "Σ بدل مرضية BG"),
        (C_ANNPAY, "ann_pay", "Σ بدل سنوية BI"),
        (C_GROSS, "gross", "Σ المستحق BJ"),
        (C_ADV, "adv", "Σ سلف BL"),
        (C_DEDSUM, "ded_sum", "Σ الاستقطاعات BO"),
        (C_NET, "net", "Σ الصافي BP"),
        (C_NETBANK, "net_bank", "Σ صافي البنك BU"),
        (C_ADVREM, "adv_rem", "Σ باقي السلف BQ"),
    ]:
        rep.check(wt, label, S.cell(TOTALS_ROW, col).value, tot_calc(key))
    rep.check(wt, "Σ الضمان BK", S.cell(TOTALS_ROW, C_SSC).value,
              sum(e["ssc"] for e in employees))
    rep.check(wt, "Σ سلف قديمة BM", S.cell(TOTALS_ROW, C_ADVOLD).value,
              sum(e["adv_old"] for e in employees))
    rep.check(wt, "Σ الخصومات BN", S.cell(TOTALS_ROW, C_DED).value,
              sum(e["calc"]["ded_lookup"] for e in employees))

    # =============================== ملخّص قنوات الصرف أسفل الكشف (صفوف 90–93)
    ws_ = "SALARY!ملخص القنوات"
    cash_net = sum(e["calc"]["net"] for e in employees
                   if str(e["bank"] or "").strip() == "نقدي")
    cash_cnt = sum(1 for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                   if str(S.cell(r, C_BANK).value or "").strip() == "نقدي")
    rep.check(ws_, "صافي «نقدي» BP90 (SUMIF)", S.cell(SUM_CASH_ROW, C_NET).value, cash_net)
    rep.check(ws_, "عدّاد «نقدي» BR90 (COUNTIF)", S.cell(SUM_CASH_ROW, 70).value, cash_cnt)
    rep.check(ws_, "صافي «بنك» BP91 (الإجمالي − نقدي)",
              S.cell(SUM_BANK_ROW, C_NET).value, tot_calc("net") - cash_net)
    rep.check(ws_, "عدّاد «بنك» BR91 (معيار مكسور «=BQ91»)", S.cell(SUM_BANK_ROW, 70).value, 0)
    rep.check(ws_, "عدّاد «علاونه» BR92 (معيار مكسور «=BQ91»)", S.cell(SUM_ALW_ROW, 70).value, 0)
    rep.check(ws_, "الإجمالي BP93 (SUBTOTAL)", S.cell(SUM_ALL_ROW, C_NET).value, tot_calc("net"))

    # ============================================================== التقرير
    rep.line("─" * 78)
    rep.line("[1] نتيجة المطابقة خلية-خلية")
    rep.render_failures()
    rep.line("")

    rep.line("─" * 78)
    rep.line("[2] جدول الموظفين (القيم المعاد حسابها — طابقت الشيت ما لم يُذكر فرق أعلاه)")
    hdr = (f"{'صف':>3} {'الاسم':<32} {'ريت':>6} {'ساعات':>6} {'أساسي':>6} "
           f"{'إضافي':>6} {'أيام':>4} {'بدلات':>7} {'مستحق':>9} {'استقطاع':>8} {'صافي':>9}")
    rep.line(hdr)
    rep.line("-" * len(hdr))
    for e in employees:
        c = e["calc"]
        rep.line(f"{e['row']:>3} {e['name']:<32} {e['rate']:>6.3f} {c['tot']:>6.0f} "
                 f"{c['basic']:>6.0f} {c['over1']:>6.0f} {c['att_days']:>4} "
                 f"{c['allow_sum']:>7.2f} {c['gross']:>9.2f} {c['ded_sum']:>8.2f} "
                 f"{c['net']:>9.2f}")
    rep.line("-" * len(hdr))
    rep.line(f"{'':>3} {'الإجمالي':<32} {'':>6} {tot_calc('tot'):>6.0f} "
             f"{tot_calc('basic'):>6.0f} {tot_calc('over1'):>6.0f} {'':>4} "
             f"{tot_calc('allow_sum'):>7.2f} {tot_calc('gross'):>9.2f} "
             f"{tot_calc('ded_sum'):>8.2f} {tot_calc('net'):>9.2f}")
    rep.line("")

    rep.line("─" * 78)
    rep.line("[3] المدخلات اليدوية في الكشف (خلايا قيم لا معادلات — عوملت كمدخلات)")
    any_manual = False
    for e in employees:
        parts = []
        if e["ssc"]:
            parts.append(f"ضمان={e['ssc']:g}")
        if isinstance(e["adv"], (int, float)) and e["adv"]:
            parts.append(f"سلف الشهر={e['adv']:g}")
        if e["adv_old"]:
            parts.append(f"سلف قديمة={e['adv_old']:g}")
        if e["calc"]["adv_rem"]:
            parts.append(f"باقي السلف={e['calc']['adv_rem']:g}")
        if e["pers_allow"] or e["bonus"] or e["diff"] or e["ann_hours"]:
            parts.append("بدلات شخصية/مكافأة/فروقات/سنوية")
        if parts:
            any_manual = True
            rep.line(f"    صف {e['row']:>2} — {e['name']}: " + "، ".join(parts))
    if not any_manual:
        rep.line("    لا مدخلات يدوية.")
    rep.line("")

    # ------------------------------ الخلايا الخارجة عن معادلة عمودها (المعيار 3)
    rep.line("─" * 78)
    rep.line("[4] خلايا خرجت عن معادلة عمودها — «البدلات BA»")
    rep.line(f"    قاعدة العمود: أيام الأساسي (>0) ÷ أيام النمط ({patterns.get('KK',{}).get('req_days','?')}) × البدل.")
    if not allow_overrides:
        rep.line("    لا خلية خارجة عن القاعدة.")
    else:
        delta_sum = 0.0
        for o in allow_overrides:
            delta = o["used"] - o["rule"]
            delta_sum += delta
            kind = "قيمة يدوية" if not isinstance(o["formula"], str) else f"معادلة خاصة «{o['formula']}»"
            rep.line(f"    ✱ صف {o['row']} — {o['name']}: {kind}")
            rep.line(f"        المدفوع={o['used']:.5f}  |  قاعدة العمود="
                     f"{o['days']}/{o['req_days']}×{o['allow']:g}={o['rule']:.5f}"
                     f"  |  الفرق={delta:+.2f} دينار")
        rep.line(f"    ⇒ مجموع الفرق على مستوى الكشف: {delta_sum:+.2f} دينار "
                 f"(يدخل المستحق والصافي كما هو — السكربت يعامله مدخلاً يدوياً لا خطأ حساب).")
    rep.line("")

    # ---------------------------------------------- اختبار فرضيات القواعد
    rep.line("─" * 78)
    rep.line("[5] اختبار قواعد القالب غير الفعالة في هذا الكشف")
    rep.line("    • فرعا «عمل يوم الراحة» و«العيد» ميتان: نمط KK يغطي الـ31 يوماً كلها "
             "(بلا يوم راحة) ولا يحمل PH، ولا موظف على نمط M (وفيه ستة أيام PH: 25–30 أيار).")
    rep.line("      ⇒ مجموع ساعات الراحة والعيد = 0 لكل الصفوف، ونسبة الجمعة = 0 "
             "(الجمعة يوم عمل عادي في KK لأيار — بخلاف تموز حيث KK = 26 يوماً).")
    rep.line("    • معادلة الضمان القالبية: IF(أيام الدوام>16؛ الريت×7.5%؛ 0) — "
             "مستبدلة بقيم يدوية في الصفوف الحية:")
    ssc_people = {}
    for e in employees:
        key = norm_name(e["name"])
        ssc_people.setdefault(key, {"rows": [], "ssc": 0.0, "days": 0})
        ssc_people[key]["rows"].append(e["row"])
        ssc_people[key]["ssc"] += e["ssc"]
        ssc_people[key]["days"] = max(ssc_people[key]["days"], e["calc"]["att_days"])
    for key, info in ssc_people.items():
        mark = "✓ مقتطع" if info["ssc"] else "— بلا اقتطاع"
        note = ""
        if not info["ssc"] and info["days"] > 16:
            note = "  ← أيامه فوق العتبة القالبية (16) ومع ذلك لا اقتطاع"
        if info["ssc"] and abs(info["ssc"] - 21.75) > 1e-9:
            note = "  ← قيمة غير 21.75"
        rep.line(f"        {key:<32} أيام={info['days']:>2}  ضمان={info['ssc']:g} {mark}{note}")
    n_ssc = sum(1 for i in ssc_people.values() if i["ssc"])
    rep.line(f"      ⇒ الاقتطاع مرة واحدة للشخص (لا لكل صف/عقد)، بقيمة ثابتة 21.75 "
             f"(7.5% من راتب ضمان 290) لعدد {n_ssc} أشخاص محددين؛ "
             f"عتبة الأيام لا تفسر وحدها من يُقتطع منه — القائمة يدوية.")
    rep.line("    • بدلات الإضافي القالبية: عمود «بدل إضافي» (AW) محذوف من الصفوف الحية، "
             "فالإضافي (402 ساعة) مدفوع داخل الراتب الأساسي بالريت المسطّح نفسه لا بريت أعلى.")
    rep.line("")

    rep.line("    • مطابقة سلف الكشف مع شيت «سلف» المركزي (بالاسم — استرشادية):")
    salary_adv = defaultdict(float)
    for e in employees:
        if isinstance(e["adv"], (int, float)):
            salary_adv[norm_name(e["name"])] += float(e["adv"])
    matched, unapplied = [], []
    emp_names = {norm_name(e["name"]) for e in employees}
    for eid, nm, amt in adv_list:
        hit = next((c for c in emp_names if same_person(nm, c)), None)
        if hit:
            got = salary_adv.get(hit, 0.0)
            if eq(got, amt) and amt:
                matched.append(f"{nm} ({amt:g}) ✓ خُصمت")
            elif got:
                matched.append(f"{nm}: بالشيت المركزي {amt:g} وخُصم بالكشف {got:g} ✱")
            else:
                unapplied.append(f"{nm} ({amt:g})")
    for m in matched:
        rep.line(f"        {m}")
    if unapplied:
        rep.line(f"      أسماء واردة في شيت سلف بمبالغ لم تُخصم في هذا الكشف "
                 f"({len(unapplied)}): " + "، ".join(unapplied))
        rep.line("      (شيت السلف قائمة مركزية على مستوى الشركة — وجود الاسم فيها "
                 "لا يعني الخصم في هذا الموقع. سؤال يُثبت مع العميل.)")
    rep.line("")

    # ---------------------------------------------- فحوصات سلامة إضافية
    rep.line("─" * 78)
    rep.line("[6] فحوصات سلامة إضافية")
    dup = [n for n, c in Counter(e["name"] for e in employees).items() if c > 1]
    if dup:
        rep.line(f"    ✗ أسماء مكررة نصياً في SALARY (تكسر مطابقة الدوام بالاسم): {dup}")
    else:
        rep.line("    ✓ لا تكرار نصي تام في الأسماء (المكررون مميزون بلاحقة «1» — "
                 "شرط لصحة INDEX/MATCH بالاسم في «الدوام»).")
    two_rows = {k: v for k, v in Counter(norm_name(e["name"]) for e in employees).items() if v > 1}
    if two_rows:
        rep.line("    ✓ أشخاص بصفّين (عقدان/نوبتان): " +
                 "، ".join(f"{k} ({v} صفوف)" for k, v in two_rows.items()))

    hidden_live = [e["row"] for e in employees if e["hidden"]]
    filt = Sf.auto_filter.ref
    hidden_all = [r for r in range(EMP_FIRST_ROW, TEMPLATE_LAST + 1)
                  if Sf.row_dimensions[r].hidden]
    hidden_nonzero = [r for r in hidden_all if num(S.cell(r, C_NET).value)]
    rep.line(f"    فلتر SALARY نشط على النطاق {filt}؛ الصفوف المخفية داخل مدى "
             f"SUBTOTAL(28:87): {len(hidden_all)} صفاً.")
    if hidden_live:
        rep.line(f"    ✗ صفوف موظفين حيّة مخفية تحت الفلتر: {hidden_live} — "
                 f"صف الإجمالي SUBTOTAL يُسقطها.")
    elif hidden_nonzero:
        rep.line(f"    ✗ صفوف مخفية بقيَم غير صفرية: {hidden_nonzero}")
    else:
        rep.line("    ✓ كل الصفوف المخفية صفوف قالب فارغة (صافيها صفر) — "
                 "لا أثر لها على صف الإجمالي، بخلاف JPMC وتضامن في تموز.")

    blank_mid = [r for r in range(EMP_FIRST_ROW, EMP_LAST_ROW + 2)
                 if S.cell(r, C_NAME).value in (None, "")
                 and Sf.cell(r, C_TOTAL).value is None]
    if blank_mid:
        rep.line(f"    ⚠ صفوف مفرَّغة تماماً داخل كتلة الموظفين (بلا معادلات ولا ترقيم): "
                 f"{blank_mid} — ترقيم العمود A يقفز فوقها.")

    ghost_cash = sum(1 for r in range(EMP_LAST_ROW + 1, TEMPLATE_LAST + 1)
                     if str(S.cell(r, C_BANK).value or "").strip() == "نقدي")
    if ghost_cash:
        rep.line(f"    ⚠ عدّاد «نقدي» في ملخص القنوات = "
                 f"{int(num(S.cell(SUM_CASH_ROW, 70).value))} بينما الموظفون الفعليون "
                 f"{len(employees)}: الفارق {ghost_cash} صفوف قالب فارغة موسومة «نقدي».")
    rep.line("    ⚠ عدّادا «بنك» و«علاونه» في الملخص معادلتهما "
             "COUNTIF(BV28:BV87,\"=BQ91\") — نصّ حرفي لا مرجع خلية، ونفس المرجع BQ91 "
             "في السطرين ⇒ النتيجة صفر دائماً مهما كانت القنوات.")
    banks = Counter(str(e["bank"] or "").strip() for e in employees)
    rep.line(f"    قنوات الصرف للصفوف الحية: {dict(banks)} "
             f"(كل الكشف نقدي — بخلاف كشف تموز حيث كلهم بنك).")
    rep.line(f"    الخصومات: شيت «خصومات» فيه صف العناوين فقط ⇒ VLOOKUP يرجع صفراً للجميع.")
    rep.line(f"    المرضية: شيت Sick قائمة مركزية بـ{len(sick_by_name)} اسماً، "
             f"لا اسم منها في هذا الكشف ⇒ ساعات مرضية = 0 للجميع (قاعدة «÷3» غير مختبَرة هنا).")
    rep.line("")

    # ---------------------------------------------- مقارنة مع الكشف اليومي
    if DAILY:
        rep.line("─" * 78)
        rep.line("[7] مقارنة مع الكشف اليومي «5_2026» (مصدر التعبئة الميداني)")
        drows = []
        for r in range(3, DAILY.max_row + 1):
            nm = DAILY.cell(r, DL_NAME).value
            if not nm:
                continue
            drows.append({
                "row": r, "name": str(nm),
                "hours": sum(num(DAILY.cell(r, DL_DAY0 + d).value) for d in range(days_in_month)),
                "rate": num(DAILY.cell(r, DL_RATE).value),
                "allow": num(DAILY.cell(r, DL_ALLOW).value),
                "allowv": num(DAILY.cell(r, DL_ALLOWV).value),
                "type": str(DAILY.cell(r, DL_TYPE).value or ""),
                "note": DAILY.cell(r, DL_NOTE).value,
                "hidden": bool(DAILYf.row_dimensions[r].hidden),
            })
        rep.line(f"    صفوف الكشف اليومي: {len(drows)}  مقابل {len(employees)} في SALARY.")
        # الإسناد على ثلاث مراحل حتى لا يبتلع صاحبُ العقدين صفَّي زميله:
        # الاسم الحرفي أولاً، ثم الاسم الاسترشادي بشرط تساوي الساعات، ثم الاسترشادي وحده.
        pairs, free = {}, {e["row"]: e for e in employees}
        for stage in (0, 1, 2):
            for d in drows:
                if d["row"] in pairs:
                    continue
                for row, e in free.items():
                    ok = (e["name"].strip() == d["name"].strip() if stage == 0 else
                          same_person(d["name"], e["name"]) and
                          (eq(e["calc"]["tot"], d["hours"]) if stage == 1 else True))
                    if ok:
                        pairs[d["row"]] = e
                        break
                if d["row"] in pairs:
                    del free[pairs[d["row"]]["row"]]
        hours_ok, rate_diff, allow_diff, extra = True, [], [], []
        matched_rows = set()
        for d in drows:
            hit = pairs.get(d["row"])
            if hit is None:
                extra.append(d)
                continue
            matched_rows.add(hit["row"])
            if not eq(hit["calc"]["tot"], d["hours"]):
                hours_ok = False
                rep.line(f"    ✗ {d['name']}: ساعات اليومي={d['hours']:g} ≠ "
                         f"ساعات SALARY={hit['calc']['tot']:g}")
            if not eq(hit["rate"], d["rate"]):
                rate_diff.append((d, hit))
            if not eq(hit["calc"]["allow_p"], d["allowv"]):
                allow_diff.append((d, hit))
        if hours_ok:
            rep.line("    ✓ ساعات كل الأسماء المشتركة متطابقة بين الكشف اليومي وSALARY "
                     "(12 صفاً، مجموعها "
                     f"{sum(e['calc']['tot'] for e in employees):g} ساعة).")
        if rate_diff:
            rep.line("    ✗ ريت الساعة يختلف بين الشيتين:")
            for d, e in rate_diff:
                rep.line(f"        {d['name']}: اليومي={d['rate']:g} ≠ SALARY={e['rate']:g}"
                         f"  ⇒ فرق أجر {(d['rate']-e['rate'])*e['calc']['tot']:+.2f} دينار "
                         f"على {e['calc']['tot']:g} ساعة")
        if allow_diff:
            rep.line("    ✗ قيمة البدل تختلف بين الشيتين:")
            for d, e in allow_diff:
                rep.line(f"        {d['name']}: اليومي={d['allowv']:.5f} "
                         f"(بدل {d['allow']:g}) ≠ SALARY={e['calc']['allow_p']:.5f} "
                         f"(بدل {num(e['allow']):g})  ⇒ {e['calc']['allow_p']-d['allowv']:+.2f} دينار")
        if extra:
            rep.line(f"    ⚠ أسماء في الكشف اليومي بلا صف في SALARY ({len(extra)}):")
            for d in extra:
                rep.line(f"        {d['name']}: {d['hours']:g} ساعة، نمط {d['type']}، "
                         f"{'صفّه مخفي' if d['hidden'] else 'صفّه ظاهر'}، "
                         f"ملاحظة={d['note']!r}")
            rep.line("      (الموسومون «نقل» رُحّلوا إلى كشف سمنترا الرئيسي؛ من بقي بلا "
                     "ملاحظة يحتاج تفسيراً من العميل.)")
        missing = [e["name"] for e in employees if e["row"] not in matched_rows]
        if missing:
            rep.line(f"    ⚠ أسماء في SALARY بلا صف في الكشف اليومي: " + "، ".join(missing))
        rep.line("")

    # ------------------------------------------------------------- الخلاصة
    rep.line("=" * 78)
    if rep.failed:
        rep.line(f"الخلاصة: ✗ يوجد {len(rep.failed)} فرقاً من أصل {rep.checked} "
                 f"خلية مفحوصة — راجع القسم [1].")
    else:
        rep.line(f"الخلاصة: ✓ تطابق تام — أعيد حساب الكشف كاملاً من المدخلات الخام "
                 f"وطابق الملف في كل الخلايا المفحوصة ({rep.checked} خلية) "
                 f"لكل الموظفين ({len(employees)} صفاً) وصف الإجمالي وملخص القنوات.")
    rep.line("=" * 78)

    out = "\n".join(rep.lines)
    print(out)
    # لا يُحفظ التقرير إلا عند فحص الملف الأصلي، كي لا يدهس تشغيلُ اختبار التخريب
    # (الذي يمرّر نسخة مخرَّبة) تقريرَ التطابق المحفوظ بجانب السكربت.
    if os.path.basename(path) == "Cementra Other Salary_5_2026.xlsx":
        rpt_path = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                "Cementra Other Salary_5_2026 — تقرير التحقق.txt")
        try:
            with open(rpt_path, "w", encoding="utf-8") as f:
                f.write(out + "\n")
            print(f"\n(حُفظ التقرير في: {rpt_path})")
        except OSError:
            pass
    else:
        print("\n(ملف غير أصلي — لم يُحفظ تقرير.)")
    sys.exit(1 if rep.failed else 0)


if __name__ == "__main__":
    main()
