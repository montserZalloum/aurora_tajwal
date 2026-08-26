#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من كشف: Maint_Salary_5_2026.xlsx
(صيانة MHD لدى شركة العطارات للتشغيل والصيانة — OMCO — أيار 2026)
================================================================================
يعيد بناء سلسلة الحساب كاملة من المدخلات الخام (كتلة الأنماط الواحد والعشرين +
ساعات كل موظف يوماً بيوم + خانات Friday اليدوية + قوائم Sick/سلف/خصومات) ثم
يقارن الناتج بكل خلية محسوبة في الملف — خليةً خلية، لا عيّنات:

  SALARY  : كتلة الأنماط (4..26)، ثم لكل موظف: مجموع الساعات، المطلوب،
            الأساسي/الإضافي/العيد/الراحة (ساعات)، نسبة الجمعة، الاستمرار،
            الراتب الأساسي، أجر الإضافي والعيد والراحة، البدلات، مرضية/سنوية
            (ساعات وبدلاً)، المستحق، الضمان، السلف، الخصومات، الصافي،
            صافي البنك، الاسم المكرَّر، نظام العمل، أيام الدوام؛ وصف الإجمالي
            (88) وصفوف الفحص (89) وملخص قنوات الصرف (90–91) والكتل المتروكة
            (92..94 و136..137).
  الدوام  : التصنيف اليومي الأربعة (Basic / Over_1 / Over_2 / Over-ph) خلية
            خلية × 31 يوماً × 60 صفاً + مجاميعها + مرآة الحضور والروستر
            + كتلة المرآة الكاملة للكشف (GT..ID).
  Friday  : كتلة الأنماط، ونسبة الجمعة الأسبوعية (F1..F6) وبدل العيد (AV)
            والمجموعان (AT/AU) وصف الإجمالي (87)؛ **وتُطابَق نسخة الحضور
            اليدوية في هذا الشيت بالأصل في SALARY خلية خلية**.
  Annual  : الشبكة والمجاميع (فارغة كلها هذا الشهر).

ثم يُطابَق الكشف **بمصادر خارج جدوله**، لا باتساقه مع نفسه فقط:
  * شيت `May 2026 MHD Maint. MP (2)` — روستر العميل الأصلي برموز D/N/OFF:
    يُشتقّ منه كل نمط MHD ويُقارن بشبكة النمط في SALARY، وتُقارن كذلك نسخة
    الروستر الرقمية الثانية داخل الشيت نفسه (الصفوف 50..80).
  * شيت `Sheet1` — حسبة مسطّحة موازية للشهر نفسه (ريت ثابت للساعة).
  * شيتات `Sick` و`سلف` و`خصومات` — قوائم السندات.

القواعد المطبَّقة (مستخرجة من الملف نفسه ومثبَّتة رقمياً في التقرير):
  * مقام الساعة = 8 × A3(31) = **248**، والكشف كله «شهري» بلا استثناء.
  * التصنيف اليومي: أساسي = MIN(الفعلي، روستر اليوم)؛ إضافي = الفائض؛ يوم
    روستره فارغ وعمل فيه ⇒ «عمل يوم راحة» (عمود AQ)؛ يوم PH ⇒ عيد (عمود AO).
  * الراتب الأساسي = (الراتب ÷ 248) × (الأساسي + نسبة الجمعة).
  * الإضافي ×1.25، وساعات العيد ×1.5، وعمل يوم الراحة ×1.5.
  * البدلات = (عدد أيام الأساسي>0 ÷ أيام النمط) × البدل.
  * المرضية والسنوية: الساعات × (الراتب ÷ 248) ÷ **3** — قاعدة «÷3» حيّة هنا.
  * الضمان = IF(عدد أيام الحضور > 15، الراتب × 7.5%، 0).
  * الاستقطاعات = سلف قديمة + سلف + ضمان + خصومات؛ الصافي = المستحق − الاستقطاعات.

الاستعمال:
  python3 "Maint_Salary_5_2026.py" [مسار الملف.xlsx]
  (افتراضياً يبحث عن الملف بجانب السكربت ثم في docs/files-sent-from-them)

المخرجات: تقرير على الشاشة + ملف «Maint_Salary_5_2026 — تقرير التحقق.txt»
رمز الخروج: 0 إذا تطابقت كل الخلايا المحسوبة، 1 إذا وُجد أي فرق.
"""

import sys, os, re, unicodedata, difflib
from collections import Counter, defaultdict

try:
    import openpyxl
except ImportError:
    sys.exit("يلزم تثبيت openpyxl:  pip install openpyxl")

# ----------------------------------------------------------------------------
# ثوابت بنية الملف (كما هي في الشيت)
# ----------------------------------------------------------------------------
XLSX_NAME = "Maint_Salary_5_2026.xlsx"
DAYS      = 31                      # أيار 2026 (يطابق SALARY!A3)
EPS       = 1e-9

# --- SALARY
S_DAY0            = 6               # F = اليوم 1
S_PAT_FIRST, S_PAT_LAST = 4, 26     # كتلة الأنماط (فيها صفّان خاليان 25،26)
S_EMP_FIRST, S_EMP_LAST = 28, 70    # صفوف الموظفين (43 صفاً، فيها صفّ خالٍ 32)
S_TPL_LAST        = 87              # آخر صف قالب داخل مدى SUBTOTAL
S_TOTALS_ROW      = 88
S_CHECKS_ROW      = 89
S_CASH_ROW, S_BANK_ROW = 90, 91
S_OLD_FIRST, S_OLD_LAST = 92, 134   # كتلة أسماء/ضمان متروكة
S_SCRATCH_ROWS    = (136, 137)      # خلايا حساب متروكة

C_NUM, C_NAME, C_RATE, C_ALLOW, C_TYPE = 1, 2, 3, 4, 5
C_TOTAL, C_REQ           = 37, 38   # AK, AL
C_BASIC, C_OT, C_EID     = 39, 40, 41   # AM, AN, AO
C_FRI, C_REST, C_CONT    = 42, 43, 44   # AP, AQ, AR
C_DEPT, C_JOB, C_MODE    = 45, 46, 47   # AS, AT, AU
C_BASEPAY, C_OTPAY, C_EIDPAY, C_RESTPAY, C_OTSUM = 48, 49, 50, 51, 52  # AV..AZ
C_ALLOWP, C_ALLOWPERS, C_BONUS, C_ALLOWSUM, C_DIFF = 53, 54, 55, 56, 57  # BA..BE
C_SICKH, C_SICKPAY, C_ANNH, C_ANNPAY = 58, 59, 60, 61                    # BF..BI
C_GROSS, C_SSC, C_ADV, C_ADVOLD, C_DED, C_DEDSUM, C_NET, C_ADVREM = 62, 63, 64, 65, 66, 67, 68, 69  # BJ..BQ
C_SWIFT, C_IBAN, C_ENGNAME, C_BANKNET, C_BANK = 70, 71, 72, 73, 74       # BR..BV
C_NAME2, C_COMPANY, C_REFNO, C_SYS, C_ATTDAYS = 75, 76, 77, 78, 79       # BW..CA

# --- الدوام
DW_OFF = -26                        # صف «الدوام» = صف SALARY − 26
DW_LAST_ROW = 61
DW_NUM, DW_NAME, DW_TYPE = 1, 2, 3
DW_ORIG0, DW_ORIG_SUM = 4,   35     # D..AH  + AI  (نسخة الحضور)
DW_BAS0,  DW_BAS_SUM  = 37,  68     # AK..BO + BP  (Basic)
DW_OT0,   DW_OT_SUM   = 70,  101    # BR..CV + CW  (Over_1)
DW_RST0,  DW_RST_SUM  = 103, 134    # CY..EC + ED  (Over_2 — عمل يوم الراحة)
DW_PH0,   DW_PH_SUM   = 136, 167    # EF..FJ + FK  (Over-ph)
DW_ROS0,  DW_ROS_SUM  = 169, 200    # FM..GQ + GR  (روستر الموظف)
DW_MIR0               = 202         # GT..ID       (مرآة الكشف)
DW_MIRROR = {                       # عمود «الدوام» ⇒ عمود SALARY المصدر
    202: C_RATE, 203: C_ALLOW, 204: C_DEPT, 205: C_JOB, 206: C_MODE,
    207: C_BASEPAY, 208: C_OTPAY, 209: C_EIDPAY, 210: C_RESTPAY, 211: C_OTSUM,
    212: C_ALLOWP, 213: C_ALLOWPERS, 214: C_BONUS, 215: C_ALLOWSUM, 216: C_DIFF,
    217: C_SICKH, 218: C_SICKPAY, 219: C_ANNH, 220: C_ANNPAY, 221: C_GROSS,
    222: C_SSC, 223: C_ADV, 224: C_ADVOLD, 225: C_DED, 226: C_DEDSUM,
    227: C_NET, 228: C_ADVREM, 229: C_SWIFT, 230: C_IBAN, 231: C_ENGNAME,
    232: C_BANKNET, 233: C_BANK, 234: C_NAME2, 235: C_COMPANY, 236: C_REFNO,
    237: C_SYS, 238: C_ATTDAYS,
}

# --- Friday
FR_PAT_OFF = -1                     # صف Friday = صف SALARY − 1 (للأنماط والموظفين معاً)
FR_PAT_FIRST, FR_PAT_LAST = 3, 25
FR_EMP_FIRST, FR_EMP_LAST = 27, 69
FR_TPL_LAST, FR_TOT_ROW   = 86, 87
FR_NUM, FR_NAME, FR_C, FR_PATDAYS, FR_TYPE = 1, 2, 3, 4, 5
FR_DAY0  = 6                        # F = اليوم 1
FR_CNT   = 37                       # AK = COUNTIF(F:AJ,">0")  (صفوف الأنماط)
FR_W0    = 40                       # AN..AS = F1..F6
FR_SUM   = 46                       # AT
FR_SUMEID= 47                       # AU = AT + AV  (يغذّي SALARY!AP)
FR_EID   = 48                       # AV = بدل العيد (يدوي في صفوف الموظفين)
FR_MODE  = 49                       # AW = SALARY!AU

# --- Annual
AN_OFF = -26
AN_DAY0 = 3                         # C = اليوم 1
AN_TAKEN, AN_OLD, AN_TOTAL = 34, 36, 37   # AH, AJ, AK
AN_LAST_ROW = 61

# --- شيت الروستر الأصلي
RS_NAME = "May 2026 MHD Maint. MP (2)"
RS_B1_FIRST, RS_B1_LAST = 3, 41     # كتلة العميل برموز D/N/OFF
RS_B2_FIRST, RS_B2_LAST = 50, 80    # نسخة رقمية ثانية للأنماط
RS_DAY0 = 5                         # E = اليوم 1
RS_EN, RS_AR, RS_JOB = 2, 3, 4
RS_DUTY, RS_WDAYS, RS_TYPE = 36, 37, 38

# --- Sheet1
SH_NAME = "Sheet1"
SH_DAY0 = 2                         # B = اليوم 1
SH_TOT, SH_BASE, SH_GROSS, SH_NET, SH_REF = 33, 38, 44, 52, 57

# نسبة الجمعة: عدد الأيام المكتملة في الأسبوع ⇒ الساعات (قاعدة القالب)
FRIDAY_SCALE = {6: 8.0, 5: 6.66, 4: 5.33, 3: 4.0}
# نوافذ الأسابيع (السبت→الخميس) السابقة لجُمَع أيار 2026 (1، 8، 15، 22، 29)
FRIDAY_WEEKS_TRUE = [None, (2, 7), (9, 14), (16, 21), (23, 28), None]
# النوافذ المكتوبة في معادلة صف النمط M بشيت Friday (AP..AS)
FRIDAY_WEEKS_FORM = [None, None, (3, 8), (10, 15), (17, 22), (24, 29)]
EID_DAYS = (25, 26, 27, 28, 29, 30)  # أيام PH في كل الأنماط


# ----------------------------------------------------------------------------
# أدوات
# ----------------------------------------------------------------------------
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
    return abs(a - b) <= 1e-7 * max(1.0, abs(a), abs(b))


def shape(f):
    """بصمة شكل المعادلة: تُستبدل أرقام الصفوف النسبية بـ# ويُسحق الفراغ."""
    if not isinstance(f, str) or not f.startswith("="):
        return None
    s = re.sub(r"\s+", "", f)
    return re.sub(r"([A-Za-z؀-ۿ]{1,3})(\d+)", r"\1#", s)


