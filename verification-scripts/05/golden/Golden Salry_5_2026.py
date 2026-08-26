#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: Golden Salry_5_2026.xlsx  (شركة المثلث الذهبي — أيار 2026)
================================================================================
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (أنماط الروستر الأربعة + ساعات
كل موظف يوماً بيوم + خلايا Friday/Annual/SICK/الخصمات اليدوية) ثم يقارن الناتج
بكل خلية محسوبة في الملف — خليةً خلية، لا عيّنات:

  SALARY  : كتلة الأنماط (4..25)، ثم لكل موظف: مجموع الساعات، المطلوب،
            الأساسي/الإضافي/الراحة/العيد (ساعات)، نسبة الجمعة، الاستمرار،
            الراتب الأساسي، أجر الإضافي وأجر الراحة وأجر العيد، البدلات،
            مرضية/سنوية (ساعات وبدلاً)، المستحق، الضمان، الاستقطاعات، الصافي،
            راتب الدوام، أيام الدوام، عمودا CA/CB، وصف الإجمالي (87) وصفوف
            الفحص (88) وملخص قنوات الصرف (89–90) والكتلة القديمة (91–108).
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph) خلية
            خلية × 31 يوماً × 60 صفاً + مجاميعها + مرآة الساعات والروستر
            + كتلة المرآة الكاملة للكشف (GT..ID).
  Friday  : روستر الأنماط، نسبة الجمعة الأسبوعية (F1..F6)، بدل العيد (AV)،
            المجموعان (AT/AU)، وصف الإجمالي (86)؛ **وتُطابَق نسخة الحضور
            اليدوية في هذا الشيت بالأصل في SALARY خلية خلية**.
  Annual / SICK / الخصمات : شبكة الأيام، المأخوذ، الرصيد بعد الشهر، المدفوع.

القواعد المطبقة (مستخرجة من الملف نفسه ومثبتة رقمياً في التقرير):
  * أربعة أنماط: M = 21 يوماً × 8 = 168 ساعة (وأيام 25–30 أيار راحة عادية
    **لا PH**)، K = 27 × 12 = 324، S1 = 16 × 16 = 256، S2 = 15 × 16 = 240.
  * التصنيف اليومي: أساسي = MIN(الفعلي، روستر اليوم)؛ إضافي = الفائض؛ يوم
    روستره فارغ وعمل فيه ⇒ «عمل يوم راحة» (عمود AQ، وعنوانه «ساعات الاجازة
    الرسمية» — عنوان مضلل)؛ يوم PH ⇒ عيد. لا يوم PH واحد في هذا الملف ⇒
    فرع العيد ميت بنيوياً وبدل العيد دُفع من قناة أخرى (انظر أدناه).
  * الشهري: الراتب = (الراتب ÷ (8×31)) × (الأساسي + نسبة الجمعة)؛ الإضافي
    ×1.25؛ عمل الراحة ×1.5.
  * الشفتات: الراتب = الأساسي × (الراتب ÷ المطلوب)؛ الإضافي ×1.25 بمقام 248؛
    عمل الراحة ×1.25.
  * اليوميات: الراتب = (الأساسي ÷ 12) × (الراتب ÷ 27) — أي أجر يوم 12 ساعة
    بمقام أيام نمط K؛ والإضافي على **290** لا على راتبه: (290 ÷ 248) × 1.25؛
    وعمل الراحة = **الساعات نفسها ديناراً** بلا أي ريت.
  * البدلات = عدد أيام الأساسي>0 ÷ أيام النمط × البدل (كل البدلات صفر هنا).
  * مرضية/سنوية: الساعات × (الراتب ÷ 248) — **بلا قاعدة «÷3»**؛ والمدفوع =
    IF(الرصيد بعد الشهر > 0، المأخوذ، الرصيد السابق).
  * الضمان = 7.5% من **الراتب الكامل** (لا من 290) بعتبة أيام تختلف من صف
    لصف (16 / 12 / 8) — والعتبة تعدّ F..AI فتُسقط اليوم 31.
  * الاستقطاعات = سلف قديمة + سلف + ضمان + خصومات؛ الصافي = المستحق − الاستقطاعات.

الاستعمال:
  python3 "Golden Salry_5_2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بجانب السكربت ثم في docs/files-sent-from-them)

المخرجات: تقرير على الشاشة + ملف «Golden Salry_5_2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, re, math
from collections import Counter, defaultdict

try:
    import openpyxl
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
XLSX_NAME       = "Golden Salry_5_2026.xlsx"
DAYS            = 31                 # أيار 2026 (يطابق SALARY!A3)
DAY0            = 6                  # SALARY: عمود اليوم الأول (F)
PAT_FIRST, PAT_LAST = 4, 25          # كتلة الأنماط في SALARY
EMP_FIRST, EMP_LAST = 27, 40         # صفوف الموظفين الأربعة عشر
TPL_LAST        = 86                 # آخر صف قالب داخل مدى الإجماليات
TOTALS_ROW      = 87
CHECKS_ROW      = 88
CASH_ROW, BANK_ROW = 89, 90
OLD_FIRST, OLD_LAST = 91, 107        # الكتلة القديمة (أسماء وصوافٍ سابقة)
OLD_SUBTOTAL_ROW    = 108
EPS             = 1e-9

DW_OFF  = -25    # صف «الدوام»   = صف SALARY − 25
FR_OFF  = -1     # صف Friday     = صف SALARY − 1
AN_OFF  = -23    # صف Annual/SICK = صف SALARY − 23
DED_OFF = -24    # صف «الخصمات»  = صف SALARY − 24

# أعمدة SALARY
C_NUM, C_NAME, C_RATE, C_ALLOW, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ, C_BASIC, C_OT, C_EID, C_FRI, C_REST, C_CONT = 37, 38, 39, 40, 41, 42, 43, 44
C_DEPT, C_JOB, C_MODE = 45, 46, 47
C_BASEPAY, C_OTPAY, C_EIDPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52
C_ALLOWP, C_ALLOWPERS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY = 57, 58, 59, 60
C_GROSS, C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM = 61, 62, 63, 64, 65, 66, 67, 68
C_WORKPAY, C_ENGNAME, C_IBAN, C_SWIFT, C_BANK, C_NAME2, C_COMPANY = 69, 70, 71, 72, 73, 74, 75
C_REFNO, C_SYS, C_ATTDAYS, C_CA, C_CB = 76, 77, 78, 79, 80

# أعمدة «الدوام»: بداية كل كتلة يومية (31 عموداً) وعمود مجموعها
DW_NAME, DW_TYPE        = 2, 3
DW_ORIG0, DW_ORIG_SUM   = 4,   35    # D..AH + AI   (الفعلي المنسوخ)
DW_BAS0,  DW_BAS_SUM    = 37,  68    # AK..BO + BP  (Basic)
DW_OT0,   DW_OT_SUM     = 70,  101   # BR..CV + CW  (Over_1)
DW_RST0,  DW_RST_SUM    = 103, 134   # CY..EC + ED  (Over_2 — عمل يوم الراحة)
DW_PH0,   DW_PH_SUM     = 136, 167   # EF..FJ + FK  (Over-ph)
DW_ROS0,  DW_ROS_SUM    = 169, 200   # FM..GQ + GR  (روستر الموظف)
DW_MIR0                 = 202        # GT..ID       (مرآة الكشف)
DW_LAST_ROW             = 61

# مرآة «الدوام»: عمود الدوام ⇒ عمود SALARY المصدر (GT..IB)
DW_MIRROR = {
    202: C_RATE, 203: C_ALLOW, 204: C_DEPT, 205: C_JOB, 206: C_BASEPAY,
    207: C_OTPAY, 208: C_EIDPAY, 209: C_RESTPAY, 210: C_OTSUM, 211: C_ALLOWP,
    212: C_ALLOWPERS, 213: C_ALLOWSUM, 214: C_DIFF, 215: C_SICKH, 216: C_SICKPAY,
    217: C_ANNH, 218: C_ANNPAY, 219: C_GROSS, 220: C_SSC, 221: C_ADV,
    222: C_ADVOLD, 223: C_DED, 224: C_DEDSUM, 225: C_NET, 226: C_ADVREM,
    227: C_WORKPAY, 228: C_ENGNAME, 229: C_IBAN, 230: C_SWIFT, 231: C_BANK,
    232: C_NAME2, 233: C_MODE, 234: C_COMPANY, 235: C_REFNO, 236: C_ATTDAYS,
}
DW_ANN_REM, DW_SICK_REM = 237, 238    # IC = Annual!AJ ، ID = SICK!AJ