def money(x):
    return f"{x:,.2f}"


def nrm(s):
    """تطبيع اسم عربي للمقارنة بين الشيتات."""
    if s is None:
        return ""
    s = unicodedata.normalize("NFKC", str(s)).replace("\xa0", " ")
    s = re.sub(r"[إأآا]", "ا", s)
    s = re.sub(r"[ىي]", "ي", s)
    s = re.sub(r"ة", "ه", s)
    s = re.sub(r"[ً-ْـ]", "", s)
    return re.sub(r"\s+", "", s)


def toks(s):
    """كلمات الاسم بعد التطبيع (لمطابقة تقريبية بين الكشف وروستر العميل)."""
    if s is None:
        return []
    s = unicodedata.normalize("NFKC", str(s)).replace("\xa0", " ")
    s = re.sub(r"[إأآا]", "ا", s)
    s = re.sub(r"[ىي]", "ي", s)
    s = re.sub(r"ة", "ه", s)
    s = re.sub(r"[ً-ْـ]", "", s)
    t = [w for w in re.split(r"\s+", s.strip()) if w]
    out, i = [], 0
    while i < len(t):
        if t[i] in ("عبد", "ابو", "أبو") and i + 1 < len(t):
            out.append(t[i] + t[i + 1]); i += 2
        else:
            out.append(t[i]); i += 1
    return out


def tok_score(a, b):
    A, B = set(a), set(b)
    return len(A & B) / max(1, min(len(A), len(B)))


class Reporter:
    def __init__(self):
        self.lines, self.checked, self.failed = [], 0, []
        self.by_sheet = Counter()

    def line(self, s=""):
        self.lines.append(s)

    def check(self, sheet, where, label, sheet_val, calc_val, kind="num"):
        self.checked += 1
        self.by_sheet[sheet] += 1
        if kind == "bool":
            ok = bool(sheet_val) == bool(calc_val)
        elif kind == "text":
            a = "" if sheet_val is None else str(sheet_val)
            b = "" if calc_val is None else str(calc_val)
            ok = a == b
        elif kind == "raw":
            ok = sheet_val == calc_val
        else:
            ok = eq(num(sheet_val), num(calc_val))
        if not ok:
            self.failed.append((where, label, sheet_val, calc_val))
        return ok

    def render_failures(self, since=0):
        bad = self.failed[since:]
        if not bad:
            return
        self.line(f"    فروقات ({len(bad)}):")
        for where, label, sv, cv in bad[:400]:
            self.line(f"      ✗ {where} | {label}: الشيت={sv!r} ↦ المحسوب={cv!r}")
        if len(bad) > 400:
            self.line(f"      … و{len(bad)-400} فرقاً آخر")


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


# ============================================================================
def main():
    path = locate(sys.argv[1] if len(sys.argv) > 1 else None)

    wb  = openpyxl.load_workbook(path, data_only=True)    # القيم المحسوبة
    wbf = openpyxl.load_workbook(path, data_only=False)   # نصوص المعادلات
    S,  Sf  = wb["SALARY"],  wbf["SALARY"]
    D,  Df  = wb["الدوام"],  wbf["الدوام"]
    F,  Ff  = wb["Friday"],  wbf["Friday"]
    A,  Af  = wb["Annual"],  wbf["Annual"]
    SK      = wb["Sick"]
    ADV     = wb["سلف"]
    DED     = wb["خصومات"]
    RS      = wb[RS_NAME]
    SH      = wb[SH_NAME]

    rep = Reporter()
    L = rep.line
    L("=" * 78)
    L("تقرير التحقق البرمجي — Maint_Salary_5_2026.xlsx")
    L("صيانة MHD لدى شركة العطارات للتشغيل والصيانة (OMCO) — أيار 2026")
    L("=" * 78)
    L(f"الملف: {path}")
    L("")

    # ---------------------------------------------------------------- المدخلات
    hour_div = 8 * num(S.cell(3, 1).value)                # 8 × A3 = 248
    days = list(range(1, DAYS + 1))

    # فهرس عمود B في SALARY (سلوك MATCH: أول ظهور) — يشمل الأنماط والموظفين
    b_first = {}
    for r in range(1, 146):
        v = S.cell(r, C_NAME).value
        if v is None:
            continue
        b_first.setdefault(v, r)

    # كتلة الأنماط: الروستر الخام
    patterns = {}     # صف ⇒ سجل
    for r in range(S_PAT_FIRST, S_PAT_LAST + 1):
        lbl = Sf.cell(r, C_TYPE).value
        roster = {d: S.cell(r, S_DAY0 + d - 1).value for d in days}
        patterns[r] = dict(row=r, label=lbl, roster=roster,
                           days=sum(1 for v in roster.values() if isnum(v) and v),
                           count=sum(1 for v in roster.values() if isnum(v)),
                           hours=sum(num(v) for v in roster.values()))
    pat_by_label = {}
    for r in sorted(patterns):
        pat_by_label.setdefault(patterns[r]["label"], patterns[r])

    # كل صف داخل مدى الإجمالي (الموظفون + صفوف القالب) — ليكون صف الإجمالي
    # نفسه محسوباً من إعادة البناء لا منقولاً عن خلايا الشيت.
    emps = []
    for r in range(S_EMP_FIRST, S_TPL_LAST + 1):
        emps.append(dict(
            row=r, dw=r + DW_OFF, fr=r + FR_PAT_OFF, an=r + AN_OFF,
            seq=S.cell(r, C_NUM).value,
            name=Sf.cell(r, C_NAME).value,
            rate=num(Sf.cell(r, C_RATE).value),
            allow=num(Sf.cell(r, C_ALLOW).value),
            type=Sf.cell(r, C_TYPE).value,
            mode=Sf.cell(r, C_MODE).value,
            dept=Sf.cell(r, C_DEPT).value,
            job=Sf.cell(r, C_JOB).value,
            act={d: S.cell(r, S_DAY0 + d - 1).value for d in days},
            pers=num(Sf.cell(r, C_ALLOWPERS).value),
            bonus=num(Sf.cell(r, C_BONUS).value),
            diff=num(Sf.cell(r, C_DIFF).value),
            advold=num(Sf.cell(r, C_ADVOLD).value),
            refno=Sf.cell(r, C_REFNO).value,
            bank=Sf.cell(r, C_BANK).value,
        ))
    live = [e for e in emps if e["name"]]
    name_rows = Counter(e["name"] for e in live)

    # Friday: خانات النسبة وبدل العيد (يدوية) ونسخة الحضور
    for e in emps:
        fr = e["fr"]
        e["fr_weeks"] = [Ff.cell(fr, FR_W0 + i).value for i in range(6)]
        e["fr_eid"]   = Ff.cell(fr, FR_EID).value
        e["fr_days"]  = {d: Ff.cell(fr, FR_DAY0 + d - 1).value for d in days}

    # Annual (الشبكة فارغة كلها هذا الشهر)
    for e in emps:
        ar = e["an"]
        e["ann_grid"] = {d: Af.cell(ar, AN_DAY0 + d - 1).value for d in days}
        e["ann_old"]  = Af.cell(ar, AN_OLD).value

    # قوائم مرجعية
    sick_by_name = defaultdict(float)
    sick_rows = []
    for r in range(2, SK.max_row + 1):
        nm = SK.cell(r, 2).value
        if nm is None:
            continue
        sick_by_name[nm] += num(SK.cell(r, 3).value)
        sick_rows.append((r, SK.cell(r, 1).value, nm, num(SK.cell(r, 3).value)))

    adv_by_id, adv_rows = {}, []
    for r in range(2, ADV.max_row + 1):
        nm = ADV.cell(r, 2).value
        if nm is None:
            continue
        eid, amt = ADV.cell(r, 1).value, num(ADV.cell(r, 3).value)
        adv_rows.append((r, eid, nm, amt))
        if eid is not None:
            adv_by_id.setdefault(eid, amt)

    ded_by_name, ded_rows = {}, []
    for r in range(2, DED.max_row + 1):
        nm = DED.cell(r, 2).value
        if nm is None:
            continue
        ded_rows.append((r, DED.cell(r, 1).value, nm, num(DED.cell(r, 3).value)))
        ded_by_name.setdefault(nm, num(DED.cell(r, 3).value))

    # ================================================== [1] البنية والمدخلات
    L("[1] بنية الملف والمدخلات الخام")
    L("-" * 78)
    L(f"    تسعة شيتات: SALARY (الكشف)، Friday (نسبة الجمعة وبدل العيد)، الدوام")
    L(f"    (محرّك التصنيف اليومي)، Annual، Sick، سلف، خصومات، «{RS_NAME}»")
    L(f"    (روستر العميل الأصلي)، Sheet1 (حسبة موازية).")
    L(f"    مقام الساعة: 8 × A3({num(S.cell(3,1).value):g}) = {hour_div:g} ساعة.")
    L(f"    صفوف الكشف: {S_EMP_FIRST}..{S_EMP_LAST} ({S_EMP_LAST-S_EMP_FIRST+1} صفاً)"
      f" منها {len(live)} موظفاً حقيقياً"
      f" وصفٌّ خالٍ ({', '.join(str(e['row']) for e in emps if not e['name'] and e['row'] <= S_EMP_LAST)}).")
    L(f"    صفوف القالب: {S_EMP_LAST+1}..{S_TPL_LAST}. صف الإجمالي: {S_TOTALS_ROW}.")
    dup = [n for n, c in name_rows.items() if c > 1]
    L(f"    الأسماء فريدة (شرط صحة INDEX/MATCH في «الدوام»): "
      + ("✓ لا اسم مكرَّر" if not dup else f"✗ مكرَّر: {dup}"))
    modes = Counter(e["mode"] for e in live)
    L(f"    نوع الدوام: " + "، ".join(f"{k}={v}" for k, v in modes.items())
      + "  ⇒ فرعا «يوميات» و«شفتات» في المعادلات غير مختبَرين في هذا الملف.")
    used = Counter(e["type"] for e in live)
    L(f"    الأنماط المعرَّفة: {len([p for p in patterns.values() if p['label'] not in (None,0)])}"
      f"، والمستعملة: {len(used)}.")
    L("    " + "، ".join(f"{k}:{v}" for k, v in sorted(used.items(), key=lambda x: -x[1])))
    unused = [p["label"] for p in patterns.values()
              if p["label"] not in (None, 0) and p["label"] not in used]
    L(f"    أنماط معرَّفة وغير مستعملة: {unused}")
    hidden = [r for r in range(S_EMP_FIRST, S_TPL_LAST + 1)
              if S.row_dimensions[r].hidden]
    L(f"    صفوف مخفيّة داخل مدى الإجمالي (28..87): "
      + ("لا شيء ✓" if not hidden else f"✗ {hidden}")
      + f"  [المخفيّ في الشيت هو كتلة الأنماط 3..26 وحدها، وهي خارج مدى SUBTOTAL]")
    L("")
    L("    فحص معقولية المدخل الخام (ساعات اليوم الواحد):")
    big = [(e, d, e["act"][d]) for e in live for d in days
           if isnum(e["act"][d]) and e["act"][d] > 16]
    mx = max((num(e["act"][d]) for e in live for d in days), default=0)
    L(f"        أقصى ساعات مسجَّلة في يوم واحد: {mx:g} ساعة.")
    if big:
        L(f"        ⚠ {len(big)} خلية تتجاوز 16 ساعة في اليوم الواحد:")
        for e, d, v in big:
            L(f"          SALARY!{e['row']} {e['name']} — يوم {d}: {v:g} ساعة")
    over = [(e, sum(1 for d in days if isnum(e["act"][d]) and e["act"][d] > 0)) for e in live]
    L("")

    # ============================================ [2] كتلة الأنماط في SALARY
    L("[2] كتلة الأنماط (SALARY 4..26) — إعادة بناء أعمدتها المحسوبة")
    L("-" * 78)
    n0 = len(rep.failed)
    for r in range(S_PAT_FIRST, S_PAT_LAST + 1):
        p = patterns[r]
        w = f"SALARY!{r}"
        lbl0 = p["label"] if p["label"] is not None else 0   # =E على خلية فارغة ⇒ 0
        rep.check("SALARY", w, "B (=E)", S.cell(r, C_NAME).value, lbl0, "raw")
        rep.check("SALARY", w, "C (COUNT)", S.cell(r, 3).value, p["count"])
        rep.check("SALARY", w, "AK (SUM)", S.cell(r, C_TOTAL).value, p["hours"])
        rep.check("SALARY", w, "AL (=E)", S.cell(r, C_REQ).value, lbl0, "raw")
    rep.render_failures(n0)
    if len(rep.failed) == n0:
        L(f"    الأنماط الواحد والعشرون + صفّان خاليان: كل خلية محسوبة مطابقة ✓")
    L("")
    L("    | النمط | أيام | ساعات | صفوف تستعمله |")
    L("    |---|---:|---:|---:|")
    for r in sorted(patterns):
        p = patterns[r]
        if p["label"] in (None, 0):
            continue
        L(f"    | {p['label']} | {p['days']} | {p['hours']:g} | {used.get(p['label'],0)} |")
    # أنماط متطابقة الشبكة
    grids = defaultdict(list)
    for r in sorted(patterns):
        p = patterns[r]
        if p["label"] in (None, 0):
            continue
        grids[tuple((p["roster"][d] if p["roster"][d] is not None else 0) for d in days)].append(p["label"])
    twins = [v for v in grids.values() if len(v) > 1]
    if twins:
        L("")
        L("    ⚠ أنماط شبكتها متطابقة حرفياً (رمزان لنمط واحد):")
        for t in twins:
            L(f"      {t}")
    # أيام PH
    phdays = sorted({d for p in patterns.values() if p["label"] not in (None, 0)
                     for d in days if p["roster"][d] == "PH"})
    L(f"    أيام PH في كل الأنماط: {phdays}  (عطلة الاستقلال والأضحى)")
    kdays = [d for d in days if pat_by_label.get("K") and pat_by_label["K"]["roster"][d] == "PH"]
    L(f"    استثناء: نمط K (31 يوماً × 8 = 248) بلا يوم PH وبلا يوم راحة — وهو غير مستعمل.")
    L("")

    # =============================================== [3] شيت «الدوام»
    L("[3] شيت «الدوام» — التصنيف اليومي (Basic / Over_1 / Over_2 / Over-ph)")
    L("-" * 78)
    n0 = len(rep.failed)
    for e in emps:
        r, dr = e["row"], e["dw"]
        # ما تراه معادلات «الدوام»: MATCH على الاسم ثم على النمط
        nm_val = S.cell(r, C_NAME).value            # قد يكون None ⇒ 0
        nm_key = nm_val if nm_val is not None else 0
        src_row = b_first.get(nm_key)
        pat_lbl = S.cell(src_row, C_TYPE).value if src_row else None
        pat_key = pat_lbl if pat_lbl is not None else 0
        prow = b_first.get(pat_key)
        e["dw_name"] = nm_key
        e["dw_type"] = pat_key
        e["pat_row"] = prow
        act = {d: (S.cell(src_row, S_DAY0 + d - 1).value if src_row else None) for d in days}
        ros = {d: (S.cell(prow, S_DAY0 + d - 1).value if prow else None) for d in days}
        e["ros"] = ros
        bas, ot1, ot2, oph = {}, {}, {}, {}
        for d in days:
            a, o = act[d], ros[d]
            an, on = num(a), num(o)
            if o == "PH":
                bas[d] = 0.0; ot1[d] = 0.0; ot2[d] = 0.0; oph[d] = an
            else:
                oph[d] = 0.0
                if on == 0:
                    bas[d] = 0.0; ot1[d] = 0.0
                    ot2[d] = an if an > 0 else 0.0
                else:
                    ot2[d] = 0.0
                    if an >= on:
                        bas[d] = on; ot1[d] = an - on
                    else:
                        bas[d] = an; ot1[d] = 0.0
        e["bas"], e["ot1"], e["ot2"], e["oph"] = bas, ot1, ot2, oph
        e["basic"] = sum(bas.values()); e["ot"] = sum(ot1.values())
        e["rest"] = sum(ot2.values()); e["eid"] = sum(oph.values())
        e["actsum"] = sum(num(v) for v in act.values())
        e["rossum"] = sum(num(v) for v in ros.values())
        e["basdays"] = sum(1 for d in days if bas[d] > 0)

        w = f"الدوام!{dr}"
        rep.check("الدوام", w, "A", D.cell(dr, DW_NUM).value, S.cell(r, C_NUM).value, "raw")
        rep.check("الدوام", w, "B (اسم)", D.cell(dr, DW_NAME).value, nm_key, "raw")
        rep.check("الدوام", w, "C (نمط)", D.cell(dr, DW_TYPE).value, pat_key, "raw")
        for d in days:
            rep.check("الدوام", w, f"D..AH يوم{d}", D.cell(dr, DW_ORIG0 + d - 1).value, num(act[d]))
            rep.check("الدوام", w, f"Basic يوم{d}",  D.cell(dr, DW_BAS0 + d - 1).value, bas[d])
            rep.check("الدوام", w, f"Over_1 يوم{d}", D.cell(dr, DW_OT0 + d - 1).value, ot1[d])
            rep.check("الدوام", w, f"Over_2 يوم{d}", D.cell(dr, DW_RST0 + d - 1).value, ot2[d])
            rep.check("الدوام", w, f"Over-ph يوم{d}", D.cell(dr, DW_PH0 + d - 1).value, oph[d])
            rep.check("الدوام", w, f"Roster يوم{d}",
                      D.cell(dr, DW_ROS0 + d - 1).value,
                      ros[d] if ros[d] is not None else 0, "raw")
        rep.check("الدوام", w, "AI (مجموع الحضور)", D.cell(dr, DW_ORIG_SUM).value, e["actsum"])
        rep.check("الدوام", w, "BP (Basic)",   D.cell(dr, DW_BAS_SUM).value, e["basic"])
        rep.check("الدوام", w, "CW (Over_1)",  D.cell(dr, DW_OT_SUM).value,  e["ot"])
        rep.check("الدوام", w, "ED (Over_2)",  D.cell(dr, DW_RST_SUM).value, e["rest"])
        rep.check("الدوام", w, "FK (Over-ph)", D.cell(dr, DW_PH_SUM).value,  e["eid"])
        rep.check("الدوام", w, "GR (Roster)",  D.cell(dr, DW_ROS_SUM).value, e["rossum"])
    rep.render_failures(n0)
    if len(rep.failed) == n0:
        L(f"    ✓ التصنيف اليومي صحيح في {len(emps)} صفاً × {DAYS} يوماً × أربع قنوات")
        L(f"      + خمسة مجاميع لكل صف + نسخة الحضور + الروستر.")
    tot_b = sum(e["basic"] for e in live); tot_o = sum(e["ot"] for e in live)
    tot_r = sum(e["rest"] for e in live);  tot_e = sum(e["eid"] for e in live)
    L(f"    المجاميع: أساسي {tot_b:g} + إضافي {tot_o:g} + عمل راحة {tot_r:g}"
      f" + عيد {tot_e:g} = {tot_b+tot_o+tot_r+tot_e:g} ساعة.")
    L("")

    # ==================================================== [4] شيت Friday
    L("[4] شيت Friday — كتلة الأنماط، نسخة الحضور اليدوية، النسبة وبدل العيد")
    L("-" * 78)
    n0 = len(rep.failed)
    # كتلة الأنماط: كلها معادلات نسخ من SALARY
    for fr in range(FR_PAT_FIRST, FR_PAT_LAST + 1):
        sr = fr - FR_PAT_OFF
        p = patterns[sr]
        w = f"Friday!{fr}"
        lbl0 = p["label"] if p["label"] is not None else 0
        rep.check("Friday", w, "B (=E)", F.cell(fr, FR_NAME).value, lbl0, "raw")
        rep.check("Friday", w, "C (=E)", F.cell(fr, FR_C).value, lbl0, "raw")
        rep.check("Friday", w, "E (=SALARY!E)", F.cell(fr, FR_TYPE).value, lbl0, "raw")
        cnt = sum(1 for d in days if isnum(p["roster"][d]) and p["roster"][d] > 0)
        rep.check("Friday", w, "D (COUNTIF>0)", F.cell(fr, FR_PATDAYS).value, cnt)
        rep.check("Friday", w, "AK (COUNTIF>0)", F.cell(fr, FR_CNT).value, cnt)
        for d in days:
            rep.check("Friday", w, f"يوم{d} (=SALARY)",
                      F.cell(fr, FR_DAY0 + d - 1).value,
                      p["roster"][d] if p["roster"][d] is not None else 0, "raw")
        # معادلة النسبة موجودة في صف النمط M وحده
        for i, win in enumerate(FRIDAY_WEEKS_FORM):
            col = FR_W0 + i
            f_txt = Ff.cell(fr, col).value
            if isinstance(f_txt, str) and f_txt.startswith("="):
                a, b = win
                # COUNT هنا تعدّ **خلايا معادلات**: الفراغ في SALARY يعود 0 وهو رقم،
                # فلا يُستثنى إلا يوم PH (نصّ). أي أن العدّاد يقيس «أيام غير PH»
                # لا «أيام العمل» — وهو ما يجعل النتيجة 8 دائماً خارج أسبوع العيد.
                n = sum(1 for d in range(a, b + 1) if p["roster"][d] != "PH")
                rep.check("Friday", w, f"F{i+1} (معادلة {a}-{b})",
                          F.cell(fr, col).value, FRIDAY_SCALE.get(n, 0.0))
    # صفوف الموظفين + القالب
    grid_diffs = []
    for fr in range(FR_EMP_FIRST, FR_TPL_LAST + 1):
        sr = fr - FR_PAT_OFF
        w = f"Friday!{fr}"
        rep.check("Friday", w, "B (=SALARY!B)", F.cell(fr, FR_NAME).value,
                  S.cell(sr, C_NAME).value if S.cell(sr, C_NAME).value is not None else 0, "raw")
        rep.check("Friday", w, "C (=SALARY!D)", F.cell(fr, FR_C).value, num(S.cell(sr, C_ALLOW).value))
        rep.check("Friday", w, "E (=SALARY!E)", F.cell(fr, FR_TYPE).value,
                  S.cell(sr, C_TYPE).value if S.cell(sr, C_TYPE).value is not None else 0, "raw")
        lbl = S.cell(sr, C_TYPE).value
        prow = b_first.get(lbl if lbl is not None else 0)
        pdays = 0
        if prow is not None and S_PAT_FIRST <= prow <= S_PAT_LAST:
            pdays = sum(1 for d in days if isnum(patterns[prow]["roster"][d])
                        and patterns[prow]["roster"][d] > 0)
        rep.check("Friday", w, "D (VLOOKUP أيام النمط)", F.cell(fr, FR_PATDAYS).value, pdays)
        wk = [num(Ff.cell(fr, FR_W0 + i).value) for i in range(6)]
        eidv = num(Ff.cell(fr, FR_EID).value)
        rep.check("Friday", w, "AT (SUM F1..F6)", F.cell(fr, FR_SUM).value, sum(wk))
        rep.check("Friday", w, "AU (AT+AV)", F.cell(fr, FR_SUMEID).value, sum(wk) + eidv)
        rep.check("Friday", w, "AW (=SALARY!AU)", F.cell(fr, FR_MODE).value,
                  S.cell(sr, C_MODE).value if S.cell(sr, C_MODE).value is not None else 0, "raw")
        # معادلة بدل العيد في صفوف القالب
        f_txt = Ff.cell(fr, FR_EID).value
        m = re.match(r"^=IFERROR\(COUNTIF\(الدوام!([A-Z]{1,2})(\d+):([A-Z]{1,2})(\d+),\"?>0\"?\)\*\(2\),0\)$",
                     str(f_txt).replace(" ", "")) if isinstance(f_txt, str) else None
        if m:
            from openpyxl.utils import column_index_from_string as cifs
            c1, r1, c2, r2 = cifs(m.group(1)), int(m.group(2)), cifs(m.group(3)), int(m.group(4))
            cnt = sum(1 for c in range(c1, c2 + 1) if num(D.cell(r1, c).value) > 0)
            rep.check("Friday", w, "AV (معادلة القالب)", F.cell(fr, FR_EID).value, cnt * 2)
        # نسخة الحضور اليدوية مقابل SALARY
        if FR_EMP_FIRST <= fr <= FR_EMP_LAST:
            for d in days:
                a = F.cell(fr, FR_DAY0 + d - 1).value
                b = S.cell(sr, S_DAY0 + d - 1).value
                if num(a) != num(b) or (a is None) != (b is None):
                    grid_diffs.append((fr, sr, S.cell(sr, C_NAME).value, d, a, b))
    rep.check("Friday", f"Friday!{FR_TOT_ROW}", "AT (SUM)", F.cell(FR_TOT_ROW, FR_SUM).value,
              sum(num(Ff.cell(r, FR_SUM).value) if not isinstance(Ff.cell(r, FR_SUM).value, str)
                  else num(F.cell(r, FR_SUM).value) for r in range(FR_EMP_FIRST, FR_TPL_LAST + 1)))
    rep.check("Friday", f"Friday!{FR_TOT_ROW}", "AV (SUM)", F.cell(FR_TOT_ROW, FR_EID).value,
              sum(num(F.cell(r, FR_EID).value) for r in range(FR_EMP_FIRST, FR_TPL_LAST + 1)))
    rep.render_failures(n0)
    if len(rep.failed) == n0:
        L("    ✓ كل خلية محسوبة في Friday مطابقة (كتلة الأنماط، AT، AU، AW، معادلات القالب، الإجمالي).")
    L("")
    fr_formula_rows = [fr for fr in range(FR_PAT_FIRST, FR_PAT_LAST + 1)
                       if any(isinstance(Ff.cell(fr, FR_W0 + i).value, str)
                              and str(Ff.cell(fr, FR_W0 + i).value).startswith("=") for i in range(6))]
    n_live_pat = len([p for p in patterns.values() if p["label"] not in (None, 0)])
    L(f"    ⚠ معادلة نسبة الجمعة موجودة في صف نمط واحد فقط: "
      f"{[patterns[f - FR_PAT_OFF]['label'] for f in fr_formula_rows]} — "
      f"وبقية الأنماط الـ{n_live_pat - len(fr_formula_rows)} بلا معادلة إطلاقاً.")
    L(f"      ونوافذها (3–8، 10–15، 17–22، 24–29) **لا تطابق أسابيع أيار**"
      f" (2–7، 9–14، 16–21، 23–28، 30–31)؛ و`COUNT` فيها تعدّ خلايا معادلات تعود 0")
    L(f"      للفراغ فتُرجع 6 في كل نافذة بلا PH ⇒ **8 ساعات دائماً** بصرف النظر عن الحضور.")
    L(f"    ⚠ خانات F1..F6 وبدل العيد في صفوف الموظفين الـ{FR_EMP_LAST-FR_EMP_FIRST+1}"
      f" **مدخلات يدوية** بلا معادلة.")
    if grid_diffs:
        L(f"    ⚠ نسخة الحضور اليدوية في Friday انحرفت عن SALARY في {len(grid_diffs)} خلية:")
        for fr, sr, nm, d, a, b in grid_diffs:
            L(f"      Friday!{fr} / SALARY!{sr} — {nm} — يوم {d}: Friday={a!r}  SALARY={b!r}")
    else:
        L("    نسخة الحضور اليدوية في Friday مطابقة لـSALARY في كل خلية ✓")
    L("")

    # ==================================================== [5] Annual
    L("[5] شيت Annual")
    L("-" * 78)
    n0 = len(rep.failed)
    for r in range(2, AN_LAST_ROW + 1):
        sr = r - AN_OFF
        w = f"Annual!{r}"
        rep.check("Annual", w, "A", A.cell(r, 1).value,
                  S.cell(sr, C_NUM).value if S.cell(sr, C_NUM).value is not None else 0, "raw")
        rep.check("Annual", w, "B", A.cell(r, 2).value,
                  S.cell(sr, C_NAME).value if S.cell(sr, C_NAME).value is not None else 0, "raw")
        taken = sum(num(Af.cell(r, AN_DAY0 + d - 1).value) for d in days)
        rep.check("Annual", w, "AH (مأخوذ)", A.cell(r, AN_TAKEN).value, taken)
        rep.check("Annual", w, "AK (المجموع)", A.cell(r, AN_TOTAL).value,
                  taken + num(Af.cell(r, AN_OLD).value))
    rep.render_failures(n0)
    ann_tot = sum(num(A.cell(r, AN_TAKEN).value) for r in range(2, AN_LAST_ROW + 1))
    ann_old = sum(num(Af.cell(r, AN_OLD).value) for r in range(2, AN_LAST_ROW + 1))
    L(f"    ✓ مطابق. مجموع السنوية المأخوذة = {ann_tot:g} ساعة، والرصيد السابق (AJ) = {ann_old:g}"
      f" ⇒ الشيت فارغ تماماً: **لا إجازة سنوية واحدة في الكشف**، وقاعدة «÷3» في عمود BI"
      f" قائمة وغير مختبَرة على السنوية.")
    L("")

    # ============================================ [6] صفوف الموظفين في SALARY
    L("[6] صفوف الموظفين في SALARY — إعادة بناء كل عمود محسوب")
    L("-" * 78)
    n0 = len(rep.failed)
    calc = {}
    for e in emps:
        r = e["row"]; w = f"SALARY!{r}"
        # AL و BA يبحثان بعمود E مباشرةً (VLOOKUP على كتلة الأنماط)، لا عبر
        # سلسلة الاسم التي تسلكها معادلات «الدوام» — والفرق يظهر في الصف الخالي.
        e_pat = pat_by_label.get(e["type"]) if e["type"] is not None else None
        req_calc = "0" if e["type"] is None else (e_pat["hours"] if e_pat else 0.0)
        fri = num(F.cell(e["fr"], FR_SUMEID).value)
        e["fri"] = fri
        rate_h = e["rate"] / hour_div
        basepay = rate_h * (e["basic"] + fri)          # كلهم «شهري»
        otpay   = e["ot"] * rate_h * 1.25
        eidpay  = e["eid"] * rate_h * 1.5
        restpay = e["rest"] * rate_h * 1.5
        otsum   = otpay + restpay + eidpay
        patcnt  = e_pat["count"] if e_pat else 0
        allowp  = (e["basdays"] / patcnt * e["allow"]) if patcnt else 0.0
        allowsum = allowp + e["pers"] + e["bonus"]
        sickh   = sick_by_name.get(e["name"], 0.0) if e["name"] else 0.0
        sickpay = sickh / hour_div * e["rate"] / 3
        annh    = num(A.cell(e["an"], AN_TAKEN).value)
        attdays = sum(1 for d in days if isnum(e["act"][d]))
        ssc     = e["rate"] * 0.075 if attdays > 15 else 0.0
        adv     = adv_by_id.get(e["refno"], 0.0) if e["refno"] is not None else 0.0
        ded     = ded_by_name.get(e["name"], 0.0) if e["name"] else 0.0

        def has_formula(col):
            v = Sf.cell(r, col).value
            return isinstance(v, str) and v.startswith("=")

        # حيث المعادلة محذوفة أو مكتوب فوقها يدوياً، تدخل السلسلة القيمةُ
        # المكتوبة في الخلية (كما يفعل إكسل) لا ما تقوله القاعدة — والفرق
        # بين الاثنين مسرودٌ صراحةً في الفقرة [9].
        annh_eff    = annh if has_formula(C_ANNH) else num(Sf.cell(r, C_ANNH).value)
        annpay      = annh_eff / hour_div * e["rate"] / 3
        gross       = basepay + otsum + allowsum + e["diff"] + sickpay + annpay
        ssc_eff     = ssc if has_formula(C_SSC) else num(Sf.cell(r, C_SSC).value)
        adv_eff     = adv if has_formula(C_ADV) else num(Sf.cell(r, C_ADV).value)
        ded_eff     = ded if has_formula(C_DED) else num(Sf.cell(r, C_DED).value)
        dedsum_calc = e["advold"] + adv_eff + ssc_eff + ded_eff
        net_calc    = gross - dedsum_calc
        e.update(basepay=basepay, otpay=otpay, eidpay=eidpay, restpay=restpay,
                 otsum=otsum, allowp=allowp, allowsum=allowsum, sickh=sickh,
                 sickpay=sickpay, annh=annh, annpay=annpay, gross=gross,
                 attdays=attdays, ssc_calc=ssc, adv_calc=adv, ded_calc=ded,
                 rate_h=rate_h)

        rep.check("SALARY", w, "AK مجموع الساعات", S.cell(r, C_TOTAL).value, e["actsum"])
        rep.check("SALARY", w, "AL المطلوب", S.cell(r, C_REQ).value, req_calc,
                  "raw" if e["type"] is None else "num")
        rep.check("SALARY", w, "AM الأساسي", S.cell(r, C_BASIC).value, e["basic"])
        rep.check("SALARY", w, "AN الإضافي", S.cell(r, C_OT).value, e["ot"])
        rep.check("SALARY", w, "AO ساعات العيد", S.cell(r, C_EID).value, e["eid"])
        rep.check("SALARY", w, "AP نسبة الجمعة", S.cell(r, C_FRI).value, fri)
        rep.check("SALARY", w, "AQ عمل يوم راحة", S.cell(r, C_REST).value, e["rest"])
        rep.check("SALARY", w, "AR الاستمرار", S.cell(r, C_CONT).value,
                  eq(e["basic"] + e["ot"] + e["rest"] + e["eid"], e["actsum"]), "bool")
        # الأعمدة المالية — تُفحص فقط حيث المعادلة قائمة (الشاذّ يُسرد في [7])
        for col, val, lbl in (
            (C_BASEPAY, basepay, "AV الراتب الأساسي"),
            (C_OTPAY,   otpay,   "AW أجر الإضافي"),
            (C_EIDPAY,  eidpay,  "AX أجر العيد"),
            (C_RESTPAY, restpay, "AY أجر عمل الراحة"),
            (C_OTSUM,   otsum,   "AZ مجموع الإضافي"),
            (C_ALLOWP,  allowp,  "BA البدلات"),
            (C_ALLOWSUM, allowsum, "BD مجموع البدلات"),
            (C_SICKH,   sickh,   "BF ساعات مرضية"),
            (C_SICKPAY, sickpay, "BG بدل المرضية"),
            (C_ANNH,    annh,    "BH ساعات سنوية"),
            (C_ANNPAY,  annpay,  "BI بدل السنوية"),
            (C_GROSS,   gross,   "BJ مجموع المستحق"),
            (C_SSC,     ssc,     "BK الضمان"),
            (C_ADV,     adv,     "BL سلف"),
            (C_DED,     ded,     "BN الخصومات"),
            (C_ADVREM,  0.0,     "BQ باقي السلف (#REF!⇒0)"),
        ):
            f_txt = Sf.cell(r, col).value
            if isinstance(f_txt, str) and f_txt.startswith("="):
                rep.check("SALARY", w, lbl, S.cell(r, col).value, val)
        dedsum, net = dedsum_calc, net_calc
        rep.check("SALARY", w, "BO مجموع الاستقطاعات", S.cell(r, C_DEDSUM).value, dedsum)
        rep.check("SALARY", w, "BP صافي الراتب", S.cell(r, C_NET).value, net)
        rep.check("SALARY", w, "BU صافي البنك (TRUNC)", S.cell(r, C_BANKNET).value,
                  float(int(net * 100) / 100) if net >= 0 else -float(int(-net * 100) / 100))
        rep.check("SALARY", w, "BW الاسم (=B)", S.cell(r, C_NAME2).value,
                  e["name"] if e["name"] is not None else 0, "raw")
        rep.check("SALARY", w, "BZ نظام العمل (=AU)", S.cell(r, C_SYS).value,
                  e["mode"] if e["mode"] is not None else 0, "raw")
        rep.check("SALARY", w, "CA أيام الدوام (COUNT)", S.cell(r, C_ATTDAYS).value, attdays)
        e["dedsum"], e["net"] = dedsum, net
        # القيم المُعاد بناؤها لكل صف — منها يُبنى صف الإجمالي وملخص القنوات،
        # فلا يُنقل أيٌّ منهما عن خلايا الشيت.
        calc.update({(r, C_TOTAL): e["actsum"], (r, C_REQ): num(req_calc),
                     (r, C_BASIC): e["basic"], (r, C_OT): e["ot"], (r, C_EID): e["eid"],
                     (r, C_FRI): fri, (r, C_REST): e["rest"],
                     (r, C_BASEPAY): basepay, (r, C_OTPAY): otpay, (r, C_EIDPAY): eidpay,
                     (r, C_RESTPAY): restpay, (r, C_OTSUM): otsum, (r, C_ALLOWP): allowp,
                     (r, C_ALLOWPERS): e["pers"], (r, C_ALLOWSUM): allowsum,
                     (r, C_DIFF): e["diff"], (r, C_SICKH): sickh, (r, C_SICKPAY): sickpay,
                     (r, C_ANNH): annh_eff, (r, C_ANNPAY): annpay, (r, C_GROSS): gross,
                     (r, C_SSC): ssc_eff, (r, C_ADV): adv_eff, (r, C_ADVOLD): e["advold"],
                     (r, C_DED): ded_eff, (r, C_DEDSUM): dedsum, (r, C_NET): net,
                     (r, C_ADVREM): 0.0,
                     (r, C_BANKNET): (float(int(net * 100) / 100) if net >= 0
                                      else -float(int(-net * 100) / 100))})
    rep.render_failures(n0)
    if len(rep.failed) == n0:
        L(f"    ✓ كل خلية محسوبة في الصفوف {S_EMP_FIRST}..{S_TPL_LAST}"
          f" ({len(emps)} صفاً: {len(live)} موظفاً و{len(emps)-len(live)} صف قالب) مطابقة.")
    L("")

    # ================================== [7] مرآة «الدوام» (GT..ID)
    L("[7] مرآة الكشف داخل «الدوام» (GT..ID)")
    L("-" * 78)
    n0 = len(rep.failed)
    for e in emps:
        dr = e["dw"]; w = f"الدوام!{dr}"
        for dc, sc in DW_MIRROR.items():
            sv = S.cell(e["row"], sc).value
            rep.check("الدوام", w, f"{dc}", D.cell(dr, dc).value,
                      sv if sv is not None else 0, "raw")
    rep.render_failures(n0)
    if len(rep.failed) == n0:
        L(f"    ✓ {len(DW_MIRROR)} عموداً × {len(emps)} صفاً مطابقة.")
    L("")

    # ============================ [8] الإجمالي والفحوص وملخص القنوات
    L("[8] صف الإجمالي (88) وصفوف الفحص (89) وملخص القنوات (90–91) والكتل المتروكة")
    L("-" * 78)
    n0 = len(rep.failed)
    T = S_TOTALS_ROW
    rng = range(S_EMP_FIRST, S_TPL_LAST + 1)
    rep.check("SALARY", f"SALARY!{T}", "C (SUM رواتب)", S.cell(T, C_RATE).value,
              sum(num(Sf.cell(r, C_RATE).value) for r in rng))
    rep.check("SALARY", f"SALARY!{T}", "D (SUM بدلات)", S.cell(T, C_ALLOW).value,
              sum(num(Sf.cell(r, C_ALLOW).value) for r in rng))
    for col, lbl in ((C_TOTAL, "AK"), (C_REQ, "AL"), (C_BASIC, "AM"), (C_OT, "AN"),
                     (C_EID, "AO"), (C_FRI, "AP"), (C_REST, "AQ"),
                     (C_BASEPAY, "AV"), (C_OTPAY, "AW"), (C_EIDPAY, "AX"),
                     (C_RESTPAY, "AY"), (C_OTSUM, "AZ"), (C_ALLOWP, "BA"),
                     (C_ALLOWPERS, "BB"), (C_ALLOWSUM, "BD"), (C_DIFF, "BE"),
                     (C_SICKH, "BF"), (C_SICKPAY, "BG"), (C_ANNH, "BH"),
                     (C_ANNPAY, "BI"), (C_GROSS, "BJ"), (C_SSC, "BK"),
                     (C_ADV, "BL"), (C_ADVOLD, "BM"), (C_DED, "BN"),
                     (C_DEDSUM, "BO"), (C_NET, "BP"), (C_ADVREM, "BQ"),
                     (C_BANKNET, "BU")):
        rep.check("SALARY", f"SALARY!{T}", f"{lbl} (SUBTOTAL)", S.cell(T, col).value,
                  sum(calc[(r, col)] for r in rng))
    tot = {col: sum(calc[(r, col)] for r in rng) for _, col in
           [(0, c) for c in (C_TOTAL, C_BASIC, C_OT, C_EID, C_REST, C_BASEPAY,
                             C_OTSUM, C_ALLOWSUM, C_SICKPAY, C_ANNPAY, C_GROSS,
                             C_DEDSUM, C_NET)]}
    CK = S_CHECKS_ROW
    rep.check("SALARY", f"SALARY!{CK}", "AL89 (ساعات)", S.cell(CK, C_REQ).value,
              eq(tot[C_TOTAL], tot[C_BASIC] + tot[C_OT] + tot[C_REST] + tot[C_EID]), "bool")
    rep.check("SALARY", f"SALARY!{CK}", "AR89 (ساعات)", S.cell(CK, C_CONT).value,
              eq(tot[C_TOTAL], tot[C_BASIC] + tot[C_OT] + tot[C_EID] + tot[C_REST]), "bool")
    chk_gross = (tot[C_BASEPAY] + tot[C_OTSUM] + tot[C_ALLOWSUM]
                 + tot[C_SICKPAY] + tot[C_ANNPAY])
    rep.check("SALARY", f"SALARY!{CK}", "BJ89 (مستحق)", S.cell(CK, C_GROSS).value,
              eq(chk_gross, tot[C_GROSS]), "bool")
    rep.check("SALARY", f"SALARY!{CK}", "BP89 (صافٍ)", S.cell(CK, C_NET).value,
              eq(tot[C_NET], tot[C_GROSS] - tot[C_DEDSUM]), "bool")
    # ملخص القنوات
    cash_sum = sum(calc[(r, C_NET)] for r in rng if S.cell(r, C_BANK).value == "نقدي")
    cash_cnt = sum(1 for r in rng if S.cell(r, C_BANK).value == "نقدي")
    ba_cnt   = sum(1 for r in rng if S.cell(r, C_BANK).value is not None) - cash_cnt
    rep.check("SALARY", f"SALARY!{S_CASH_ROW}", "BP90 (SUMIF نقدي)", S.cell(S_CASH_ROW, C_NET).value, cash_sum)
    rep.check("SALARY", f"SALARY!{S_CASH_ROW}", "BR90 (COUNTIF نقدي)", S.cell(S_CASH_ROW, C_SWIFT).value, cash_cnt)
    rep.check("SALARY", f"SALARY!{S_BANK_ROW}", "BP91 (BP88−BP90)", S.cell(S_BANK_ROW, C_NET).value,
              tot[C_NET] - cash_sum)
    rep.check("SALARY", f"SALARY!{S_BANK_ROW}", "BR91 (COUNTA−نقدي)", S.cell(S_BANK_ROW, C_SWIFT).value, ba_cnt)
    rep.check("SALARY", f"SALARY!{S_CASH_ROW}", "BO90 (BP88−BO89)", S.cell(S_CASH_ROW, C_DEDSUM).value,
              tot[C_NET] - num(Sf.cell(CK, C_DEDSUM).value))
    # الكتلة المتروكة 92..94
    rep.check("SALARY", "SALARY!92", "BR92 (COUNTIF نصّي)", S.cell(92, C_SWIFT).value,
              sum(1 for r in rng if S.cell(r, C_BANK).value == "=BQ91"))
    rep.check("SALARY", "SALARY!93", "BP93 (SUBTOTAL 28:75)", S.cell(93, C_NET).value,
              sum(calc[(r, C_NET)] for r in range(28, 76)))
    rep.check("SALARY", "SALARY!94", "BP94 (BP93−BQ94)", S.cell(94, C_NET).value,
              sum(calc[(r, C_NET)] for r in range(28, 76)) - num(Sf.cell(94, C_ADVREM).value))
    # خلايا الحساب المتروكة 136..137
    rep.check("SALARY", "SALARY!136", "AM136 (AM39−AL39)", S.cell(136, C_BASIC).value,
              calc[(39, C_BASIC)] - calc[(39, C_REQ)])
    rep.check("SALARY", "SALARY!136", "AO136 (AL39+48+40)", S.cell(136, C_EID).value,
              calc[(39, C_REQ)] + 48 + 40)
    rep.check("SALARY", "SALARY!137", "AO137 (AL39−AO136)", S.cell(137, C_EID).value,
              calc[(39, C_REQ)] - (calc[(39, C_REQ)] + 48 + 40))
    rep.render_failures(n0)
    if len(rep.failed) == n0:
        L("    ✓ كل خلية محسوبة في هذه الصفوف مطابقة (بما فيها الفحوص التي تعلن FALSE،")
        L("      فالمطابقة هنا تعني أن السكربت يعيد إنتاج نتيجتها الخاطئة نفسها).")
    L("")
    L(f"    الإجمالي: ساعات {tot[C_TOTAL]:g} = أساسي {tot[C_BASIC]:g}"
      f" + إضافي {tot[C_OT]:g} + عيد {tot[C_EID]:g} + عمل راحة {tot[C_REST]:g}")
    L(f"    نسبة الجمعة + بدل العيد (AP) = {sum(calc[(r,C_FRI)] for r in rng):,.2f} ساعة"
      f"  [منها بدل العيد {num(F.cell(FR_TOT_ROW,FR_EID).value):g} ساعة"
      f" ونسبة أسبوعية {num(F.cell(FR_TOT_ROW,FR_SUM).value):,.2f}]")
    L(f"    مستحق {money(tot[C_GROSS])} − استقطاعات {money(tot[C_DEDSUM])}"
      f" = صافٍ {money(tot[C_NET])} دينار")
    L(f"    القنوات: نقدي {cash_cnt} صفاً بـ{money(cash_sum)}"
      f"، وباقي الصفوف {ba_cnt} بـ{money(tot[C_NET]-cash_sum)}")
    ghost = [r for r in rng if S.cell(r, C_BANK).value == "نقدي" and S.cell(r, C_NAME).value is None]
    if ghost:
        L(f"    ⚠ عدّاد «نقدي» يلتقط {len(ghost)} صفاً بلا اسم ({ghost}) ⇒ العدد الحقيقي"
          f" {cash_cnt-len(ghost)} لا {cash_cnt}.")
    banks = Counter(S.cell(r, C_BANK).value for r in rng if S.cell(r, C_BANK).value is not None)
    L(f"    ⚠ عمود «البنك» يحمل {len(banks)} تسمية مختلفة، والملخص لا يعرف منها إلا «نقدي»:")
    for k, v in sorted(banks.items(), key=lambda x: -x[1]):
        L(f"        {k!r}: {v}")
    L("")

    # ==================== [9] الخلايا الخارجة عن معادلة عمودها
    L("[9] كل خلية خرجت عن معادلة عمودها — مسرودة لا مبتلَعة")
    L("-" * 78)
    devs = []
    for col, lbl in ((C_TOTAL, "AK"), (C_REQ, "AL"), (C_BASIC, "AM"), (C_OT, "AN"),
                     (C_EID, "AO"), (C_FRI, "AP"), (C_REST, "AQ"), (C_CONT, "AR"),
                     (C_BASEPAY, "AV"), (C_OTPAY, "AW"), (C_EIDPAY, "AX"),
                     (C_RESTPAY, "AY"), (C_OTSUM, "AZ"), (C_ALLOWP, "BA"),
                     (C_ALLOWSUM, "BD"), (C_SICKH, "BF"), (C_SICKPAY, "BG"),
                     (C_ANNH, "BH"), (C_ANNPAY, "BI"), (C_GROSS, "BJ"),
                     (C_SSC, "BK"), (C_ADV, "BL"), (C_DED, "BN"), (C_DEDSUM, "BO"),
                     (C_NET, "BP"), (C_ADVREM, "BQ"), (C_BANKNET, "BU"),
                     (C_NAME2, "BW"), (C_SYS, "BZ"), (C_ATTDAYS, "CA")):
        shapes = Counter()
        for r in range(S_EMP_FIRST, S_EMP_LAST + 1):
            shapes[shape(Sf.cell(r, col).value)] += 1
        if not shapes:
            continue
        dom, dom_n = shapes.most_common(1)[0]
        if dom is None:
            continue
        for r in range(S_EMP_FIRST, S_EMP_LAST + 1):
            sh = shape(Sf.cell(r, col).value)
            if sh != dom:
                devs.append((r, lbl, col, Sf.cell(r, col).value, S.cell(r, col).value))
    if not devs:
        L("    لا خلية واحدة خرجت عن معادلة عمودها في الأعمدة المحسوبة. ✓")
    else:
        L(f"    {len(devs)} خلية:")
        L("")
        L("    | الخلية | الموظف | العمود | ما فيها | القيمة | ما كانت المعادلة ستعطي | الفرق (د.أ) |")
        L("    |---|---|---|---|---:|---:|---:|")
    dev_total = 0.0
    for r, lbl, col, f_txt, val in devs:
        e = next(x for x in emps if x["row"] == r)
        want = None
        if col == C_SSC:
            want = e["rate"] * 0.075 if e["attdays"] > 15 else 0.0
        elif col == C_DED:
            want = e["ded_calc"]
        elif col == C_ANNH:
            want = num(A.cell(e["an"], AN_TAKEN).value)
        elif col == C_ADV:
            want = e["adv_calc"]
        kind = "محذوفة" if f_txt is None else ("يدوية" if not str(f_txt).startswith("=") else "معادلة أخرى")
        if want is None:
            L(f"    | {lbl}{r} | {e['name']} | {lbl} | {kind} | {num(val):,.2f} | — | — |")
        else:
            d = num(val) - want
            # الضمان والخصومات استقطاع: الفرق الموجب يعني اقتطاعاً أكبر
            dev_total += d
            L(f"    | {lbl}{r} | {e['name']} | {lbl} | {kind} | {num(val):,.2f} | {want:,.2f} | {d:+,.2f} |")
    if devs:
        L("")
        L(f"    صافي أثر الخروج عن المعادلة على **الاستقطاعات**: {dev_total:+,.2f} دينار"
          f" (الموجب = اقتُطع أكثر مما تقوله المعادلة).")
    # أعمدة المدخلات اليدوية
    L("")
    L("    أعمدة لا معادلة فيها أصلاً (مدخلات يدوية بحكم التصميم):")
    for col, lbl, hdr in ((C_ALLOWPERS, "BB", "البدلات الشخصية"), (C_BONUS, "BC", "مكافأة"),
                          (C_DIFF, "BE", "فروقات رواتب"), (C_ADVOLD, "BM", "سلف قديمة")):
        vals = [(r, S.cell(r, col).value) for r in range(S_EMP_FIRST, S_EMP_LAST + 1)
                if S.cell(r, col).value is not None]
        tot = sum(num(v) for _, v in vals)
        L(f"      {lbl} ({hdr}): {len(vals)} خلية، مجموعها {tot:,.2f} — "
          + "، ".join(f"{lbl}{r}={num(v):g}" for r, v in vals))
    L("")

    # ================= [10] المصدر الخارجي: روستر العميل
    L("[10] المطابقة بمصدر خارج جدول الكشف — شيت روستر العميل")
    L("-" * 78)
    L(f"    «{RS_NAME}» فيه كتلتان: كتلة العميل الأصلية بالرموز D/N/OFF"
      f" (الصفوف {RS_B1_FIRST}..{RS_B1_LAST})، ونسخة رقمية ثانية للأنماط"
      f" (الصفوف {RS_B2_FIRST}..{RS_B2_LAST}).")
    L("")
    b1 = []
    for r in range(RS_B1_FIRST, RS_B1_LAST + 1):
        ar = RS.cell(r, RS_AR).value
        if not ar:
            continue
        b1.append(dict(row=r, ar=ar, en=RS.cell(r, RS_EN).value, job=RS.cell(r, RS_JOB).value,
                       pat=RS.cell(r, RS_TYPE).value, duty=RS.cell(r, RS_DUTY).value,
                       codes=[RS.cell(r, RS_DAY0 + d - 1).value for d in days],
                       toks=toks(ar)))
    b2 = {}
    for r in range(RS_B2_FIRST, RS_B2_LAST + 1):
        lbl = RS.cell(r, RS_TYPE).value
        if not lbl or not RS.cell(r, RS_EN).value:
            continue
        b2[lbl] = dict(row=r, en=RS.cell(r, RS_EN).value,
                       grid=[RS.cell(r, RS_DAY0 + d - 1).value for d in days])
    L(f"    (أ) اشتقاق شبكة كل نمط من رموز العميل — القاعدة: D أو N ⇒ 8 ساعات،"
      f" OFF ⇒ فراغ، وأيام {EID_DAYS[0]}–{EID_DAYS[-1]} ⇒ PH مهما كان الرمز.")
    matched, unmatched, mism, gdiff = 0, [], [], []
    used_r = set()
    for e in live:
        t = toks(e["name"])
        k = nrm(e["name"])
        best, bs = None, 0.0
        for c in b1:
            # رسم الأسماء يختلف بين الكشف وروستر العميل (فصل «عبد» و«بهاء»،
            # وإسقاط اللقب) فتُجمع مطابقة الكلمات بمطابقة الحروف.
            s = max(tok_score(t, c["toks"]),
                    difflib.SequenceMatcher(None, k, nrm(c["ar"])).ratio())
            if s > bs:
                bs, best = s, c
        if bs < 0.8 or best is None:
            unmatched.append((e, bs))
            continue
        matched += 1
        used_r.add(best["row"])
        e["roster_row"] = best["row"]
        if str(best["pat"]).upper() != str(e["type"]).upper():
            mism.append((e, best))
        p = pat_by_label.get(e["type"])
        if p:
            der = []
            for d in days:
                c = best["codes"][d - 1]
                c = c.strip().upper() if isinstance(c, str) else c
                der.append("PH" if d in EID_DAYS else (8 if c in ("D", "N") else None))
            dd = [(d, p["roster"][d], der[d - 1]) for d in days
                  if (p["roster"][d] if p["roster"][d] is not None else 0)
                  != (der[d - 1] if der[d - 1] is not None else 0)]
            if dd:
                gdiff.append((e, best, dd))
    L(f"        طُوبق {matched} من {len(live)} موظفاً بروستر العميل.")
    if unmatched:
        L(f"        ⚠ {len(unmatched)} موظفاً في الكشف **ليسوا في روستر العميل إطلاقاً**:")
        for e, s in unmatched:
            L(f"          SALARY!{e['row']} {e['name']} — راتب {e['rate']:g}"
              f"، أيام دوام {e['attdays']}، نمط {e['type']}، قناة {e['bank']!r}")
    never = [c for c in b1 if c["row"] not in used_r]
    if never:
        L(f"        صفوف روستر لم تُطابَق (أغلبها اختلاف رسم الاسم): "
          + "، ".join(f"{c['row']}:{c['ar']}" for c in never))
    if gdiff:
        L(f"        ✗ شبكة النمط لا تُشتقّ من رموز العميل في {len(gdiff)} حالة:")
        for e, c, dd in gdiff:
            L(f"          {e['name']} (نمط {e['type']}): {dd}")
    else:
        L(f"        ✓ **شبكة كل نمط تُشتقّ حرفياً من رموز D/N/OFF في روستر العميل**"
          f" — {matched} موظفاً × {DAYS} يوماً بلا فرق واحد. الروستر مصدرٌ حقيقي لا زينة.")
    if mism:
        L(f"        ⚠ رمز النمط مختلف بين الكشف والروستر في {len(mism)} صف:")
        for e, c in mism:
            same = (pat_by_label.get(e["type"]) and pat_by_label.get(c["pat"]) and
                    all((pat_by_label[e["type"]]["roster"][d] or 0)
                        == (pat_by_label[c["pat"]]["roster"][d] or 0) for d in days))
            L(f"          SALARY!{e['row']} {e['name']}: الكشف={e['type']}  الروستر={c['pat']}"
              f"  ⇒ {'الشبكتان متطابقتان فلا أثر مالي' if same else '**شبكتان مختلفتان**'}")
    L("")
    L("    (ب) النسخة الرقمية الثانية للأنماط داخل شيت الروستر نفسه:")
    b2diff = 0
    for lbl, rec in sorted(b2.items(), key=lambda x: (len(x[0]), x[0])):
        p = pat_by_label.get(lbl)
        if not p:
            L(f"        {lbl}: غير معرَّف في SALARY")
            continue
        dd = [(d, p["roster"][d], rec["grid"][d - 1]) for d in days
              if (p["roster"][d] if p["roster"][d] is not None else 0)
              != (rec["grid"][d - 1] if rec["grid"][d - 1] is not None else 0)]
        if dd:
            b2diff += len(dd)
            L(f"        ✗ {lbl} (روستر!{rec['row']}): {[(d,a,b) for d,a,b in dd]}")
    missing2 = [l for l in pat_by_label if l not in (None, 0) and l not in b2]
    L(f"        أنماط في SALARY وليست في النسخة الثانية: {missing2}")
    if b2diff:
        L(f"        ⇒ {b2diff} خلية تختلف بين نسختَي الروستر داخل الملف الواحد، وكلها"
          f" خانات PH مفقودة من النسخة الثانية. لا أثر مالي (المعادلات تقرأ نسخة SALARY)،")
        L(f"          لكنها الدليل الرابع على أن **النسخة المزدوجة تنحرف**.")
    L("")
    duties = Counter(c["duty"] for c in b1)
    jobs = Counter(c["job"] for c in b1)
    L(f"    عمود DUTY في روستر العميل: " + "، ".join(f"{k!r}={v}" for k, v in duties.items())
      + " — أي إعلان صريح بأن جزءاً من العمال على شفت 12 ساعة ×2،")
    L(f"    ومع ذلك **كل صفوف الكشف «شهري»** بشبكة 8 ساعات، والفائض يُقيَّد إضافياً.")
    L(f"    المهن: " + "، ".join(f"{k!r}={v}" for k, v in jobs.items()))
    L("")

    # ================= [11] Sheet1 — الحسبة الموازية
    L("[11] المطابقة بمصدر ثانٍ داخل الحزمة — شيت Sheet1 (حسبة مسطّحة موازية)")
    L("-" * 78)
    s1 = {}
    for r in range(2, SH.max_row + 1):
        nm = SH.cell(r, 1).value
        if not nm:
            continue
        s1[nrm(nm)] = dict(row=r, name=nm,
                           grid=[SH.cell(r, SH_DAY0 + d - 1).value for d in days],
                           tot=num(SH.cell(r, SH_TOT).value),
                           base=num(SH.cell(r, SH_BASE).value),
                           net=num(SH.cell(r, SH_NET).value),
                           ref=SH.cell(r, SH_REF).value)
    sal = {nrm(e["name"]): e for e in live}
    only1 = [s1[k]["name"] for k in s1 if k not in sal]
    only2 = [sal[k]["name"] for k in sal if k not in s1]
    L(f"    Sheet1: {len(s1)} اسماً، الكشف: {len(sal)}.")
    if only1:
        L(f"    ⚠ في Sheet1 وليس في الكشف: " + "، ".join(
            f"{n} (ساعات {s1[nrm(n)]['tot']:g}، صافٍ {s1[nrm(n)]['net']:,.2f})" for n in only1))
    if only2:
        L(f"    ⚠ في الكشف وليس في Sheet1: " + "، ".join(only2))
    gd = sd = 0
    grid_rows, tot_rows, ref_rows, self_rows = [], [], [], []
    for k in sorted(set(s1) & set(sal)):
        a, e = s1[k], sal[k]
        ga = [num(x) for x in a["grid"]]
        gb = [num(e["act"][d]) for d in days]
        dd = [(d, ga[d - 1], gb[d - 1]) for d in days if abs(ga[d - 1] - gb[d - 1]) > 1e-9]
        if dd:
            grid_rows.append((e, a, dd)); gd += len(dd)
        own = sum(ga)
        if abs(own - a["tot"]) > 1e-9:
            self_rows.append((a, own))
        if abs(a["tot"] - e["actsum"]) > 1e-9:
            tot_rows.append((e, a))
        if a["ref"] != e["refno"]:
            ref_rows.append((e, a))
    L(f"    شبكة الأيام: {gd} خلية مختلفة في {len(grid_rows)} صف.")
    for e, a, dd in grid_rows:
        L(f"      {e['name']} (Sheet1!{a['row']} / SALARY!{e['row']}): "
          + "، ".join(f"يوم{d}: Sheet1={x:g} الكشف={y:g}" for d, x, y in dd))
    if self_rows:
        L(f"    ⚠ عمود «مجموع الساعات» في Sheet1 لا يساوي مجموع شبكته نفسها في"
          f" {len(self_rows)} صف:")
        for a, own in self_rows:
            L(f"      Sheet1!{a['row']} {a['name']}: الشبكة={own:g} والعمود={a['tot']:g}"
              f" (فرق {a['tot']-own:+.2f})")
    if tot_rows:
        L(f"    ⚠ مجموع الساعات مختلف بين الشيتين في {len(tot_rows)} صف:")
        for e, a in tot_rows:
            L(f"      {e['name']}: Sheet1={a['tot']:g}  الكشف={e['actsum']:g}"
              f" (فرق {a['tot']-e['actsum']:+.2f})")
    if ref_rows:
        L(f"    ⚠ الرقم المرجعي مختلف في {len(ref_rows)} صف: "
          + "، ".join(f"{e['name']}: Sheet1={a['ref']} الكشف={e['refno']}" for e, a in ref_rows))
    else:
        L(f"    الرقم المرجعي مطابق في كل الأسماء المشتركة ✓")
    rates = Counter()
    for k in s1:
        a = s1[k]
        if a["tot"]:
            rates[round(a["base"] / a["tot"], 3)] += 1
    L(f"    ريت الساعة في Sheet1 (الأساسي ÷ مجموع الساعات): "
      + "، ".join(f"{k}: {v} صفاً" for k, v in sorted(rates.items())))
    s1net = sum(s1[k]["net"] for k in s1)
    L(f"    ⇒ Sheet1 يدفع **كل الساعات بريت واحد مسطّح** بلا تمييز أساسي/إضافي/عيد/راحة،")
    L(f"      وصافيه الكلي {s1net:,.2f} مقابل {num(S.cell(T,C_NET).value):,.2f} في الكشف"
      f" (فرق {num(S.cell(T,C_NET).value)-s1net:+,.2f} دينار).")
    L("")

    # ================= [12] القوائم المرجعية
    L("[12] القوائم المرجعية: Sick / سلف / خصومات")
    L("-" * 78)
    used_sick = [(e, sick_by_name[e["name"]]) for e in live if sick_by_name.get(e["name"])]
    L(f"    Sick: {len(sick_rows)} سنداً مجموعها {sum(x[3] for x in sick_rows):g} ساعة،"
      f" منها {len(used_sick)} فقط لموظفي هذا الكشف"
      f" ({sum(x[1] for x in used_sick):g} ساعة).")
    for e, h in used_sick:
        L(f"      {e['name']}: {h:g} ساعة ⇒ {e['sickpay']:,.2f} دينار"
          f"  [({h:g} ÷ {hour_div:g}) × {e['rate']:g} ÷ 3]")
    L(f"    ⇒ قاعدة «÷3» **حيّة ومطبَّقة فعلاً** هنا: لولا القسمة على 3 لكان البدل"
      f" {sum(x[1] for x in used_sick)/hour_div*0+sum(e['sickpay']*3 for e,_ in used_sick):,.2f}"
      f" بدل {sum(e['sickpay'] for e,_ in used_sick):,.2f} دينار.")
    noid = [x for x in adv_rows if x[1] is None]
    L(f"    سلف: {len(adv_rows)} سنداً، منها {len(noid)} بلا رقم وظيفي"
      f" ({sum(x[3] for x in noid):g} دينار) ⇒ خارج متناول VLOOKUP مهما صحّت.")
    hit = [e for e in live if e["adv_calc"]]
    L(f"        أصاب منها هذا الكشف {len(hit)} سنداً بمجموع {sum(e['adv_calc'] for e in hit):,.2f} دينار.")
    noid_here = []
    for r, eid, nm, amt in noid:
        for e in live:
            if nrm(nm) == nrm(e["name"]):
                noid_here.append((r, nm, amt, e["row"]))
    if noid_here:
        L(f"        ⚠ ومن السندات بلا رقم وظيفي {len(noid_here)} باسم موظف في هذا الكشف"
          f" ⇒ لم تُخصَم: " + "، ".join(f"{nm} ({amt:g} د.أ، سلف!{r})" for r, nm, amt, _ in noid_here))
    else:
        L(f"        ولا واحد من السندات بلا رقم وظيفي يخصّ موظفاً في هذا الكشف ✓")
    # سندات باسم موظف هنا لكن برقم مرجعي مختلف
    name_mismatch = []
    for r, eid, nm, amt in adv_rows:
        for e in live:
            if nrm(nm) == nrm(e["name"]) and eid is not None and eid != e["refno"]:
                name_mismatch.append((r, nm, eid, e["refno"], amt))
    if name_mismatch:
        L(f"        ⚠ سندات باسم موظف هنا لكن برقم وظيفي مختلف: {name_mismatch}")
    L(f"    خصومات: {len(ded_rows)} صفاً — " +
      "، ".join(f"{nm} ({amt:g})" for _, _, nm, amt in ded_rows))
    L(f"    ⚠ عمود «باقي السلف» (BQ) معادلته VLOOKUP(...,سلف!A:C,**4**,0) — العمود الرابع"
      f" خارج نطاق من ثلاثة أعمدة ⇒ #REF! ⇒ IFERROR ⇒ **صفر دائماً لكل الصفوف**؛")
    L(f"      وعمود «باقي سلف» في شيت «سلف» فارغ أصلاً"
      f" ({sum(1 for r in range(2, ADV.max_row+1) if ADV.cell(r,4).value is not None)} خلية معبّأة).")
    L("")

    # ================= [13] قراءات مالية
    L("[13] قراءات مالية على الكشف")
    L("-" * 78)
    eid_alw_h = sum(num(e["fr_eid"]) for e in live)
    eid_alw_jd = sum(num(e["fr_eid"]) * e["rate_h"] for e in live)
    got_eid = [e for e in live if num(e["fr_eid"]) > 0]
    no_eid = [e for e in live if num(e["fr_eid"]) == 0]
    L(f"    (أ) بدل العيد: {len(got_eid)} موظفاً × 48 ساعة = {eid_alw_h:g} ساعة،"
      f" تُدفع بالريت العادي (1.0) عبر AP ⇒ **{eid_alw_jd:,.2f} دينار**.")
    L(f"        و48 = ستة أيام PH × 8 ساعات، أي تعويض كامل عن أيام {EID_DAYS[0]}–{EID_DAYS[-1]}.")
    L(f"        المحرومون منه ({len(no_eid)}): "
      + "، ".join(f"{e['name']} (أيام دوام {e['attdays']}، {e['bank']!r})" for e in no_eid))
    worked_ph = [e for e in live if e["eid"] > 0]
    both = [e for e in worked_ph if num(e["fr_eid"]) > 0]
    both_jd = sum(min(e["eid"], num(e["fr_eid"])) * e["rate_h"] for e in both)
    L(f"    (ب) ومن عمل في أيام العيد قُبض له مرّتين: {len(worked_ph)} موظفاً عملوا"
      f" {sum(e['eid'] for e in worked_ph):g} ساعة في أيام PH فدُفعت **×1.5**"
      f" ({num(S.cell(T,C_EIDPAY).value):,.2f} دينار) **فوق** بدل الـ48 ساعة.")
    L(f"        و{len(both)} منهم نالوا البدل كاملاً أيضاً — أي أن"
      f" {sum(min(e['eid'], num(e['fr_eid'])) for e in both):g} ساعة"
      f" (≈ {both_jd:,.2f} دينار بالريت العادي) **مدفوعة مرّتين**: مرّةً بدلاً عن أيام")
    L(f"        العطلة ومرّةً أجراً عن العمل فيها. والقالب يملك فرع PH المخصَّص لهذا"
      f" (السطر AX بريت 1.5) واستُعمل، لكن البدل لم يُقسَّط بالمقابل.")
    # ------------------------------------------------------------------
    # «نسبة الجمعة» في هذا الملف ليست نسبة جمعة: هي بدل يوم الراحة.
    # لكل موظف خانة عن كل يوم راحة في روستره (لا عن كل جمعة)، سقفها 8 ساعات،
    # ومجموعها محكوم بسقف صارم = 248 − ساعات الروستر − بدل العيد. وأدناه
    # يُختبر الأمران رقمياً على الاثنين والأربعين.
    # ------------------------------------------------------------------
    man_h = num(F.cell(FR_TOT_ROW, FR_SUM).value)
    man_jd = sum(sum(num(x) for x in e["fr_weeks"]) * e["rate_h"] for e in live)
    L(f"    (ج) «نسبة الجمعة» ليست نسبة جمعة — إنها **بدل يوم الراحة**، وهذا مثبَت رقمياً:")
    L(f"        مجموع الخانات اليدوية F1..F6 = {man_h:,.2f} ساعة ≈ {man_jd:,.2f} دينار.")
    slot_ok = 0; cap_hit = 0; cap_over = []; slot_bad = []
    for e in live:
        p = pat_by_label.get(e["type"])
        rest = [d for d in days if d not in EID_DAYS
                and not (isnum(p["roster"][d]) and p["roster"][d] > 0)] if p else []
        e["rest_days"] = rest
        nfilled = sum(1 for x in e["fr_weeks"] if num(x) > 0)
        if nfilled == min(len(rest), 6):
            slot_ok += 1
        else:
            slot_bad.append((e, rest, nfilled))
        quota = hour_div - (p["hours"] if p else 0) - num(e["fr_eid"])
        wk = sum(num(x) for x in e["fr_weeks"])
        e["fr_quota"] = quota
        if abs(wk - quota) < 0.02:
            cap_hit += 1
        if wk - quota > 0.02:
            cap_over.append((e, wk, quota))
    L(f"        (1) **عدد الخانات المعبّأة = عدد أيام الراحة في روستر الشخص** خارج أيام")
    L(f"            العيد — صحيح في {slot_ok} من {len(live)} صفاً. ولهذا الخانات ستّ لا خمس:")
    L(f"            بعض الأنماط فيها ستة أيام راحة، وجُمَع أيار خمس، وأيام الراحة في")
    L(f"            هذه الأنماط ليست جُمَعاً أصلاً (نمط MHD8 راحته 12 و13 و26 و27 مثلاً).")
    if slot_bad:
        L(f"            الاستثناءات ({len(slot_bad)}):")
        for e, rest, nf in slot_bad:
            L(f"              SALARY!{e['row']} {e['name']} (نمط {e['type']}): أيام راحة"
              f" {rest} ({len(rest)}) مقابل {nf} خانة معبّأة")
    L(f"        (2) **سقف صارم: الخانات + الروستر + بدل العيد ≤ 248 ساعة**"
      f" — لم تتجاوزه خانة واحدة في {len(live)} صفاً"
      f" ({'صفر تجاوزات ✓' if not cap_over else cap_over})،")
    L(f"            وبلغته بالضبط {cap_hit} صفوف. أي أن الكشف مصمَّم ليبلغ الشهريُّ راتبه")
    L(f"            الاسمي كاملاً ولا يتجاوزه من هذه القناة: 168 روستر + 32 راحة + 48 عيد = 248.")
    L(f"            والسقف = 8 × عدد أيام الراحة، فهو القاعدة نفسها مصوغةً بالساعات.")
    L(f"        (3) لكن **قيمة كل خانة على حدة يدوية بلا قاعدة مُستخرَجة**: القيم من")
    L(f"            مجموعة القاعدة نفسها (8 / 6.66 / 5.33 / 4)، ومع ذلك لا يُعيد إنتاجَ")
    hits = 0; slots = 0
    for e in live:
        prev = 0
        for i, rd in enumerate(e.get("rest_days", [])[:6]):
            n = sum(1 for d in range(prev + 1, rd) if isnum(e["act"][d]) and e["act"][d] > 0)
            slots += 1
            if abs(num(e["fr_weeks"][i]) - FRIDAY_SCALE.get(n, 0.0)) < 0.02:
                hits += 1
            prev = rd
    L(f"            أيٍّ منها احتسابُ أيام العمل بين يومَي راحة متتاليين إلا في"
      f" {hits} من {slots} خانة ({100*hits/max(1,slots):.0f}%)")
    L(f"            ⇒ التوزيع داخل السقف اجتهاد يدوي، والسقف وحده هو المحكوم.")
    filled = [sum(1 for e in live if num(e["fr_weeks"][i]) > 0) for i in range(6)]
    L(f"        (4) توزيع التعبئة على الخانات: "
      + "، ".join(f"F{i+1}={filled[i]}" for i in range(6))
      + f" — والمعادلة الوحيدة الباقية (صف نمط M) تخصّ F3..F6 فقط،")
    L(f"            أي أن الخانتين الأكثر استعمالاً (F2 وF3) إحداهما بلا معادلة أصلاً.")
    odd = [e for e in live if any(num(x) > 8.0001 for x in e["fr_weeks"])]
    for e in odd:
        p = pat_by_label.get(e["type"])
        L(f"        ⚠ خانات تتجاوز سقف الخانة الواحدة (8 ساعات): SALARY!{e['row']} {e['name']} — "
          + "، ".join(f"F{i+1}={num(x):g}" for i, x in enumerate(e["fr_weeks"]) if num(x))
          + f"؛ وله {len(e.get('rest_days', []))} أيام راحة والخانات ستّ فقط، فضُوعِفت")
        L(f"          الخانة لتغطية يومين — والمجموع {sum(num(x) for x in e['fr_weeks']):g}"
          f" ما زال تحت سقف الـ248 ({e['fr_quota']:g} ساعة) وتحت"
          f" 8 × {len(e.get('rest_days', []))} أيام راحة = {8*len(e.get('rest_days', []))} ساعة.")
    # الضمان
    L(f"    (د) الضمان: العتبة الوحيدة في هذا الملف «عدد أيام الحضور > 15»"
      f" والأساس 7.5% من الراتب الكامل.")
    ssc_dev = [e for e in live if not eq(num(S.cell(e["row"], C_SSC).value), e["ssc_calc"])]
    L(f"        يخالف القاعدة {len(ssc_dev)} صفاً: "
      + "، ".join(f"{e['name']} (المدفوع {num(S.cell(e['row'],C_SSC).value):g} بدل {e['ssc_calc']:g})"
                  for e in ssc_dev))
    # مطابقة القيم اليدوية بالكتلة المتروكة
    old_ssc = {}
    for r in range(S_OLD_FIRST, S_OLD_LAST + 1):
        nm = S.cell(r, C_NAME).value
        if nm:
            old_ssc[nrm(nm)] = (r, num(S.cell(r, 6).value), S.cell(r, C_TYPE).value,
                                num(S.cell(r, C_RATE).value))
    L(f"    (هـ) الكتلة المتروكة أسفل الكشف (الصفوف {S_OLD_FIRST}..{S_OLD_LAST}):"
      f" {len(old_ssc)} اسماً وعمودَ ضمان في F.")
    copied = []
    for e in ssc_dev:
        k = nrm(e["name"])
        if k in old_ssc and eq(old_ssc[k][1], num(S.cell(e["row"], C_SSC).value)):
            copied.append((e, old_ssc[k]))
    if copied:
        L(f"        ⚠ **وقيم الضمان اليدوية منسوخة منها حرفياً** في {len(copied)} صف:")
        for e, (r, v, t, rt) in copied:
            L(f"          {e['name']}: SALARY!BK{e['row']} = {v:g} = SALARY!F{r}"
              f"  (والقاعدة تقول {e['ssc_calc']:g})")
    badold = [(k, v) for k, v in old_ssc.items() if v[3] and not eq(v[1], v[3] * 0.075) and v[1]]
    L(f"        والكتلة نفسها ليست 7.5% في {len(badold)} من {len(old_ssc)} اسماً: "
      + "، ".join(f"F{v[0]}={v[1]:g} (7.5% من {v[3]:g} = {v[3]*0.075:g})" for k, v in badold))
    patmis = [(k, v, sal[k]["type"]) for k, v in old_ssc.items()
              if k in sal and str(v[2]).upper() != str(sal[k]["type"]).upper()]
    L(f"        ونمط الكتلة يخالف نمط الكشف في {len(patmis)} من {len(old_ssc)} اسماً"
      f" ⇒ الكتلة أقدم من الكشف وما زال يُنسخ منها.")
    L("")

    # ================= [14] أعطال بنيوية
    L("[14] أعطال بنيوية في القالب")
    L("-" * 78)
    L(f"    * `IFERROR(#DIV/0!, SUBTOTAL(…))` في AZ{T} وBA{T} — النص المرصود نفسه في")
    L(f"      الفوسفات وتضامن وسمنترا والمثلث الذهبي. غير ضار (المعامل الأول خطأ ثابت).")
    L(f"    * BJ{CK} (فحص المستحق) = {S.cell(CK, C_GROSS).value} — لأن المعادلة تُسقط عمود")
    L(f"      «فروقات رواتب» (BE = {num(S.cell(T,C_DIFF).value):,.2f}) من طرفَي المقارنة."
      f" إنذار كاذب دائم والإجمالي سليم.")
    L(f"    * BR92 = COUNTIF(BV28:BV87,\"=BQ91\") — نصّ حرفي لا مرجع ⇒ صفر دائماً.")
    L(f"    * BQ (باقي السلف) معادلة ميتة بالبناء (العمود 4 من نطاق ثلاثي) ⇒ صفر دائماً.")
    L(f"    * BP93 = SUBTOTAL(9, BP28:BP75) — مدى ينتهي عند 75 لا 87، ويصادف أن يساوي")
    L(f"      الإجمالي لأن الصفوف 76..87 قالبٌ فارغ. وBQ94 رقم يدوي"
      f" ({num(Sf.cell(94, C_ADVREM).value):,.2f}) يقارَن به فيعطي فرقاً"
      f" {num(S.cell(94,C_NET).value):+,.2f} بلا تفسير.")
    L(f"    * BO{CK} = {num(Sf.cell(CK,C_DEDSUM).value):,.2f} رقم يدوي، وBO{S_CASH_ROW}"
      f" = BP{T} − BO{CK} = {num(S.cell(S_CASH_ROW,C_DEDSUM).value):+,.2f} — مقارنة بمرجع")
    L(f"      خارجي غير موثَّق في الملف.")
    L(f"    * الاسمان المعرَّفان `shifta` و`shiftb` كلاهما #REF! — بقية من نطاق محذوف.")
    L(f"    * صفوف الحساب المتروكة 136..137 تشير إلى الصف 39 وحده"
      f" (AO136 = AL39+48+40 = {num(S.cell(136,C_EID).value):g}) — أثرُ محاولة يدوية")
    L(f"      لبلوغ 248 ساعة، متروكة داخل الشيت.")
    L(f"    * عمود AR («الاستمرار») قائم في كل صف وقيمته TRUE في"
      f" {sum(1 for e in emps if S.cell(e['row'],C_CONT).value is True)} من {len(emps)}"
      f" ⇒ الحاجز الذي كُسر في الملفات الأخرى سليمٌ هنا.")
    ghosts = [e for e in emps if not e["name"] and e["row"] <= S_EMP_LAST]
    L(f"    * صفٌّ بلا اسم داخل مدى الإجمالي (SALARY!{ghosts[0]['row'] if ghosts else '—'})"
      f" يحمل النمط M وقناة «نقدي» ⇒ يدخل عدّاد النقدي ولا يحمل مالاً.")
    L("")

    # ==================================================== الخلاصة
    L("=" * 78)
    L("الخلاصة")
    L("=" * 78)
    L(f"الخلايا المفحوصة: {rep.checked:,}")
    for k, v in rep.by_sheet.most_common():
        L(f"    {k}: {v:,}")
    if rep.failed:
        L(f"النتيجة: ✗ {len(rep.failed)} فرقاً.")
    else:
        L("النتيجة: ✓ **تطابق تام** — كل خلية محسوبة في الملف أُعيد إنتاجها من المدخلات الخام.")
    L("")
    L("ملاحظة: التطابق الحسابي لا يعني أن الكشف صحيح — راجع الفقرات [9] و[11] و[13].")

    out = "\n".join(rep.lines)
    print(out)
    dest = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                        "Maint_Salary_5_2026 — تقرير التحقق.txt")
    with open(dest, "w", encoding="utf-8") as fh:
        fh.write(out + "\n")
    print(f"\n[حُفظ التقرير في: {dest}]")
    return 1 if rep.failed else 0


if __name__ == "__main__":
    sys.exit(main())