# أعمدة Friday
FR_PAT_FIRST, FR_PAT_LAST = 3, 24     # كتلة الأنماط
FR_EMP_FIRST, FR_EMP_LAST = 26, 39
FR_TPL_LAST, FR_TOT_ROW   = 85, 86
FR_NUM, FR_NAME, FR_ALLOW, FR_PATDAYS, FR_TYPE = 1, 2, 3, 4, 5
FR_DAY0   = 6                         # F = اليوم 1
FR_W0     = 40                        # AN..AS = F1..F6
FR_SUM    = 46                        # AT = مجموع النسبة
FR_SUMEID = 47                        # AU = AT + AV  (يغذّي SALARY!AP)
FR_EIDCOL = 48                        # AV = بدل الاجازة الرسمية (يدوي)
FR_CNT    = 37                        # AK = COUNTIF(F:AJ,">0") في صفوف الأنماط

# أعمدة Annual / SICK
AN_NUM, AN_NAME, AN_DAY0 = 1, 2, 3    # C = اليوم 1
AN_TAKEN, AN_OPEN, AN_LEFT, AN_PAID, AN_MODE = 34, 35, 36, 37, 38   # AH, AI, AJ, AK, AL
AN_EMP_FIRST, AN_EMP_LAST, AN_LAST_ROW = 4, 17, 64

# أعمدة «الخصمات»
DED_DAY0 = 3
DED_TAKEN, DED_OLD, DED_TOTAL, DED_MODE = 34, 36, 37, 38   # AH, AJ, AK, AL
DED_EMP_FIRST, DED_EMP_LAST, DED_LAST_ROW = 3, 16, 62

# نسبة الجمعة: عدد أيام الأسبوع المكتملة ⇒ الساعات المستحقة (قاعدة القالب)
FRIDAY_SCALE = {6: 8.0, 5: 6.66, 4: 5.33, 3: 4.0}
# نوافذ الأسابيع (السبت→الخميس) السابقة لكل جمعة من جُمَع أيار 2026 (1، 8، 15، 22، 29)
FRIDAY_WINDOWS = [None, (2, 7), (9, 14), (16, 21), (23, 28), None]
EID_DAYS = (25, 26, 27, 28, 29, 30)   # عطلة الاستقلال والأضحى — راحة عادية في نمط M


def num(v):
    """قيمة الخلية كرقم بمنطق إكسل: الفراغ = 0، النص غير الرقمي = 0."""
    if v is None:
        return 0.0
    if isinstance(v, bool):
        return 1.0 if v else 0.0
    if isinstance(v, (int, float)):
        return float(v)
    return 0.0


def isnum(v):
    """هل تعدّها COUNT رقماً؟"""
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def eq(a, b):
    return abs(a - b) <= EPS * max(1.0, abs(a), abs(b))


def shape(f):
    """بصمة شكل المعادلة: تُستبدل أرقام الصفوف بـ# ويُسحق الفراغ."""
    if not isinstance(f, str) or not f.startswith("="):
        return None
    s = re.sub(r"\s+", "", f)
    return re.sub(r"(\$?[A-Z]{1,3}\$?)(\d+)", r"\1#", s)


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
            ok = (sheet_val if sheet_val is not None else "") == (calc_val if calc_val is not None else "")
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
    here = os.path.dirname(os.path.abspath(__file__))
    cands = [path_arg] if path_arg else []
    cands += [os.path.join(here, XLSX_NAME),
              os.path.abspath(os.path.join(here, "..", "..", "..",
                                           "docs", "files-sent-from-them", XLSX_NAME))]
    for c in cands:
        if c and os.path.exists(c):
            return c
    sys.exit(f"لم يُعثر على الملف: {cands[0] if cands else XLSX_NAME}")


def main():
    path = locate(sys.argv[1] if len(sys.argv) > 1 else None)

    wb  = openpyxl.load_workbook(path, data_only=True)     # القيم المحسوبة
    wbf = openpyxl.load_workbook(path, data_only=False)    # نصوص المعادلات
    S,  Sf  = wb["SALARY"],  wbf["SALARY"]
    D,  Df  = wb["الدوام"],  wbf["الدوام"]
    F,  Ff  = wb["Friday"],  wbf["Friday"]
    A,  Af  = wb["Annual"],  wbf["Annual"]
    K,  Kf  = wb["SICK"],    wbf["SICK"]
    X,  Xf  = wb["الخصمات"], wbf["الخصمات"]
    ADV     = wb["سلف"]

    rep = Reporter()
    rep.line("=" * 78)
    rep.line("تقرير التحقق البرمجي — Golden Salry_5_2026.xlsx  (شركة المثلث الذهبي، أيار 2026)")
    rep.line("=" * 78)
    rep.line(f"الملف: {path}")
    rep.line("")

    # ================================================================ المدخلات
    hour_div = 8 * num(S.cell(3, 1).value)            # 8 × A3 = 248
    day_cols = list(range(DAY0, DAY0 + DAYS))

    # -- كتلة الأنماط: الروستر الخام
    patterns = {}          # label ⇒ dict(row, roster[day]→raw, days, hours)
    pat_row_of = {}
    for r in range(PAT_FIRST, PAT_LAST + 1):
        lbl = Sf.cell(r, C_TYPE).value
        roster = {d + 1: S.cell(r, DAY0 + d).value for d in range(DAYS)}
        rec = dict(row=r, label=lbl, roster=roster,
                   days=sum(1 for v in roster.values() if isnum(v)),
                   hours=sum(num(v) for v in roster.values()))
        patterns[r] = rec
        key = lbl if lbl is not None else 0
        pat_row_of.setdefault(key, r)                 # MATCH يأخذ أول تطابق

    live_pats = [p for p in patterns.values() if p["label"] is not None]

    # -- الموظفون: المدخلات الخام
    emps = []
    for r in range(EMP_FIRST, EMP_LAST + 1):
        act = {d + 1: S.cell(r, DAY0 + d).value for d in range(DAYS)}
        name = Sf.cell(r, C_NAME).value
        emps.append(dict(
            row=r, seq=S.cell(r, C_NUM).value, name=name,
            rate=num(Sf.cell(r, C_RATE).value), allow=num(Sf.cell(r, C_ALLOW).value),
            type=Sf.cell(r, C_TYPE).value, mode=Sf.cell(r, C_MODE).value,
            dept=Sf.cell(r, C_DEPT).value, job=Sf.cell(r, C_JOB).value,
            act=act, bank=Sf.cell(r, C_BANK).value,
            pers=num(Sf.cell(r, C_ALLOWPERS).value), diff=num(Sf.cell(r, C_DIFF).value),
            adv=num(Sf.cell(r, C_ADV).value), advold=num(Sf.cell(r, C_ADVOLD).value),
        ))
    name_rows = Counter(e["name"] for e in emps)

    # -- Friday: النسبة الأسبوعية وبدل العيد (يدويان)
    for e in emps:
        fr = e["row"] + FR_OFF
        e["fr_row"] = fr
        e["fr_weeks"] = [num(Ff.cell(fr, FR_W0 + i).value) for i in range(6)]
        e["fr_eid"]   = num(Ff.cell(fr, FR_EIDCOL).value)
        e["fr_days"]  = {d + 1: Ff.cell(fr, FR_DAY0 + d).value for d in range(DAYS)}

    # -- Annual / SICK / الخصمات: الشبكات والأرصدة
    for e in emps:
        ar, dr = e["row"] + AN_OFF, e["row"] + DED_OFF
        e["an_row"], e["ded_row"] = ar, dr
        e["ann_grid"]  = {d + 1: Af.cell(ar, AN_DAY0 + d).value for d in range(DAYS)}
        e["sick_grid"] = {d + 1: Kf.cell(ar, AN_DAY0 + d).value for d in range(DAYS)}
        e["ann_open"]  = Af.cell(ar, AN_OPEN).value
        e["sick_open"] = Kf.cell(ar, AN_OPEN).value
        e["ded_grid"]  = {d + 1: Xf.cell(dr, DED_DAY0 + d).value for d in range(DAYS)}
        e["ded_old"]   = Xf.cell(dr, DED_OLD).value

    # ============================================== [2] البنية والمدخلات الخام
    rep.line("[2] بنية الملف والمدخلات الخام")
    rep.line("-" * 78)
    rep.line(f"    سبعة شيتات: SALARY (كشف)، الدوام (محرّك التصنيف)، Friday (نسبة الجمعة)،")
    rep.line(f"    Annual و SICK (أرصدة إجازات بشبكة أيام)، الخصمات، سلف.")
    rep.line(f"    مقام الساعة: 8 × A3({num(S.cell(3,1).value):g}) = {hour_div:g} ساعة.")
    rep.line(f"    الموظفون: {len(emps)} صفاً (27..40). صفوف القالب: 41..86 (46 صفاً).")
    dup = [n for n, c in name_rows.items() if c > 1]
    rep.line(f"    الأسماء فريدة (شرط صحة INDEX/MATCH في «الدوام»): "
             + ("✓" if not dup else f"✗ مكرَّر: {dup}"))
    modes = Counter(e["mode"] for e in emps)
    rep.line(f"    نوع الدوام: " + "، ".join(f"{k}={v}" for k, v in modes.items()))
    types = Counter(e["type"] for e in emps)
    rep.line(f"    الأنماط: " + "، ".join(f"{k}={v}" for k, v in types.items()))
    banks = Counter(e["bank"] for e in emps)
    rep.line(f"    قنوات الصرف: " + "، ".join(f"{k}={v}" for k, v in banks.items()))
    adv_rows = sum(1 for r in ADV.iter_rows(min_row=2, values_only=True) if any(v is not None for v in r))
    rep.line(f"    شيت «سلف»: {adv_rows} صفاً بعد العناوين ⇒ فارغ تماماً "
             f"(وكل خلايا «سلف» و«سلف قديمة» في الكشف أصفار يدوية).")
    rep.line("")

    # ==================================================== [3] أنماط الروستر
    rep.line("[3] أنماط الروستر الأربعة — مُعاد حسابها من شبكة الأيام")
    rep.line("-" * 78)
    for p in live_pats:
        off = [d for d, v in p["roster"].items() if not isnum(v)]
        rep.line(f"    {p['label']:<3} (صف {p['row']}): {p['days']} يوماً × "
                 f"{p['hours']/p['days']:g} = {p['hours']:g} ساعة — أيام الراحة: "
                 + "، ".join(str(d) for d in off))
        rep.check(f"SALARY!C{p['row']}", f"عدد أيام النمط {p['label']}",
                  S.cell(p["row"], C_RATE).value, p["days"])
        rep.check(f"SALARY!AK{p['row']}", f"ساعات النمط {p['label']}",
                  S.cell(p["row"], C_TOTAL).value, p["hours"])
        rep.check(f"SALARY!B{p['row']}", f"وسم النمط {p['label']}",
                  S.cell(p["row"], C_NAME).value, p["label"], kind="text")
        rep.check(f"SALARY!AL{p['row']}", f"AL النمط {p['label']}",
                  S.cell(p["row"], C_REQ).value, p["label"], kind="text")
    ph_cells = [(p["label"], d) for p in live_pats for d, v in p["roster"].items()
                if isinstance(v, str) and v.strip().upper() == "PH"]
    rep.line(f"    خلايا PH في كل الأنماط: {len(ph_cells)} ⇒ فرع «العيد» ميت بنيوياً في هذا الملف.")
    m = next((p for p in live_pats if p["label"] == "M"), None)
    if m:
        eid_off = [d for d in EID_DAYS if not isnum(m["roster"][d])]
        rep.line(f"    نمط M: أيام {'، '.join(str(d) for d in EID_DAYS)} (الاستقلال والأضحى) "
                 f"مُفرَّغة كراحة عادية بلا وسم PH ⇒ {len(eid_off)}/6 ✓")
    for r in range(PAT_FIRST, PAT_LAST + 1):
        p = patterns[r]
        if p["label"] is None:
            rep.check(f"SALARY!C{r}", "أيام صف نمط فارغ", S.cell(r, C_RATE).value, 0)
            rep.check(f"SALARY!AK{r}", "ساعات صف نمط فارغ", S.cell(r, C_TOTAL).value, 0)
    rep.line("")

    # ================================================ [4] الدوام: التصنيف اليومي
    rep.line("[4] «الدوام» — التصنيف اليومي خليةً خلية (Basic / Over_1 / Over_2 / Over-ph)")
    rep.line("-" * 78)

    def classify(roster_v, act_v):
        """منطق أعمدة «الدوام» الأربعة كما هي مكتوبة في المعادلات."""
        is_ph = isinstance(roster_v, str) and roster_v.strip().upper() == "PH"
        ros, act = num(roster_v), num(act_v)
        if is_ph:
            return 0.0, 0.0, 0.0, act
        if ros == 0:
            return 0.0, 0.0, (act if act > 0 else 0.0), 0.0
        return (ros if act >= ros else act), (act - ros if act >= ros else 0.0), 0.0, 0.0

    for e in emps:
        k = e["row"] + DW_OFF
        pr = patterns[pat_row_of.get(e["type"], pat_row_of.get(0))]
        e["dw_row"], e["pat"] = k, pr
        rep.check(f"الدوام!B{k}", "الاسم", D.cell(k, DW_NAME).value, e["name"], kind="text")
        rep.check(f"الدوام!C{k}", "النمط", D.cell(k, DW_TYPE).value, e["type"], kind="text")
        bas = ot = rst = ph = 0.0
        for d in range(1, DAYS + 1):
            c = DW_ORIG0 + d - 1
            rep.check(f"الدوام!{c}/{k} (يوم {d})", "نسخة الفعلي",
                      D.cell(k, c).value, num(e["act"][d]))
            b, o, s, p = classify(pr["roster"][d], e["act"][d])
            bas, ot, rst, ph = bas + b, ot + o, rst + s, ph + p
            rep.check(f"الدوام!R{k} يوم {d}", "Basic",   D.cell(k, DW_BAS0 + d - 1).value, b)
            rep.check(f"الدوام!R{k} يوم {d}", "Over_1",  D.cell(k, DW_OT0  + d - 1).value, o)
            rep.check(f"الدوام!R{k} يوم {d}", "Over_2",  D.cell(k, DW_RST0 + d - 1).value, s)
            rep.check(f"الدوام!R{k} يوم {d}", "Over-ph", D.cell(k, DW_PH0  + d - 1).value, p)
            rep.check(f"الدوام!R{k} يوم {d}", "الروستر", D.cell(k, DW_ROS0 + d - 1).value,
                      num(pr["roster"][d]))
        tot = sum(num(v) for v in e["act"].values())
        e.update(basic=bas, ot=ot, rest=rst, ph=ph, total=tot)
        rep.check(f"الدوام!AI{k}", "مجموع الفعلي", D.cell(k, DW_ORIG_SUM).value, tot)
        rep.check(f"الدوام!BP{k}", "Basic",   D.cell(k, DW_BAS_SUM).value, bas)
        rep.check(f"الدوام!CW{k}", "Over_1",  D.cell(k, DW_OT_SUM).value,  ot)
        rep.check(f"الدوام!ED{k}", "Over_2",  D.cell(k, DW_RST_SUM).value, rst)
        rep.check(f"الدوام!FK{k}", "Over-ph", D.cell(k, DW_PH_SUM).value,  ph)
        rep.check(f"الدوام!GR{k}", "مجموع الروستر", D.cell(k, DW_ROS_SUM).value, pr["hours"])

    # صفوف القالب في «الدوام» (تُحلّ إلى صف نمط فارغ ⇒ أصفار)
    tpl_zero = 0
    for k in range(EMP_LAST + DW_OFF + 1, DW_LAST_ROW + 1):
        for col in (DW_ORIG_SUM, DW_BAS_SUM, DW_OT_SUM, DW_RST_SUM, DW_PH_SUM):
            rep.check(f"الدوام!R{k}", "مجموع صف قالب", D.cell(k, col).value, 0)
            tpl_zero += 1
        for d in range(1, DAYS + 1):
            for base in (DW_ORIG0, DW_BAS0, DW_OT0, DW_RST0, DW_PH0):
                rep.check(f"الدوام!R{k} يوم {d}", "خلية صف قالب", D.cell(k, base + d - 1).value, 0)
                tpl_zero += 1
    rep.line(f"    {len(emps)} موظفاً × 31 يوماً × خمس كتل (فعلي + التصنيفات الأربعة) + الروستر،")
    rep.line(f"    و{tpl_zero} خلية في صفوف القالب (16..61) — كلها أصفار.")
    rep.line(f"    مجموع الساعات: {sum(e['total'] for e in emps):g} = أساسي "
             f"{sum(e['basic'] for e in emps):g} + إضافي {sum(e['ot'] for e in emps):g} + "
             f"عمل راحة {sum(e['rest'] for e in emps):g} + عيد {sum(e['ph'] for e in emps):g}")
    rep.line("")

    # ================================================ [5] Friday
    rep.line("[5] Friday — نسبة الجمعة الأسبوعية وبدل العيد")
    rep.line("-" * 78)
    # صفوف الأنماط: روستر منسوخ + العدّادات + معادلة النسبة القالبية
    for i, r in enumerate(range(FR_PAT_FIRST, FR_PAT_LAST + 1)):
        sr = PAT_FIRST + i
        p = patterns[sr]
        for d in range(DAYS):
            rep.check(f"Friday!R{r} يوم {d+1}", "نسخة الروستر",
                      F.cell(r, FR_DAY0 + d).value, num(p["roster"][d + 1]))
        rep.check(f"Friday!D{r}", "أيام النمط", F.cell(r, FR_PATDAYS).value, p["days"])
        rep.check(f"Friday!AK{r}", "عدّاد الأيام", F.cell(r, FR_CNT).value, p["days"])
        rep.check(f"Friday!E{r}", "الوسم", F.cell(r, FR_TYPE).value,
                  p["label"] if p["label"] is not None else 0, kind="text")
        # معادلة النسبة القالبية: COUNT على خلايا معادلات ⇒ 6 دائماً ⇒ 8 دائماً
        for col, (a, b) in ((42, (11, 16)), (43, (18, 23)), (44, (25, 30))):
            f = Ff.cell(r, col).value
            if isinstance(f, str) and f.startswith("="):
                cnt = sum(1 for d in range(a, b + 1)
                          if isnum(F.cell(r, FR_DAY0 + d - 1).value))
                rep.check(f"Friday!R{r}C{col}", "نسبة قالبية",
                          F.cell(r, col).value, FRIDAY_SCALE.get(cnt, 0.0))

    fri_dev, eid_rows = [], []
    for e in emps:
        fr = e["fr_row"]
        rep.check(f"Friday!B{fr}", "الاسم", F.cell(fr, FR_NAME).value, e["name"], kind="text")
        rep.check(f"Friday!C{fr}", "البدل (عنوانه «راتب»)", F.cell(fr, FR_ALLOW).value, e["allow"])
        rep.check(f"Friday!E{fr}", "النمط", F.cell(fr, FR_TYPE).value, e["type"], kind="text")
        rep.check(f"Friday!D{fr}", "أيام النمط", F.cell(fr, FR_PATDAYS).value, e["pat"]["days"])
        rep.check(f"Friday!AW{fr}", "نوع الدوام", F.cell(fr, 49).value, e["mode"], kind="text")
        wsum = sum(e["fr_weeks"])
        rep.check(f"Friday!AT{fr}", "مجموع النسبة", F.cell(fr, FR_SUM).value, wsum)
        rep.check(f"Friday!AU{fr}", "النسبة + العيد", F.cell(fr, FR_SUMEID).value, wsum + e["fr_eid"])
        e["fri"] = wsum + e["fr_eid"]
        # إعادة حساب النسبة من الحضور بقاعدة القالب
        exp = []
        for i, win in enumerate(FRIDAY_WINDOWS):
            if win is None:
                exp.append(0.0)
                continue
            worked = sum(1 for d in range(win[0], win[1] + 1) if num(e["act"][d]) > 0)
            ros_days = sum(1 for d in range(win[0], win[1] + 1) if isnum(e["pat"]["roster"][d]))
            ros_worked = sum(1 for d in range(win[0], win[1] + 1)
                             if isnum(e["pat"]["roster"][d]) and num(e["act"][d]) > 0)
            exp.append(FRIDAY_SCALE.get(worked, 0.0))
            if not eq(exp[-1], e["fr_weeks"][i]):
                fri_dev.append((e, i, win, worked, ros_worked, ros_days,
                                e["fr_weeks"][i], exp[-1]))
        e["fri_expected"] = sum(exp)
        if e["fr_eid"]:
            eid_rows.append(e)
    rep.line(f"    خلايا F1..F6 وبدل العيد **مدخلات يدوية بلا معادلة** في كل الصفوف الأربعة عشر.")
    rep.line(f"    مجموع النسبة في الملف: {num(F.cell(FR_TOT_ROW, FR_SUM).value):g} ساعة، "
             f"ومجموع بدل العيد: {num(F.cell(FR_TOT_ROW, FR_EIDCOL).value):g} ساعة.")
    rep.check(f"Friday!AT{FR_TOT_ROW}", "مجموع النسبة",
              F.cell(FR_TOT_ROW, FR_SUM).value, sum(sum(e["fr_weeks"]) for e in emps))
    rep.check(f"Friday!AV{FR_TOT_ROW}", "مجموع بدل العيد",
              F.cell(FR_TOT_ROW, FR_EIDCOL).value, sum(e["fr_eid"] for e in emps))
    for r in range(FR_EMP_LAST + 1, FR_TPL_LAST + 1):
        rep.check(f"Friday!AT{r}", "صف قالب", F.cell(r, FR_SUM).value, 0)
        rep.check(f"Friday!AU{r}", "صف قالب", F.cell(r, FR_SUMEID).value, 0)
    rep.line("")

    # ============================== [6] Annual / SICK / الخصمات
    rep.line("[6] Annual و SICK و«الخصمات» — أرصدة الإجازات والخصومات")
    rep.line("-" * 78)
    for e in emps:
        ar, dr = e["an_row"], e["ded_row"]
        for tag, sh, grid, opencell in (("Annual", A, e["ann_grid"], e["ann_open"]),
                                        ("SICK",   K, e["sick_grid"], e["sick_open"])):
            taken = sum(num(v) for v in grid.values())
            left  = num(opencell) - taken
            paid  = taken if left > 0 else num(opencell)
            rep.check(f"{tag}!AH{ar}", "المأخوذ", sh.cell(ar, AN_TAKEN).value, taken)
            rep.check(f"{tag}!AJ{ar}", "الرصيد بعد الشهر", sh.cell(ar, AN_LEFT).value, left)
            rep.check(f"{tag}!AK{ar}", "المدفوع", sh.cell(ar, AN_PAID).value, paid)
            rep.check(f"{tag}!A{ar}", "الرقم", sh.cell(ar, AN_NUM).value, e["seq"])
            rep.check(f"{tag}!B{ar}", "الاسم", sh.cell(ar, AN_NAME).value, e["name"], kind="text")
            rep.check(f"{tag}!AL{ar}", "نوع الدوام", sh.cell(ar, AN_MODE).value, e["mode"], kind="text")
            e[("ann" if tag == "Annual" else "sick") + "_taken"] = taken
            e[("ann" if tag == "Annual" else "sick") + "_paid"]  = paid
            e[("ann" if tag == "Annual" else "sick") + "_left"]  = left
        dtaken = sum(num(v) for v in e["ded_grid"].values())
        rep.check(f"الخصمات!AH{dr}", "المأخوذ", X.cell(dr, DED_TAKEN).value, dtaken)
        rep.check(f"الخصمات!AK{dr}", "المجموع", X.cell(dr, DED_TOTAL).value,
                  dtaken + num(e["ded_old"]))
        rep.check(f"الخصمات!B{dr}", "الاسم", X.cell(dr, DED_NAME if False else 2).value,
                  e["name"], kind="text")
        e["ded_total"] = dtaken + num(e["ded_old"])
    for tag, sh, first, last in (("Annual", A, AN_EMP_LAST + 1, AN_LAST_ROW),
                                 ("SICK",   K, AN_EMP_LAST + 1, AN_LAST_ROW),
                                 ("الخصمات", X, DED_EMP_LAST + 1, DED_LAST_ROW)):
        for r in range(first, last + 1):
            rep.check(f"{tag}!AH{r}", "صف قالب", sh.cell(r, AN_TAKEN).value, 0)
    ann_tot = sum(e["ann_paid"] for e in emps)
    sick_tot = sum(e["sick_paid"] for e in emps)
    rep.line(f"    سنوية مدفوعة: {ann_tot:g} ساعة على {sum(1 for e in emps if e['ann_paid']):g} أشخاص؛ "
             f"مرضية: {sick_tot:g} ساعة على {sum(1 for e in emps if e['sick_paid']):g}.")
    rep.line(f"    «الخصمات» صفر لكل الأربعة عشر (الشبكة فارغة تماماً).")
    rep.line("")

    # ================================================ [7] SALARY: أعمدة الكشف
    rep.line("[7] SALARY — الأعمدة المحسوبة لكل موظف")
    rep.line("-" * 78)
    k_days = patterns[pat_row_of["K"]]["days"] if "K" in pat_row_of else 27   # $C$5
    ssc_thr = {}
    for e in emps:
        r, ro = e["row"], e["row"]
        rate, mode = e["rate"], e["mode"]
        req = e["pat"]["hours"] if e["type"] is not None else "0"
        hourly = rate / hour_div

        rep.check(f"SALARY!AK{r}", "مجموع الساعات", S.cell(r, C_TOTAL).value, e["total"])
        rep.check(f"SALARY!AL{r}", "المطلوب", S.cell(r, C_REQ).value, req)
        rep.check(f"SALARY!AM{r}", "الأساسي", S.cell(r, C_BASIC).value, e["basic"])
        rep.check(f"SALARY!AP{r}", "نسبة الجمعة", S.cell(r, C_FRI).value, e["fri"])
        rep.check(f"SALARY!AQ{r}", "عمل يوم الراحة", S.cell(r, C_REST).value, e["rest"])
        # الأعمدة التي حُذفت معادلتها في بعض الصفوف: القيمة المقروءة هي المدخل
        sheet_ot  = S.cell(r, C_OT).value
        sheet_eid = S.cell(r, C_EID).value
        has_ot_f  = isinstance(Sf.cell(r, C_OT).value, str)
        has_eid_f = isinstance(Sf.cell(r, C_EID).value, str)
        if has_ot_f:
            rep.check(f"SALARY!AN{r}", "الإضافي", sheet_ot, e["ot"])
        if has_eid_f:
            rep.check(f"SALARY!AO{r}", "ساعات العيد", sheet_eid, e["ph"])
        ot_used, ph_used = num(sheet_ot), num(sheet_eid)
        e["ot_used"], e["ph_used"] = ot_used, ph_used
        if isinstance(Sf.cell(r, C_CONT).value, str):
            rep.check(f"SALARY!AR{r}", "الاستمرار", S.cell(r, C_CONT).value,
                      eq(e["basic"] + ot_used + e["rest"] + ph_used, e["total"]), kind="bool")

        # الراتب الأساسي
        if mode == "شهري":
            base = hourly * (e["basic"] + e["fri"])
        elif mode == "يوميات":
            base = (e["basic"] / 12.0) * (rate / k_days)
        else:                                   # شفتات
            base = e["basic"] * (rate / num(req)) if num(req) else 0.0
        rep.check(f"SALARY!AV{r}", "الراتب الأساسي", S.cell(r, C_BASEPAY).value, base)
        rep.check(f"SALARY!BQ{r}", "راتب الدوام", S.cell(r, C_WORKPAY).value, base)

        # الإضافي / العيد / عمل الراحة
        if mode in ("شهري", "شفتات"):
            otpay  = ot_used * hourly * 1.25
            eidpay = ph_used * hourly * 1.25
        else:
            otpay  = ot_used * (290.0 / hour_div) * 1.25
            eidpay = ph_used * (290.0 / hour_div) * 1.5
        if mode == "شهري":
            rstpay = e["rest"] * hourly * 1.5
        elif mode == "شفتات":
            rstpay = e["rest"] * hourly * 1.25
        else:
            rstpay = e["rest"]
        # العمود المحذوف يساهم بصفر (كما في الملف)؛ والعمود القائم بقيمته المعاد حسابها
        if isinstance(Sf.cell(r, C_OTPAY).value, str):
            rep.check(f"SALARY!AW{r}", "أجر الإضافي", S.cell(r, C_OTPAY).value, otpay)
        else:
            otpay = 0.0
        if isinstance(Sf.cell(r, C_EIDPAY).value, str):
            rep.check(f"SALARY!AX{r}", "أجر العيد", S.cell(r, C_EIDPAY).value, eidpay)
        else:
            eidpay = 0.0
        if isinstance(Sf.cell(r, C_RESTPAY).value, str):
            rep.check(f"SALARY!AY{r}", "أجر عمل الراحة", S.cell(r, C_RESTPAY).value, rstpay)
        else:
            rstpay = 0.0
        used = otpay + rstpay + eidpay
        rep.check(f"SALARY!AZ{r}", "مجموع الإضافي", S.cell(r, C_OTSUM).value, used)
        e.update(base=base, otpay=otpay, eidpay=eidpay, rstpay=rstpay, otsum=used,
                 hourly=hourly, req=req)

        # البدلات: أيام الأساسي>0 ÷ أيام النمط × البدل
        bdays = sum(1 for d in range(1, DAYS + 1)
                    if classify(e["pat"]["roster"][d], e["act"][d])[0] > 0)
        allowp = (bdays / e["pat"]["days"] * e["allow"]) if e["pat"]["days"] else 0.0
        rep.check(f"SALARY!BA{r}", "البدلات", S.cell(r, C_ALLOWP).value, allowp)
        rep.check(f"SALARY!BC{r}", "مجموع البدلات", S.cell(r, C_ALLOWSUM).value, allowp + e["pers"])
        e["basic_days"], e["allowp"] = bdays, allowp

        # مرضية / سنوية
        rep.check(f"SALARY!BE{r}", "ساعات مرضية", S.cell(r, C_SICKH).value, e["sick_paid"])
        rep.check(f"SALARY!BF{r}", "بدل مرضية", S.cell(r, C_SICKPAY).value, hourly * e["sick_paid"])
        rep.check(f"SALARY!BG{r}", "ساعات سنوية", S.cell(r, C_ANNH).value, e["ann_paid"])
        rep.check(f"SALARY!BH{r}", "بدل سنوية", S.cell(r, C_ANNPAY).value, hourly * e["ann_paid"])

        # المستحق
        gross = (base + used + allowp + e["pers"] + e["diff"]
                 + hourly * e["sick_paid"] + hourly * e["ann_paid"])
        if isinstance(Sf.cell(r, C_GROSS).value, str):
            rep.check(f"SALARY!BI{r}", "مجموع المستحق", S.cell(r, C_GROSS).value, gross)
            gross_used = gross
        else:                                   # قيمة يدوية ⇒ مدخل لا ناتج
            gross_used = num(Sf.cell(r, C_GROSS).value)

        # الضمان: العتبة مقروءة من نصّ المعادلة (تختلف من صف لصف)
        fj = Sf.cell(r, C_SSC).value
        if isinstance(fj, str):
            thr = int(re.search(r">=(\d+)", fj).group(1))
            ssc_thr[r] = thr
            cnt30 = sum(1 for d in range(1, DAYS) if isnum(e["act"][d]))   # F..AI
            ssc = rate * 0.075 if cnt30 >= thr else 0.0
            rep.check(f"SALARY!BJ{r}", "الضمان", S.cell(r, C_SSC).value, ssc)
        else:
            ssc = num(Sf.cell(r, C_SSC).value)   # محذوفة ⇒ صفر

        # الخصومات / الاستقطاعات / الصافي
        if isinstance(Sf.cell(r, C_DED).value, str):
            rep.check(f"SALARY!BM{r}", "الخصومات", S.cell(r, C_DED).value, e["ded_total"])
            ded = e["ded_total"]
        else:
            ded = num(Sf.cell(r, C_DED).value)   # قيمة يدوية
        dedsum = e["advold"] + e["adv"] + ssc + ded
        rep.check(f"SALARY!BN{r}", "مجموع الاستقطاعات", S.cell(r, C_DEDSUM).value, dedsum)
        rep.check(f"SALARY!BO{r}", "صافي الراتب", S.cell(r, C_NET).value, gross_used - dedsum)
        e.update(gross=gross_used, ssc=ssc, ded=ded, dedsum=dedsum, net=gross_used - dedsum)

        # أعمدة الهوية والعدّادات
        rep.check(f"SALARY!BV{r}", "الاسم (تكرار)", S.cell(r, C_NAME2).value, e["name"], kind="text")
        rep.check(f"SALARY!BY{r}", "نظام العمل", S.cell(r, C_SYS).value, e["mode"], kind="text")
        rep.check(f"SALARY!BZ{r}", "عدد أيام الدوام", S.cell(r, C_ATTDAYS).value,
                  sum(1 for d in range(1, DAYS + 1) if isnum(e["act"][d])))
        # CA / CB (كتلة بلا عنوان — تظهر في صفوف اليوميات النقدية فقط)
        if isinstance(Sf.cell(r, C_CA).value, str):
            ca = (290.0 / rate) * gross_used if rate else 0.0
            rep.check(f"SALARY!CA{r}", "CA", S.cell(r, C_CA).value, ca)
        else:
            ca = num(Sf.cell(r, C_CA).value)     # 290 يدوية
        if isinstance(Sf.cell(r, C_CB).value, str):
            rep.check(f"SALARY!CB{r}", "CB", S.cell(r, C_CB).value, gross_used - ca)

        # مرآة «الدوام»
        for dc, sc in DW_MIRROR.items():
            v = S.cell(r, sc).value
            kind = "text" if isinstance(v, str) else "num"
            rep.check(f"الدوام!R{e['dw_row']}C{dc}", "مرآة الكشف",
                      D.cell(e["dw_row"], dc).value, v if kind == "text" else num(v), kind=kind)
        rep.check(f"الدوام!IC{e['dw_row']}", "باقي السنوية",
                  D.cell(e["dw_row"], DW_ANN_REM).value, e["ann_left"])
        rep.check(f"الدوام!ID{e['dw_row']}", "باقي المرضية",
                  D.cell(e["dw_row"], DW_SICK_REM).value, e["sick_left"])

    # صفوف القالب في SALARY
    for r in range(EMP_LAST + 1, TPL_LAST + 1):
        for col, lbl in ((C_TOTAL, "AK"), (C_BASIC, "AM"), (C_BASEPAY, "AV"),
                         (C_OTSUM, "AZ"), (C_GROSS, "BI"), (C_DEDSUM, "BN"), (C_NET, "BO")):
            rep.check(f"SALARY!{lbl}{r}", "صف قالب", S.cell(r, col).value, 0)
    rep.line(f"    {len(emps)} صفاً × نحو 30 عموداً محسوباً + مرآة «الدوام» (36 عموداً) "
             f"+ 46 صف قالب.")
    rep.line("")

    # ============================= [8] الإجمالي والملخص والكتلة القديمة
    rep.line("[8] صف الإجمالي (87) وصفوف الفحص (88) وملخص القنوات (89–90) والكتلة القديمة (91–108)")
    rep.line("-" * 78)
    rep.check("SALARY!C87", "مجموع الرواتب", S.cell(TOTALS_ROW, C_RATE).value,
              sum(e["rate"] for e in emps))
    rep.check("SALARY!D87", "مجموع البدلات الخام", S.cell(TOTALS_ROW, C_ALLOW).value,
              sum(e["allow"] for e in emps))
    tot_map = {
        C_TOTAL: ("AK", lambda e: e["total"]),        C_REQ: ("AL", lambda e: num(e["req"])),
        C_BASIC: ("AM", lambda e: e["basic"]),        C_OT: ("AN", lambda e: e["ot_used"]),
        C_EID: ("AO", lambda e: e["ph_used"]),        C_FRI: ("AP", lambda e: e["fri"]),
        C_REST: ("AQ", lambda e: e["rest"]),          C_BASEPAY: ("AV", lambda e: e["base"]),
        C_OTPAY: ("AW", lambda e: e["otpay"]),
        C_RESTPAY: ("AY", lambda e: e["rstpay"]),
        C_OTSUM: ("AZ", lambda e: e["otsum"]),        C_ALLOWP: ("BA", lambda e: e["allowp"]),
        C_ALLOWPERS: ("BB", lambda e: e["pers"]),     C_ALLOWSUM: ("BC", lambda e: e["allowp"] + e["pers"]),
        C_DIFF: ("BD", lambda e: e["diff"]),          C_SICKH: ("BE", lambda e: e["sick_paid"]),
        C_SICKPAY: ("BF", lambda e: e["hourly"] * e["sick_paid"]),
        C_ANNH: ("BG", lambda e: e["ann_paid"]),
        C_ANNPAY: ("BH", lambda e: e["hourly"] * e["ann_paid"]),
        C_GROSS: ("BI", lambda e: e["gross"]),        C_SSC: ("BJ", lambda e: e["ssc"]),
        C_ADV: ("BK", lambda e: e["adv"]),            C_ADVOLD: ("BL", lambda e: e["advold"]),
        C_DED: ("BM", lambda e: e["ded"]),            C_DEDSUM: ("BN", lambda e: e["dedsum"]),
        C_NET: ("BO", lambda e: e["net"]),            C_WORKPAY: ("BQ", lambda e: e["base"]),
    }
    for col, (lbl, fn) in tot_map.items():
        rep.check(f"SALARY!{lbl}87", "إجمالي العمود", S.cell(TOTALS_ROW, col).value,
                  sum(fn(e) for e in emps))
    rep.check("SALARY!BP87", "إجمالي «باقي السلف»", S.cell(TOTALS_ROW, 68).value, 0)

    g87 = num(S.cell(TOTALS_ROW, C_GROSS).value)
    parts = sum(num(S.cell(TOTALS_ROW, c).value)
                for c in (C_BASEPAY, C_OTSUM, C_ALLOWSUM, C_SICKPAY, C_ANNPAY, C_DIFF))
    rep.check("SALARY!BI88", "فحص المستحق", S.cell(CHECKS_ROW, C_GROSS).value,
              eq(g87, parts), kind="bool")
    rep.check("SALARY!BO88", "فحص الصافي", S.cell(CHECKS_ROW, C_NET).value,
              eq(num(S.cell(TOTALS_ROW, C_NET).value),
                 g87 - num(S.cell(TOTALS_ROW, C_DEDSUM).value)), kind="bool")
    cash_net = sum(e["net"] for e in emps if e["bank"] == "نقدي")
    cash_cnt = sum(1 for e in emps if e["bank"] == "نقدي")
    rep.check("SALARY!BO89", "صافي النقدي", S.cell(CASH_ROW, C_NET).value, cash_net)
    rep.check("SALARY!BQ89", "عدّاد النقدي", S.cell(CASH_ROW, C_WORKPAY).value, cash_cnt)
    rep.check("SALARY!BO90", "صافي البنك", S.cell(BANK_ROW, C_NET).value,
              sum(e["net"] for e in emps) - cash_net)
    rep.check("SALARY!BQ90", "عدّاد البنك", S.cell(BANK_ROW, C_WORKPAY).value,
              sum(1 for e in emps if e["bank"] is not None) - cash_cnt)
    rep.check("SALARY!BR91", "فحص عدد الصفوف", S.cell(91, 70).value,
              (cash_cnt + (sum(1 for e in emps if e["bank"] is not None) - cash_cnt))
              == sum(1 for r in range(EMP_FIRST, TPL_LAST + 1) if isnum(S.cell(r, C_NUM).value)),
              kind="bool")
    # الكتلة القديمة: BP{r} = BO{r-64} − F{r}
    old = []
    for r in range(OLD_FIRST, OLD_LAST + 1):
        src = r - 64
        oldname = Sf.cell(r, C_NAME).value
        oldnet  = num(Sf.cell(r, 6).value)
        rep.check(f"SALARY!BP{r}", "فرق الكتلة القديمة", S.cell(r, 68).value,
                  num(S.cell(src, C_NET).value) - oldnet)
        old.append((r, src, oldname, oldnet, num(S.cell(src, C_NET).value)))
    # SUBTOTAL يتجاهل خلايا SUBTOTAL المتداخلة داخل مداه (BO87) والقيم المنطقية (BO88)
    mixed = 0.0
    mixed_parts = []
    for r in range(37, OLD_LAST + 1):
        f = Sf.cell(r, C_NET).value
        if isinstance(f, str) and "SUBTOTAL" in f.upper():
            continue
        v = S.cell(r, C_NET).value
        if isinstance(v, bool):
            continue
        if num(v):
            mixed_parts.append(r)
        mixed += num(v)
    rep.check(f"SALARY!BO{OLD_SUBTOTAL_ROW}", "SUBTOTAL المخلوط",
              S.cell(OLD_SUBTOTAL_ROW, C_NET).value, mixed)
    rep.line(f"    المستحق {g87:,.2f}  −  الاستقطاعات "
             f"{num(S.cell(TOTALS_ROW, C_DEDSUM).value):,.2f}  =  "
             f"الصافي {num(S.cell(TOTALS_ROW, C_NET).value):,.2f} دينار")
    rep.line(f"    القنوات: نقدي {cash_cnt} صفاً بـ{cash_net:,.2f}؛ "
             f"بنك {sum(1 for e in emps if e['bank'] is not None) - cash_cnt} صفاً بـ"
             f"{sum(e['net'] for e in emps) - cash_net:,.2f}.")
    rep.line("")

    # =============================================== [1] الفروقات (يُعرض أولاً)
    head = ["[1] نتيجة المطابقة خليةً خلية", "-" * 78]
    rep.lines[len(rep.lines):] = []
    body = rep.lines
    rep.lines = []
    rep.line(head[0]); rep.line(head[1])
    rep.render_failures()
    rep.line("")
    rep.lines += body

    # ================ [9] شذوذ المعادلات: أعمدة محذوفة أو خارجة عن قاعدة عمودها
    rep.line("[9] كل خلية خرجت عن معادلة عمودها — محذوفة أو يدوية أو بصيغة أخرى")
    rep.line("-" * 78)
    manual, deleted, variant = [], [], []
    CHECK_COLS = [(C_TOTAL, "AK"), (C_REQ, "AL"), (C_BASIC, "AM"), (C_OT, "AN"),
                  (C_EID, "AO"), (C_FRI, "AP"), (C_REST, "AQ"), (C_CONT, "AR"),
                  (C_BASEPAY, "AV"), (C_OTPAY, "AW"), (C_EIDPAY, "AX"), (C_RESTPAY, "AY"),
                  (C_OTSUM, "AZ"), (C_ALLOWP, "BA"), (C_ALLOWSUM, "BC"), (C_SICKH, "BE"),
                  (C_SICKPAY, "BF"), (C_ANNH, "BG"), (C_ANNPAY, "BH"), (C_GROSS, "BI"),
                  (C_SSC, "BJ"), (C_DED, "BM"), (C_DEDSUM, "BN"), (C_NET, "BO"),
                  (C_WORKPAY, "BQ"), (C_ATTDAYS, "BZ")]
    generations = []
    for col, lbl in CHECK_COLS:
        live = Counter(shape(Sf.cell(e["row"], col).value) for e in emps
                       if shape(Sf.cell(e["row"], col).value))
        modal = live.most_common(1)[0][0] if live else None
        for e in emps:
            r = e["row"]
            v = Sf.cell(r, col).value
            sh = shape(v)
            if sh is None:
                (manual if v is not None else deleted).append((r, lbl, e["name"], v))
            elif modal and sh != modal:
                variant.append((r, lbl, e["name"], v))
        # أجيال المعادلة: هل صفوف القالب تحمل صيغة أخرى غير صيغة الصفوف الحية؟
        tpl = Counter()
        for r in range(EMP_LAST + 1, TPL_LAST + 1):
            sh = shape(Sf.cell(r, col).value)
            if sh:
                tpl[sh] += 1
        others = {s: n for s, n in tpl.items() if s != modal}
        if modal and others:
            generations.append((lbl, modal, sorted(others.items(), key=lambda t: -t[1])))
    if deleted:
        rep.line(f"    ✗ معادلات **محذوفة** ({len(deleted)} خلية) — العمود فارغ فيُقرأ صفراً:")
        for r, lbl, nm, _ in deleted:
            rep.line(f"        {lbl}{r}  {nm}")
    if manual:
        rep.line(f"    ⚠ قيم **يدوية** فوق معادلة العمود ({len(manual)}):")
        for r, lbl, nm, v in manual:
            rep.line(f"        {lbl}{r} = {v!r}  ({nm})")
    if variant:
        rep.line(f"    ⚠ صيغة مختلفة عن قاعدة العمود بين الصفوف الحية ({len(variant)}) — "
                 f"كلها عتبات ضمان مختلفة، انظر [10](د):")
        for r, lbl, nm, v in variant:
            rep.line(f"        {lbl}{r}  ({nm}): {re.sub(chr(10), ' ', str(v))[:110]}")
    if not (deleted or manual or variant):
        rep.line("    لا شذوذ في الصفوف الحية. ✓")
    if generations:
        rep.line("")
        rep.line(f"    ⚠ أجيال معادلة متعدِّدة في العمود الواحد — صفوف القالب (41..86) تحمل")
        rep.line(f"      صيغة أقدم غير صيغة الصفوف الحية، فأي صف جديد يُنسخ منها يُحسب بقاعدة أخرى:")
        for lbl, modal, others in generations:
            rep.line(f"        العمود {lbl}: الصيغة الحية على {len(emps)} صفوف، ومعها "
                     + "، ".join(f"صيغة ثانية على {n} صف" for _, n in others))
            for s, n in others:
                rep.line(f"            ({n} صفاً) {s[:150]}")
    # أثر الحذف بالدينار
    if deleted:
        rep.line("")
        rep.line("    أثر الأعمدة المحذوفة بالدينار (ما كان سيُدفع لو بقيت المعادلة):")
        lost_total = 0.0
        for e in emps:
            miss = []
            if not isinstance(Sf.cell(e["row"], C_OTPAY).value, str) and e["ot"] > 0:
                v = e["ot"] * (e["hourly"] if e["mode"] != "يوميات" else 290.0 / hour_div) * 1.25
                miss.append((f"إضافي {e['ot']:g} ساعة", v))
            if not isinstance(Sf.cell(e["row"], C_RESTPAY).value, str) and e["rest"] > 0:
                v = (e["rest"] * e["hourly"] * 1.5 if e["mode"] == "شهري"
                     else e["rest"] * e["hourly"] * 1.25 if e["mode"] == "شفتات" else e["rest"])
                miss.append((f"عمل راحة {e['rest']:g} ساعة", v))
            if miss:
                s = sum(v for _, v in miss)
                lost_total += s
                rep.line(f"        صف {e['row']} {e['name']}: "
                         + "، ".join(f"{t} = {v:,.2f}" for t, v in miss)
                         + f"  ⇒ **{s:,.2f} دينار غير مدفوعة**")
        if lost_total:
            rep.line(f"      المجموع: **{lost_total:,.2f} دينار** لم تدخل الكشف بسبب حذف الأعمدة.")
    rep.line("")

    # =============================== [10] قواعد مستخرجة ومسائل موضوعية
    rep.line("[10] قواعد مستخرجة من الأرقام (لا من المعادلات وحدها)")
    rep.line("-" * 78)
    rep.line("    (أ) الشهري يُكمَّل إلى 248 ساعة: الأساسي + نسبة الجمعة + ساعات الإجازة:")
    for e in emps:
        if e["mode"] != "شهري":
            continue
        tot248 = e["basic"] + e["fri"] + e["ann_paid"] + e["sick_paid"]
        mark = "✓ = 248" if eq(tot248, hour_div) else f"✗ = {tot248:g}"
        rep.line(f"        {e['name'][:34]:34} أساسي {e['basic']:>5g} + جمعة {e['fri']:>4g} "
                 f"+ سنوية {e['ann_paid']:>3g} + مرضية {e['sick_paid']:>3g}  {mark}")
    rep.line(f"      ونمط M نفسه: روستر 168 + نسبة جمعة 32 + بدل عيد 48 = 248 ⇒ "
             f"القالب مصمَّم ليبلغ الشهري راتبه كاملاً.")
    rep.line("")
    rep.line("    (ب) بدل العيد (أيام 25–30 أيار) دُفع من عمود «نسبة الجمعة» بقيمة 48 ساعة")
    rep.line(f"        لـ{len(eid_rows)} من {len(emps)} — كلهم «شهري» على نمط M وله دوام؛ "
             f"والشفتات واليوميات صفر. وفرع PH في القالب (×1.25) لم يُستعمل إطلاقاً:")
    dbl = 0.0
    for e in eid_rows:
        eh = sum(num(e["act"][d]) for d in EID_DAYS)
        ed = sum(1 for d in EID_DAYS if num(e["act"][d]) > 0)
        extra = eh * e["hourly"] * 1.5
        dbl += 8 * e["hourly"]
        rep.line(f"        {e['name'][:30]:30} بدل 48 ساعة × {e['hourly']:.4f} = "
                 f"{48*e['hourly']:>7.2f}" +
                 (f"  ‖ وعمل {ed} من أيام العطلة ({eh:g} ساعة) فقُيِّدت «عمل راحة» "
                  f"×1.5 = {extra:,.2f} دينار فوقه" if eh else "  ‖ لم يعمل في أيام العطلة"))
    zero_eid = [e for e in emps if not e["fr_eid"]]
    rep.line(f"        بلا بدل عيد: " + "، ".join(f"{e['name'][:22]}({e['mode']})" for e in zero_eid))
    rep.line(f"        ⚠ الـ48 ساعة = ستة أيام × 8، ومنها **الجمعة 29 أيار** التي تدفعها أصلاً")
    rep.line(f"          خانة F5 (جمعة أسبوع 23–28) ⇒ ثمان ساعات مزدوجة لكل من الثمانية = "
             f"64 ساعة ≈ {dbl:,.2f} دينار. (هل العطلة الرسمية خمسة أيام أم ستة؟)")
    rep.line("")
    rep.line("    (ج) نسبة الجمعة: مدخلات يدوية — إعادة حسابها بقاعدة القالب "
             "(6 أيام⇒8، 5⇒6.66، 4⇒5.33، 3⇒4):")
    dev_m = [d for d in fri_dev if d[0]["mode"] == "شهري"]
    dev_o = [d for d in fri_dev if d[0]["mode"] != "شهري"]
    rep.line(f"        الشهريون فقط لهم نسبة جمعة: {sum(1 for e in emps if e['mode']=='شهري' and e['fri'])}"
             f" من {sum(1 for e in emps if e['mode']=='شهري')}؛ والشفتات واليوميات "
             f"**صفر بلا استثناء** ({len(dev_o)} خانة كانت القاعدة ستمنحهم فيها نسبة) ⇒")
    rep.line(f"        قاعدة «لا نسبة جمعة لغير الشهري» مؤكَّدة هنا للمرة الرابعة.")
    if dev_m:
        rep.line(f"        ✗ داخل الشهريين: {len(dev_m)} خانة تخالف القاعدة "
                 f"(أيام العمل تشمل أيام العطلة 25–30 لأنها ليست روستراً):")
        for e, i, win, worked, rw, ros, got, exp in dev_m:
            d = (exp - got) * e["hourly"]
            rep.line(f"        {e['name'][:28]:28} F{i+1} (أيام {win[0]}–{win[1]}): "
                     f"عمل {worked} يوماً منها {rw} على الروستر من {ros} "
                     f"⇒ القاعدة {exp:g} والمكتوب {got:g}  ({d:+.2f} دينار)")
        tot = sum((d[7] - d[6]) * d[0]["hourly"] for d in dev_m)
        rep.line(f"        صافي الأثر: القاعدة كانت ستدفع {abs(tot):,.2f} دينار "
                 f"{'أقلّ' if tot < 0 else 'أكثر'} ⇒ التعبئة اليدوية "
                 f"{'أسخى من' if tot < 0 else 'أضيق من'} القاعدة.")
        rep.line(f"        وأغلب المخالفات في خانة F5 (أسبوع 23–28) التي روستر نمط M فيه")
        rep.line(f"        يومان فقط (23 و24) — فلا يمكن «إكمال الأسبوع» فيها أصلاً، ومع ذلك")
        rep.line(f"        مُنحت 8 ساعات كاملة لستة أشخاص أحدهم لم يداوم فيها يوماً واحداً.")
    else:
        rep.line("        ✓ كل خانات الشهريين مطابقة للقاعدة.")
    rep.line("")
    rep.line("    (د) الضمان: 7.5% من **الراتب الكامل**، وعتبة الأيام تختلف من صف لصف:")
    for e in emps:
        r = e["row"]
        cnt30 = sum(1 for d in range(1, DAYS) if isnum(e["act"][d]))
        cnt31 = sum(1 for d in range(1, DAYS + 1) if isnum(e["act"][d]))
        t = ssc_thr.get(r)
        rep.line(f"        صف {r} {e['name'][:30]:30} عتبة "
                 f"{'محذوفة' if t is None else '≥' + str(t):>7}  أيام F..AI={cnt30:>2} "
                 f"(F..AJ={cnt31:>2})  ⇒ ضمان {e['ssc']:>6.2f}")
    thr_set = sorted(set(ssc_thr.values()))
    rep.line(f"      ثلاث عتبات مختلفة في ملف واحد: {thr_set}؛ وأربعة صفوف بلا معادلة ضمان "
             f"إطلاقاً (اليوميات الثلاثة + صف بلا دوام) ⇒ **الضمان قائمة يدوية لا قاعدة**.")
    rep.line(f"      والعتبة تعدّ F..AI فتُسقط اليوم 31 من العدّ، بينما «عدد أيام الدوام» "
             f"(BZ) يعدّ F..AJ ⇒ عدّادان مختلفان للشيء نفسه.")
    rep.line("")
    rep.line("    (هـ) اليوميات: ثلاثة مقامات مختلفة في الصف الواحد:")
    for e in emps:
        if e["mode"] != "يوميات":
            continue
        day_rate = e["rate"] / k_days
        rep.line(f"        {e['name'][:30]:30} الأساسي: {e['basic']:g}÷12 × "
                 f"({e['rate']:g}÷{k_days}) ⇒ ريت الساعة {day_rate/12:.4f}؛ "
                 f"الإضافي على 290: {(290.0/hour_div)*1.25:.4f}/ساعة "
                 f"(**{((290.0/hour_div)*1.25)/(day_rate/12):.2f}×** لا 1.25×)؛ "
                 f"عمل الراحة {e['rest']:g} ساعة = {e['rest']:g} دينار (**1.00/ساعة**)")
    rep.line("")
    rep.line("    (و) الإجازات المرضية والسنوية بريت الساعة الكامل — **بلا قاعدة «÷3»**؛")
    rep.line(f"        وأرصدة SICK قالبية (112 ساعة للجميع تقريباً) بينما أرصدة Annual "
             f"أرقام فردية (71.2966 … 407.3333).")
    rep.line("")

    # ============================ [11] نسخة الحضور المزدوجة في Friday
    rep.line("[11] نسخة الحضور اليدوية في Friday مقابل الأصل في SALARY")
    rep.line("-" * 78)
    drift = []
    for e in emps:
        for d in range(1, DAYS + 1):
            a, b = e["act"][d], e["fr_days"][d]
            if not eq(num(a), num(b)):
                drift.append((e, d, a, b))
    rep.line(f"    شبكة أيام Friday (F..AJ) **قيم يدوية منسوخة** لا معادلات: "
             f"{len(emps)*DAYS} خلية.")
    if drift:
        rep.line(f"    ✗ اختلاف بين النسختين في {len(drift)} خلية:")
        for e, d, a, b in drift:
            rep.line(f"        {e['name'][:30]:30} يوم {d}: SALARY={a!r} ≠ Friday={b!r}")
    else:
        rep.line("    ✓ النسختان متطابقتان تماماً — لكن التطابق اليوم لا يمنع الانحراف غداً.")
    rep.line("")

    # ============================ [12] أعطال القالب والكتلة القديمة
    rep.line("[12] أعطال بنيوية في القالب")
    rep.line("-" * 78)
    aj_hdr = S.cell(2, DAY0 + DAYS - 1).value
    rep.line(f"    • عمود اليوم 31 (AJ) تاريخه {aj_hdr} — أي **1 أيار مكرَّراً** لا 31 أيار،")
    rep.line(f"      فيوم 31 يظهر «الجمعة» في صف أسماء الأيام. الخطأ عرضي هنا لأن الحساب")
    rep.line(f"      يقوم على أرقام الأيام (صف 1) لا على التواريخ.")
    rep.line(f"    • BA87 معادلتها `IFERROR(#DIV/0!, SUBTOTAL(…))` — نفس النص المرصود في")
    rep.line(f"      الفوسفات وتضامن وسمنترا؛ غير ضار (المعامل الأول خطأ ثابت).")
    rep.line(f"    • BI88 (فحص المستحق الذي كتبه صاحب القالب) = "
             f"{S.cell(CHECKS_ROW, C_GROSS).value} — **الملف يشهد على نفسه بالخطأ**: "
             f"الفرق {g87 - parts:,.2f} دينار = قيمة BI40 اليدوية.")
    rep.line(f"    • BR91 (فحص عدد الصفوف) = {S.cell(91, 70).value} لأنه يقارن عدّادَي القنوات "
             f"بـCOUNT(A27:A86) وهو يعدّ ترقيم صفوف القالب (60) لا الموظفين (14).")
    rep.line(f"    • BO108 = SUBTOTAL(9, BO37:BO107) = "
             f"{num(S.cell(OLD_SUBTOTAL_ROW, C_NET).value):,.2f} — مدى مخلوط: يجمع صوافي")
    rep.line(f"      الصفوف {mixed_parts} — أي أربعة موظفين (37..40) **مرةً ثانية** فوق سطرَي")
    rep.line(f"      ملخص القنوات (89 نقدي + 90 بنك) اللذين يساويان الكشف كله. ورقم 87")
    rep.line(f"      (الإجمالي) يسقط من الجمع لأن SUBTOTAL يتجاهل SUBTOTAL المتداخلة.")
    rep.line(f"      فالناتج = كل الكشف + أربعة صفوف مكرَّرة = رقم بلا معنى.")
    dn = {n: d.value for n, d in wbf.defined_names.items()}
    if dn:
        rep.line(f"    • أسماء معرَّفة في المصنَّف: " +
                 "، ".join(f"{n} ⇒ {v}" for n, v in dn.items()) +
                 ("  — كلها مكسورة (بقية من نطاق محذوف)."
                  if all("#REF" in str(v) for v in dn.values()) else ""))
    rep.line(f"    • «الخصمات»: صف أسماء الأيام يحسب TEXT من الأرقام 1..31 لا من تواريخ،")
    rep.line(f"      فيعطي أياماً من مطلع 1900 (اليوم 1 = «الأحد»).")
    rep.line(f"    • Friday: معادلة النسبة موجودة في ثلاثة أعمدة من ستة (AP/AQ/AR) فقط،")
    rep.line(f"      ونوافذها أيام 6–11 و13–18 و20–25 — لا تطابق أسابيع أيار (2–7، 9–14،")
    rep.line(f"      16–21، 23–28)، و COUNT فيها يعدّ خلايا معادلات فيرجع 6 دائماً ⇒ 8 دائماً.")
    rep.line(f"      لذلك عُبِّئت الأعمدة الستة يدوياً في صفوف الموظفين.")
    rep.line("")
    rep.line("    الكتلة القديمة (91..108) — قائمة أسماء وصوافٍ من كشف سابق:")
    cur = {e["name"] for e in emps}
    for r, src, nm, oldnet, curnet in old:
        tag = "" if nm in cur else "  ← اسم ليس في كشف هذا الشهر"
        rep.line(f"        BP{r} = BO{src}({S.cell(src, C_NAME).value or '—'}) − "
                 f"F{r}({nm}) = {curnet - oldnet:+,.2f}{tag}")
    rep.line(f"      المقارنة **مزاحة**: الصف 91 يقابل الموظف 27 فقط بالمصادفة، ثم تتباعد")
    rep.line(f"      القائمتان (18 اسماً قديماً مقابل 14 حالياً) فتصبح كل الفروق بلا معنى.")
    rep.line("")

    # ================================================================ الخلاصة
    rep.line("=" * 78)
    if rep.failed:
        rep.line(f"الخلاصة: ✗ يوجد {len(rep.failed)} فرقاً من أصل {rep.checked} "
                 f"خلية مفحوصة — راجع القسم [1].")
    else:
        rep.line(f"الخلاصة: ✓ تطابق تام — أُعيد بناء الكشف كاملاً من المدخلات الخام وطابق "
                 f"الملف في كل الخلايا المفحوصة ({rep.checked} خلية) لكل الموظفين "
                 f"({len(emps)} صفاً) وصفوف الإجمالي والفحص وملخص القنوات والكتلة القديمة.")
        rep.line(f"          والفروق الموضوعية المسرودة في [9] و[10] ليست أخطاء حساب في")
        rep.line(f"          الملف بل **مدخلات ومعادلات محذوفة** — يكشفها الكشف نفسه.")
    rep.line("=" * 78)

    out = "\n".join(rep.lines)
    print(out)
    if os.path.basename(path) == XLSX_NAME:
        rpt = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           "Golden Salry_5_2026 — تقرير التحقق.txt")
        try:
            with open(rpt, "w", encoding="utf-8") as f:
                f.write(out + "\n")
            print(f"\n(حُفظ التقرير في: {rpt})")
        except OSError:
            pass
    else:
        print("\n(ملف غير أصلي — لم يُحفظ تقرير.)")
    sys.exit(1 if rep.failed else 0)


if __name__ == "__main__":
    main()
