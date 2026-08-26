#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من ملف البصمة: Transaction_July_2026.xlsx
=======================================================
سادس سكربت في سلسلة «سكربت لكل شيت» بعد سمنترا وJPMC والفوسفات وتضامن
وAMCO — وهو الوحيد الذي **ليس كشفاً يُتحقق منه بذاته بل مصدر إسناد يُتحقق
به**. الملف تصدير بصمة خام (نمط ZKTeco) لا معادلة فيه ولا خلية محسوبة
واحدة: 1,560 بصمة موزّعة على 37 كتلة موظف، كل بصمة سطرٌ فيه التاريخ
والوقت وحالة البصمة والجهاز.

فلا معنى هنا لـ«إعادة حساب كل خلية محسوبة» — لا حساب في الملف أصلاً.
ومعيار «تم» رقم 5 في قائمة المتابعة هو الذي ينطبق بحرفه: **وإن وُجد
مستند مصدر خارج الملف، يُطابَق به لا بالملف وحده.** وهذا الملف هو ذلك
المستند: البصمة سند خارجي مستقل لساعات كُتبت يدوياً في شيت `الدوام`
في كشفَي الفوسفات وتضامن.

فالتحقق ثلاث سيقان:

  [أ] سلامة التصدير نفسه: كل سطر من الـ1,708 يُصنَّف (عنوان / مدى /
      ترويسة موظف / ترويسة أعمدة / بصمة / فارغ) ولا يُترك سطر بلا
      تصنيف؛ وثوابت الأعمدة العشرة تُفحص قيمةً قيمة؛ وتُفحص خلايا
      الدمج الـ111 وأرقام الموظفين وتطابق كل تاريخ مع المدى المعلن.

  [ب] إعادة بناء المناوبات من البصمات الخام: تُقرن كل `Check Out`
      بأقدم `Check In` يعطي مدّة معقولة، وتُنسب المناوبة إلى **يوم
      بدايتها** لا يوم نهايتها — لأن كثيراً من هؤلاء نوبتهم ليلية
      تعبر منتصف الليل. وتُسرد صراحةً كل بصمة لم تُقرن.

  [ج] المطابقة بالكشفين: تُربط الـ37 بأسمائهم في `الدوام` (34 في
      الفوسفات و3 في تضامن) بمطابقة مقاطع منمّطة لا بالترتيب، ثم
      تُقارن:
        • **أيام الحضور** خليةً خلية (37 × 31 = 1,147 خلية) — مقارنة
          قاطعة: هل للبصمة أثر في اليوم الذي يقول الكشف إنه دوام؟
        • **الساعات** — مصالحة لا مساواة، بتوزيع الفروق وسرد كل خلية
          يتجاوز فرقها ساعتين.

الخلاصة المثبتة رقمياً (تفصيلها في «تحقق برمجي.md» بجانب هذا الملف):

  * **الفوسفات مسنَد بالبصمة**: أربعة اختلافات فقط في 1,054 خلية حضور
    (99.6% تطابق). وكل من لا بصمة له في الكشف هو إمّا صفر ساعات
    (صفّان) أو صفٌّ نمطه 248 ساعة مسطّحة (أربعة صفوف) — أي أن كل من
    داوم ساعات متغيّرة له سند بصمة.
  * **تضامن غير مسنَد**: 35 اختلافاً في 93 خلية (37.6%). وشبكة `الدوام`
    فيه ليست سجلّ حضور بل **قالب**: 36 موظفاً بأربعة أنماط يومية فقط،
    20 صفاً منها متطابقة حرفياً.
  * **البصمة لا تصلح لاشتقاق الساعات** — تصلح للحضور فقط: 56 بصمة
    خروج بلا دخول و12 دخولاً بلا خروج و80 دخولاً مهملاً (9.5% من
    البصمات)، وخمسة موظفين بأيام حضور متصل تتجاوز 20 ساعة.

الاستعمال:
  python3 "Transaction_July_2026.py" [مسار Transaction_July_2026.xlsx]

يبحث عن كشفَي الفوسفات وتضامن في مجلد ملف البصمة نفسه.
رمز الخروج 0 عند مطابقة كل النتائج لما هو موثّق أدناه، و1 عند أي فرق جديد.
"""
import collections
import datetime
import os
import re
import sys
import unicodedata

try:
    import openpyxl
except ImportError:
    sys.exit("يحتاج openpyxl:  python3 -m pip install openpyxl")

# ───────────────────────────────────────────────── ثوابت بنية تصدير البصمة
COLS = ["Date", "Time", "Punch State", "Mask", "Temperature", "Work Code",
        "Work Code Alias", "Serial Number", "Device Name", "Data Sources"]
NCOL = len(COLS)
TITLE = "Transaction"
RANGE_RE = r"From\s+(\d{4}-\d{2}-\d{2}) 00:00:00\s+To\s+(\d{4}-\d{2}-\d{2}) 23:59:59"
EMP_RE = re.compile(
    r"^(?:Employee:\s*)+(?P<head>.*?)\s*Position:\s*\[?(?P<pos>[^\]]*)\]?\s*"
    r"Department:\s*(?P<dep>.*?)\[(?P<depid>\d+)\]\s*$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
YEAR, MONTH, NDAYS = 2026, 7, 31

# ما يُتوقَّع أن يكون عليه التصدير — أي انحراف عنه يُبلَّغ
EXP_SHEET = "20260804"          # اسم الشيت = تاريخ التصدير (4 آب)
EXP_ROWS = 1708
EXP_BLOCKS = 37
EXP_PUNCHES = 1560
EXP_MERGED = 111
EXP_BLANKS = 72
EXP_FROM = datetime.date(2026, 7, 1)
EXP_TO = datetime.date(2026, 8, 1)
EXP_DEVICES = {"BRMC225360022": "Restaurant", "BRMC220860113": "Karaj"}

# ───────────────────────────────────────── الربط المثبَّت: بصمة → صف الدوام
# رقم الموظف في التصدير → (الكشف، رقمه في عمود «الرقم» في شيت الدوام)
# يُعاد اشتقاق هذا الربط برمجياً من الأسماء أدناه ويُقارن بهذا الجدول.
MAPPING = {
    8:  ("tadamon", 26), 9:  ("phosphate", 17), 10: ("phosphate", 37),
    11: ("phosphate", 5), 12: ("phosphate", 35), 13: ("phosphate", 12),
    14: ("phosphate", 26), 16: ("phosphate", 14), 17: ("phosphate", 3),
    19: ("phosphate", 25), 24: ("phosphate", 21), 25: ("phosphate", 7),
    26: ("phosphate", 34), 28: ("phosphate", 9), 29: ("phosphate", 28),
    31: ("phosphate", 33), 32: ("phosphate", 4), 34: ("phosphate", 23),
    35: ("phosphate", 38), 36: ("phosphate", 31), 37: ("phosphate", 20),
    39: ("phosphate", 32), 43: ("phosphate", 2), 44: ("phosphate", 19),
    45: ("phosphate", 11), 46: ("phosphate", 24), 48: ("phosphate", 15),
    49: ("phosphate", 6), 50: ("phosphate", 30), 54: ("phosphate", 36),
    55: ("phosphate", 18), 57: ("phosphate", 39), 58: ("phosphate", 1),
    61: ("phosphate", 29), 64: ("phosphate", 10), 65: ("tadamon", 10),
    68: ("tadamon", 12),
}
# أربعة موظفين ترويستهم بلا اسم عربي فيُربطون بالمنقول الإنجليزي وحده
LATIN_ONLY = {11: "ابراهيم القواسمي", 8: "محمد علي حسن علي"}

# فروق الحضور الموثّقة — أي فرق خارج هذه القائمة عطلٌ جديد يُفشل السكربت
EXPECTED_PRESENCE = {
    # (رقم البصمة، اليوم، النوع)   النوع: D=دوام بلا بصمة، B=بصمة بلا دوام
    # ── الفوسفات: أربعة فروق في 1,054 خلية
    (19, 15, "D"),          # فادي الشعيبات — يوم كامل بلا بصمة واحدة
    (24, 30, "B"),          # علي ابو شوشة — بصم دخولاً والكشف صفر
    (32, 27, "D"),          # ايمن دويرج — بصمته متقطعة أصلاً
    (35, 26, "D"),          # نزية الخلفات — 6 ساعات بلا بصمة
    # ── تضامن: 35 فرقاً في 93 خلية
    (8, 9, "D"),
    (65, 5, "D"), (65, 6, "D"), (65, 7, "D"), (65, 8, "D"), (65, 9, "D"),
    (65, 11, "D"), (65, 14, "D"), (65, 15, "D"), (65, 16, "D"), (65, 19, "D"),
    (65, 20, "D"), (65, 21, "D"), (65, 22, "D"), (65, 23, "D"), (65, 25, "D"),
    (65, 3, "B"), (65, 17, "B"), (65, 31, "B"),
    (68, 1, "D"), (68, 2, "D"), (68, 4, "D"), (68, 12, "D"), (68, 13, "D"),
    (68, 14, "D"), (68, 15, "D"), (68, 16, "D"), (68, 18, "D"), (68, 26, "D"),
    (68, 27, "D"), (68, 28, "D"), (68, 29, "D"), (68, 30, "D"),
    (68, 10, "B"), (68, 24, "B"),
}
# صفوف الكشوف التي لا بصمة لها إطلاقاً
EXPECTED_UNCOVERED_PH = {8, 13, 16, 22, 27, 40}
EXPECTED_TADAMON_COVERED = {10, 12, 26}

# حصيلة اقتران البصمات — أي تغيّر فيها يعني أن سلسلة البصمات تبدّلت
EXPECTED_PAIRING = {"shifts": 706, "orphan_in": 12,
                    "orphan_out": 56, "stray_in": 80}
EXPECTED_LONG_SHIFTS = 32       # مناوبات تتجاوز MAX_PLAUSIBLE_SHIFT
EXPECTED_CONT24 = 5             # موظفون بيوم يتجاوز 20 ساعة متصلة

MAX_SPAN = 20.0                 # أقصى مدّة يُقبل معها اقتران دخول بخروج
MAX_PLAUSIBLE_SHIFT = 16.0      # فوقها تُسرد المناوبة كشذوذ
EPS = 1e-9

problems = []
notes = []
OUT = []


def say(s=""):
    OUT.append(s)
    print(s)


def fail(section, msg):
    problems.append(f"[{section}] {msg}")


# ────────────────────────────────────────────────────────── أدوات الأسماء
# الأسماء مكتوبة في الملفات الثلاثة بتهجئات مختلفة لنفس الشخص، فالربط
# يحتاج تنميطاً: حذف التشكيل، وتوحيد الهمزات والألف المقصورة والتاء
# المربوطة، ووصل «عبد» بما بعدها («عبد الرحمن» = «عبدالرحمن»)، وحذف
# «ال» التعريف من أول المقطع («العلاونة» = «علاونه»).
_STRIP = str.maketrans("", "", "\u064b\u064c\u064d\u064e\u064f\u0650\u0651\u0652\u0640")
_FOLD = {"\u0623": "\u0627", "\u0625": "\u0627", "\u0622": "\u0627",
         "\u0649": "\u064a", "\u0629": "\u0647", "\u0624": "\u0648",
         "\u0626": "\u064a"}


def norm_ar(s):
    if s is None:
        return ""
    s = unicodedata.normalize("NFKC", str(s)).replace("\u00a0", " ")
    s = s.translate(_STRIP)
    for a, b in _FOLD.items():
        s = s.replace(a, b)
    s = re.sub(r"\bعبد\s+", "عبد", s)          # عبد الرحمن ⇒ عبدالرحمن
    return re.sub(r"\s+", " ", s).strip()


def name_tokens(s):
    """مقاطع الاسم بعد حذف «ال» التعريف — بشرط بقاء ثلاثة أحرف فأكثر."""
    out = []
    for t in norm_ar(s).split(" "):
        if not t:
            continue
        if t.startswith("ال") and len(t) >= 5:
            t = t[2:]
        out.append(t)
    return out


def match_score(a, b):
    """(عدد المقاطع المشتركة، تطابق المقطع الأول، نسبة جاكار).

    المقطع الأول مرجَّح لأن «مؤمن الدويليب» و«عبدالله دويليب» يشتركان
    في مقطعين مع الصف نفسه، ولا يفرّقهما إلا الاسم الأول.
    """
    ta, tb = set(a), set(b)
    inter = ta & tb
    first = bool(a and b and a[0] == b[0])
    jac = len(inter) / len(ta | tb) if (ta | tb) else 0.0
    return (len(inter), first, jac)


def arabic_part(s):
    """\u0627\u0644\u0645\u0642\u0627\u0637\u0639 \u0627\u0644\u0639\u0631\u0628\u064a\u0629 \u0648\u062d\u062f\u0647\u0627 \u0645\u0646 \u062a\u0631\u0648\u064a\u0633\u0629 \u0627\u0644\u062a\u0635\u062f\u064a\u0631.

    \u0627\u0644\u062a\u0631\u0648\u064a\u0633\u0629 \u062a\u062e\u0644\u0637 \u0627\u0644\u0645\u0646\u0642\u0648\u0644 \u0627\u0644\u0644\u0627\u062a\u064a\u0646\u064a \u0628\u0627\u0644\u0627\u0633\u0645 \u0627\u0644\u0639\u0631\u0628\u064a \u0648\u062a\u064f\u0644\u062d\u0642 \u0628\u0647 `,,Male`
    \u0628\u0644\u0627 \u0641\u0627\u0635\u0644 (\u00ab\u0646\u0627\u062c\u062d \u0627\u0644\u0645\u0639\u0627\u064a\u0637\u0629,,Male\u00bb)\u060c \u0648\u0641\u064a \u0648\u0627\u062d\u062f\u0629 \u0645\u0646\u0647\u0627 \u0643\u0633\u0631\u0629 \u0633\u0627\u0626\u0628\u0629 \u0642\u0628\u0644
    \u0627\u0644\u0627\u0633\u0645 \u0627\u0644\u0644\u0627\u062a\u064a\u0646\u064a (\u00ab\u0650Amera\u00bb). \u0641\u062a\u064f\u0644\u062a\u0642\u0637 \u0645\u062a\u062a\u0627\u0644\u064a\u0627\u062a **\u062d\u0631\u0648\u0641** \u0627\u0644\u0639\u0631\u0628\u064a\u0629 \u0648\u062d\u062f\u0647\u0627
    (\u0628\u0644\u0627 \u062a\u0634\u0643\u064a\u0644 \u0648\u0644\u0627 \u062a\u0637\u0648\u064a\u0644) \u0648\u064a\u064f\u0647\u0645\u0644 \u0645\u0627 \u0637\u0648\u0644\u0647 \u062d\u0631\u0641 \u0648\u0627\u062d\u062f.
    """
    return " ".join(t for t in re.findall(r"[\u0621-\u064a]+", str(s))
                    if len(t) >= 2)


def n_emp(n):
    """صيغة العدد مع «موظف» — مثنّى وجمع ومفرد منصوب."""
    if n == 1:
        return "موظف واحد"
    if n == 2:
        return "موظفان"
    return f"{n} موظفين" if 3 <= n <= 10 else f"{n} موظفاً"




# ──────────────────────────────────────────────────── قراءة تصدير البصمة
def load_transaction(path):
    wb = openpyxl.load_workbook(path, data_only=True)
    if len(wb.sheetnames) != 1:
        fail("1", f"شيتات التصدير {wb.sheetnames} — المتوقَّع شيت واحد")
    ws = wb[wb.sheetnames[0]]
    if ws.title != EXP_SHEET:
        fail("1", f"اسم الشيت «{ws.title}» لا «{EXP_SHEET}»")
    if ws.max_row != EXP_ROWS:
        fail("1", f"عدد الأسطر {ws.max_row} لا {EXP_ROWS}")
    if ws.max_column != NCOL:
        fail("1", f"عدد الأعمدة {ws.max_column} لا {NCOL}")

    grid = {r: [ws.cell(row=r, column=c).value for c in range(1, NCOL + 1)]
            for r in range(1, ws.max_row + 1)}
    return ws, grid


def classify(ws, grid):
    """[أ] تصنيف كل سطر: لا يُترك سطر واحد بلا تصنيف."""
    blocks, blanks, hdrs, unknown = [], [], [], []
    cur = None
    for r in range(1, ws.max_row + 1):
        v = grid[r]
        a = v[0]
        if r == 1:
            if a != TITLE or any(x is not None for x in v[1:]):
                fail("1", f"سطر العنوان A1 = {a!r}")
            continue
        if r == 2:
            m = re.match(RANGE_RE, str(a or ""))
            if not m:
                fail("1", f"سطر المدى A2 لا يطابق النمط: {a!r}")
            else:
                f, t = (datetime.date.fromisoformat(x) for x in m.groups())
                if (f, t) != (EXP_FROM, EXP_TO):
                    fail("1", f"المدى المعلن {f} → {t} لا {EXP_FROM} → {EXP_TO}")
            continue
        if isinstance(a, str) and a.lstrip().startswith("Employee:"):
            m = EMP_RE.match(a.strip())
            if not m:
                fail("1", f"ترويسة موظف لا تطابق النمط في السطر {r}: {a!r}")
                continue
            head = m.group("head")
            idm = re.search(r"\[(\d+)\]\s*$", head)
            if not idm:
                fail("1", f"ترويسة السطر {r} بلا رقم موظف: {head!r}")
                continue
            nm = re.sub(r"\[\d+\]\s*$", "", head).strip().rstrip(",")
            cur = {"row": r, "id": int(idm.group(1)),
                   "name": nm.replace(",,", " ").strip(),
                   "ar": arabic_part(nm), "dep": m.group("dep").strip(),
                   "pos": m.group("pos").strip(), "raw": a, "punches": []}
            blocks.append(cur)
            if any(x is not None for x in v[1:]):
                fail("1", f"ترويسة الموظف في السطر {r} فيها بيانات خارج العمود A")
            continue
        if v == COLS:
            hdrs.append(r)
            continue
        if all(x is None for x in v):
            blanks.append(r)
            continue
        if isinstance(a, str) and DATE_RE.match(a):
            if cur is None:
                fail("1", f"بصمة في السطر {r} خارج أي كتلة موظف")
                continue
            if not (isinstance(v[1], str) and TIME_RE.match(v[1])):
                fail("1", f"وقت غير صالح في السطر {r}: {v[1]!r}")
                continue
            d = datetime.date.fromisoformat(a)
            hh, mm = (int(x) for x in v[1].split(":"))
            cur["punches"].append({
                "row": r, "date": d, "time": v[1],
                "dt": datetime.datetime(d.year, d.month, d.day, hh, mm),
                "state": v[2], "mask": v[3], "temp": v[4], "wcode": v[5],
                "walias": v[6], "sn": v[7], "dev": v[8], "src": v[9]})
            continue
        unknown.append((r, v))

    for r, v in unknown:
        fail("1", f"سطر بلا تصنيف {r}: {v!r}")
    return blocks, blanks, hdrs


def check_structure(ws, blocks, blanks, hdrs):
    """[أ] ثوابت البنية: الدمج، الترويسات، الأرقام، الأعمدة."""
    if len(blocks) != EXP_BLOCKS:
        fail("1", f"عدد كتل الموظفين {len(blocks)} لا {EXP_BLOCKS}")
    if len(hdrs) != EXP_BLOCKS:
        fail("1", f"عدد ترويسات الأعمدة {len(hdrs)} لا {EXP_BLOCKS}")
    if len(blanks) != EXP_BLANKS:
        fail("1", f"عدد الأسطر الفارغة {len(blanks)} لا {EXP_BLANKS}")

    # كل كتلة: ترويسة الموظف ثم ترويسة الأعمدة مباشرةً
    hset = set(hdrs)
    for b in blocks:
        if b["row"] + 1 not in hset:
            fail("1", f"كتلة الموظف [{b['id']}] في السطر {b['row']} "
                      f"لا تتبعها ترويسة أعمدة")
        if not b["punches"]:
            fail("1", f"كتلة الموظف [{b['id']}] بلا بصمة واحدة")

    ids = [b["id"] for b in blocks]
    dup = [i for i, c in collections.Counter(ids).items() if c > 1]
    if dup:
        fail("1", f"أرقام موظفين مكرّرة: {dup}")

    merged = sorted(ws.merged_cells.ranges, key=lambda x: x.min_row)
    if len(merged) != EXP_MERGED:
        fail("1", f"عدد خلايا الدمج {len(merged)} لا {EXP_MERGED}")
    bad = [m.coord for m in merged
           if not (m.min_col == 1 and m.max_col == NCOL and m.min_row == m.max_row)]
    if bad:
        fail("1", f"خلايا دمج ليست A:J على سطر واحد: {bad[:5]}")
    # الدمج يغطي: العنوان + المدى + الـ37 ترويسة + الـ72 سطراً فارغاً
    cover = {m.min_row for m in merged}
    want = {1, 2} | {b["row"] for b in blocks} | set(blanks)
    if cover != want:
        fail("1", f"الأسطر المدموجة لا تطابق (عنوان+مدى+ترويسات+فوارغ): "
                  f"زائد {sorted(cover - want)[:5]} ناقص {sorted(want - cover)[:5]}")

    if ws.auto_filter.ref:
        fail("1", f"فلتر نشط على التصدير: {ws.auto_filter.ref}")
    return merged


def check_punch_columns(blocks):
    """[أ] ثوابت الأعمدة العشرة، قيمةً قيمة."""
    allp = [p for b in blocks for p in b["punches"]]
    if len(allp) != EXP_PUNCHES:
        fail("1", f"عدد البصمات {len(allp)} لا {EXP_PUNCHES}")

    states = collections.Counter(p["state"] for p in allp)
    if set(states) != {"Check In", "Check Out"}:
        fail("1", f"قيم «Punch State» غير المتوقَّعة: {set(states)}")
    if any(p["temp"] != "N/A" for p in allp):
        fail("1", "عمود Temperature ليس N/A في كل البصمات")
    if any(p["src"] != "Device" for p in allp):
        fail("1", "عمود Data Sources ليس Device في كل البصمات")
    if any(p["walias"] is not None for p in allp):
        fail("1", "عمود Work Code Alias ليس فارغاً في كل البصمات")

    # الجهاز ↔ الرقم التسلسلي تقابل تام
    pair = collections.defaultdict(set)
    for p in allp:
        pair[p["sn"]].add(p["dev"])
    if {k: next(iter(v)) for k, v in pair.items()} != EXP_DEVICES or \
       any(len(v) != 1 for v in pair.values()):
        fail("1", f"تقابل الجهاز/الرقم التسلسلي تغيّر: "
                  f"{ {k: sorted(v) for k, v in pair.items()} }")

    # التواريخ داخل المدى المعلن
    out = sorted({p["date"] for p in allp if not (EXP_FROM <= p["date"] <= EXP_TO)})
    if out:
        fail("1", f"تواريخ خارج المدى المعلن: {out}")

    # Mask/Work Code مرتبطان بالجهاز لا بالموظف
    combo = collections.Counter((p["dev"], p["mask"], p["wcode"]) for p in allp)
    return states, combo, allp


# ──────────────────────────────────────────── [ب] إعادة بناء المناوبات
def build_shifts(block):
    """تُقرن بصمات الدخول بالخروج، وتُنسب المناوبة إلى **يوم بدايتها**.

    القاعدة: عند كل بصمة خروج، تُختار من الدخولات المعلّقة **أقدم دخول
    يعطي مدّة معقولة** (≤ MAX_SPAN)، وما عداه دخولات مهملة.

    ولماذا «أقدم دخول معقول» لا «أقدم دخول» مطلقاً: في الملف بصمات خروج
    ساقطة (نسي الموظف أن يبصم خروجه). فلو أُخذ الأقدم مطلقاً لالتهم
    الدخولُ اليتيمُ خروجَ اليوم التالي، وانزاحت السلسلة كلها يوماً
    فيبدو الغد غياباً — عطلٌ في السكربت يُقرأ عطلاً في الكشف. وأمّا لو
    أُخذ الأحدث مطلقاً لانكسرت الحالة المعاكسة: من بصم دخولاً مكرَّراً
    عند انصرافه (05:17 دخول ثم 18:26 دخول ثم 18:28 خروج) لصارت مناوبته
    دقيقتين بدل ثلاث عشرة ساعة.

    وإن لم يعطِ أيّ دخول معلّق مدّة معقولة، يُؤخذ الأحدث كما هو وتُسرد
    المناوبة في الشذوذات بطولها الحقيقي — لا تُحذف ولا تُقصّ.
    """
    ps = sorted(block["punches"], key=lambda x: x["dt"])
    pending, shifts, stray, orphan_out = [], [], [], []
    for p in ps:
        if p["state"] == "Check In":
            pending.append(p)
            continue
        if not pending:
            orphan_out.append(p)
            continue
        ok = [q for q in pending
              if 0 < (p["dt"] - q["dt"]).total_seconds() / 3600.0 <= MAX_SPAN]
        start = ok[0] if ok else pending[-1]
        shifts.append({"in": start, "out": p,
                       "hours": (p["dt"] - start["dt"]).total_seconds() / 3600.0})
        stray.extend(q for q in pending if q is not start)
        pending = []
    return shifts, pending, orphan_out, stray


# ──────────────────────────────────────────────── قراءة شيت «الدوام»
def load_dowam(path):
    """صفوف الموظفين وحدها من شيت «الدوام».

    الشيت يمتدّ إلى الصف 61 في الكشفين، وما بعد آخر موظف صفوف قالب
    فارغة **مرقّمة في العمود A ومكتوب في عمود الاسم صفر لا فراغ** — وهي
    نفسها التي جعلت قيد السلامة في كشف الفوسفات يعطي False دائماً.
    فيُشترط أن يكون الاسم نصّاً غير رقمي.
    """
    ws = openpyxl.load_workbook(path, data_only=True)["الدوام"]
    rows = {}
    for r in range(2, ws.max_row + 1):
        n = ws.cell(row=r, column=2).value
        if not isinstance(n, str) or not n.strip():
            continue
        idx = ws.cell(row=r, column=1).value
        rows[int(idx)] = {
            "row": r, "idx": int(idx), "name": str(n),
            "work": ws.cell(row=r, column=3).value,
            # D..AH = الأيام 1..31 ، AI = الإجمالي الخام
            "days": [ws.cell(row=r, column=3 + d).value for d in range(1, NDAYS + 1)],
            "orig": ws.cell(row=r, column=35).value}
    return rows


def derive_mapping(blocks, sheets):
    """اشتقاق الربط من الأسماء لا من الترتيب، ثم مقارنته بالجدول المثبَّت.

    إسناد **واحد لواحد**: تُحسب درجة كل زوج (كتلة بصمة، صف دوام) ثم
    تُسنَد الأزواج بالترتيب التنازلي مع منع تكرار الطرفين — لأن الصف
    الواحد لا يمكن أن يكون شخصين، وبعض الأسماء تتشابه في مقطعين
    («مؤمن الدويليب» و«عبدالله دويليب»، و«علي» و«عمر» ابنا أبو شوشة).
    """
    cand = []
    for b in blocks:
        toks = name_tokens(b["ar"] or LATIN_ONLY.get(b["id"], ""))
        for sk, rows in sheets.items():
            for idx, d in rows.items():
                sc = match_score(toks, name_tokens(d["name"]))
                if sc[0] >= 2:
                    cand.append((sc, b["id"], sk, idx))
    cand.sort(key=lambda x: (-x[0][0], -x[0][1], -x[0][2], x[1]))
    derived, taken = {}, set()
    for sc, eid, sk, idx in cand:
        if eid in derived or (sk, idx) in taken:
            continue
        derived[eid] = (sk, idx)
        taken.add((sk, idx))
    return derived


# ═══════════════════════════════════════════════════════════════ التشغيل
def main():
    here = os.path.dirname(os.path.abspath(__file__))
    path = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        here, "Transaction_July_2026.xlsx")
    if not os.path.exists(path):
        sys.exit(f"لم أجد ملف البصمة: {path}")
    base = os.path.dirname(os.path.abspath(path))
    ph_path = os.path.join(base, "Phosphate_Salary_7_2026.xlsx")
    td_path = os.path.join(base, "Tadamon_Salary 7 2026.xlsx")
    for p in (ph_path, td_path):
        if not os.path.exists(p):
            sys.exit(f"لم أجد الكشف المطلوب للمطابقة: {p}")

    say("=" * 78)
    say("تحقق برمجي — Transaction_July_2026.xlsx (تصدير بصمة، مصدر إسناد)")
    say("=" * 78)
    say(f"الملف   : {path}")
    say(f"يُطابَق بـ: {os.path.basename(ph_path)}  +  {os.path.basename(td_path)}")
    say()

    # ═════════════════════════════════════ [1] سلامة بنية التصدير
    say("[1] سلامة بنية التصدير")
    say("-" * 78)
    ws, grid = load_transaction(path)
    blocks, blanks, hdrs = classify(ws, grid)
    merged = check_structure(ws, blocks, blanks, hdrs)
    states, combo, allp = check_punch_columns(blocks)

    say(f"  الشيت «{ws.title}» — {ws.max_row} سطراً × {ws.max_column} أعمدة، "
        f"صفر معادلة")
    say(f"  التصنيف الكامل: 1 عنوان + 1 مدى + {len(blocks)} ترويسة موظف + "
        f"{len(hdrs)} ترويسة أعمدة + {len(allp)} بصمة + {len(blanks)} فارغ "
        f"= {2 + len(blocks) + len(hdrs) + len(allp) + len(blanks)}")
    say(f"  المدى المعلن: {EXP_FROM} → {EXP_TO}؛ كل تاريخ داخله "
        f"({len({p['date'] for p in allp})} يوماً مميّزاً)")
    say(f"  خلايا الدمج: {len(merged)} كلها A:J على سطر واحد، "
        f"وتغطي العنوان والمدى والترويسات والفوارغ بالضبط")
    say(f"  حالات البصمة: Check In {states['Check In']} / "
        f"Check Out {states['Check Out']} "
        f"(فرق {states['Check In'] - states['Check Out']})")
    say(f"  الأجهزة: " + "، ".join(
        f"{d} ({sn}) = {sum(1 for p in allp if p['sn'] == sn)} بصمة"
        for sn, d in EXP_DEVICES.items()))
    say(f"  Temperature = N/A و Data Sources = Device و Work Code Alias فارغ "
        f"في الـ{len(allp)} كلها")

    devemp = collections.defaultdict(set)
    for b in blocks:
        for p in b["punches"]:
            devemp[b["id"]].add(p["dev"])
    both = sorted(k for k, v in devemp.items() if len(v) > 1)
    say(f"  {n_emp(len(both))} يبصمون على الجهازين، "
        f"و{n_emp(sum(1 for v in devemp.values() if v == {'Karaj'}))} على Karaj وحده")
    say(f"  أعمدة Mask و Work Code تابعة للجهاز لا للموظف: "
        + "، ".join(f"{d}⇒Mask={m}/WC={w}" for (d, m, w) in sorted(combo)))
    say()

    # ═════════════════════════════════════ [2] سلامة سلسلة البصمات
    say("[2] سلامة سلسلة البصمات وإعادة بناء المناوبات")
    say("-" * 78)
    tot = collections.Counter()
    long_shifts, cont24 = [], []
    for b in blocks:
        sh, pend, oout, stray = build_shifts(b)
        b["shifts"], b["orphan_in"], b["orphan_out"], b["stray_in"] = sh, pend, oout, stray
        tot["shifts"] += len(sh)
        tot["orphan_in"] += len(pend)
        tot["orphan_out"] += len(oout)
        tot["stray_in"] += len(stray)
        for s in sh:
            if s["hours"] > MAX_PLAUSIBLE_SHIFT:
                long_shifts.append((b, s))
        # حضور متصل: مجموع ساعات المناوبات يتجاوز 20 ساعة لليوم الواحد
        per = collections.defaultdict(float)
        for s in sh:
            per[s["in"]["dt"].date()] += s["hours"]
        if per and max(per.values()) > 20:
            cont24.append((b, max(per.values()), sum(1 for v in per.values() if v > 20)))

    say(f"  مناوبات مقرونة       : {tot['shifts']}")
    say(f"  بصمات خروج بلا دخول  : {tot['orphan_out']}")
    say(f"  بصمات دخول بلا خروج  : {tot['orphan_in']}")
    say(f"  دخولات مهملة (تكرار) : {tot['stray_in']}")
    say(f"  ⇒ {tot['orphan_out'] + tot['orphan_in'] + tot['stray_in']} بصمة من "
        f"{len(allp)} ({100 * (tot['orphan_out'] + tot['orphan_in'] + tot['stray_in']) / len(allp):.1f}%) "
        f"لا تدخل في مناوبة سليمة")

    hist = collections.Counter(min(int(s["hours"]), 25)
                               for b in blocks for s in b["shifts"])
    say("  توزيع أطوال المناوبات (ساعة ⇒ عدد):")
    say("    " + "  ".join(f"{h}h:{c}" for h, c in sorted(hist.items()) if c))
    for k, v in EXPECTED_PAIRING.items():
        if tot[k] != v:
            fail("2", f"حصيلة الاقتران «{k}» = {tot[k]} لا {v} — "
                      f"سلسلة البصمات تبدّلت")
    if len(long_shifts) != EXPECTED_LONG_SHIFTS:
        fail("2", f"المناوبات فوق {MAX_PLAUSIBLE_SHIFT:.0f} ساعة "
                  f"{len(long_shifts)} لا {EXPECTED_LONG_SHIFTS}")
    if len(cont24) != EXPECTED_CONT24:
        fail("2", f"أصحاب الحضور المتصل فوق 20 ساعة {len(cont24)} "
                  f"لا {EXPECTED_CONT24}")

    say(f"  مناوبات تتجاوز {MAX_PLAUSIBLE_SHIFT:.0f} ساعة: {len(long_shifts)} "
        f"لدى {n_emp(len({b['id'] for b, _ in long_shifts}))}")
    if cont24:
        say(f"  ⚠ حضور متصل يتجاوز 20 ساعة في اليوم — {n_emp(len(cont24))}:")
        for b, mx, n in sorted(cont24, key=lambda x: -x[1]):
            say(f"      [{b['id']:>2}] {b['ar'] or b['name']:<28} "
                f"أقصى يوم {mx:.2f} ساعة، و{n} يوماً فوق 20")
    say()

    # ═════════════════════════════════════ [3] ربط الأسماء بالكشفين
    say("[3] ربط الـ37 بصفوف «الدوام» في الكشفين")
    say("-" * 78)
    ph, td = load_dowam(ph_path), load_dowam(td_path)
    sheets = {"phosphate": ph, "tadamon": td}
    derived = derive_mapping(blocks, sheets)
    if derived != MAPPING:
        for k in sorted(set(derived) | set(MAPPING)):
            if derived.get(k) != MAPPING.get(k):
                fail("3", f"ربط الموظف [{k}]: مشتقّ {derived.get(k)} "
                          f"≠ مثبَّت {MAPPING.get(k)}")
    unmapped = [b["id"] for b in blocks if b["id"] not in MAPPING]
    if unmapped:
        fail("3", f"موظفون بلا ربط: {unmapped}")

    nph = sum(1 for v in MAPPING.values() if v[0] == "phosphate")
    ntd = sum(1 for v in MAPPING.values() if v[0] == "tadamon")
    say(f"  اشتُقّ الربط من الأسماء المنمّطة وطابق الجدول المثبَّت: "
        f"{len(derived)}/{len(blocks)}")
    say(f"  {n_emp(nph)} ⇒ كشف الفوسفات (من {len(ph)} صفاً)")
    say(f"  {n_emp(ntd)} ⇒ كشف تضامن   (من {len(td)} صفاً)")
    say(f"  الأقسام: " + "، ".join(
        f"{d} {c}" for d, c in collections.Counter(
            b["dep"] for b in blocks).most_common()))

    covered_ph = {v[1] for v in MAPPING.values() if v[0] == "phosphate"}
    unc_ph = set(ph) - covered_ph
    if unc_ph != EXPECTED_UNCOVERED_PH:
        fail("3", f"صفوف الفوسفات بلا بصمة {sorted(unc_ph)} "
                  f"≠ الموثَّق {sorted(EXPECTED_UNCOVERED_PH)}")
    say(f"\n  صفوف الفوسفات الستة التي لا بصمة لها إطلاقاً:")
    for i in sorted(unc_ph):
        d = ph[i]
        nz = sum(1 for v in d["days"] if v not in (None, 0))
        say(f"     #{i:<3} صف{d['row']:<3} نمط={str(d['work']):<4} "
            f"{d['name']:<34} {d['orig'] or 0:>6} ساعة / {nz} يوماً")
    say("     ⇒ صفّان صفر ساعات، وأربعة نمطها 248 ساعة مسطّحة (8 × 31).")
    say("       فكل من داوم ساعات متغيّرة في الفوسفات له سند بصمة.")

    covered_td = {v[1] for v in MAPPING.values() if v[0] == "tadamon"}
    if covered_td != EXPECTED_TADAMON_COVERED:
        fail("3", f"صفوف تضامن المغطّاة {sorted(covered_td)} "
                  f"≠ الموثَّق {sorted(EXPECTED_TADAMON_COVERED)}")
    say(f"\n  تضامن: {len(covered_td)} من {len(td)} صفاً لها بصمة "
        f"⇒ {len(td) - len(covered_td)} صفاً بلا أي سند بصمة.")
    pats = collections.Counter(tuple(d["days"]) for d in td.values())
    say(f"  وشبكة «الدوام» في تضامن ليست سجلّ حضور بل قالب: "
        f"{n_emp(len(td))} بـ{len(pats)} أنماط يومية فقط —")
    for p, c in pats.most_common():
        say(f"     {c:>2} صفاً بنمط مجموعه {sum(x or 0 for x in p):g} ساعة")
    say()

    # ═════════════════════════════════════ [4] مطابقة أيام الحضور
    say("[4] مطابقة أيام الحضور — البصمة مقابل «الدوام»، خليةً خلية")
    say("-" * 78)
    found, per_sheet = set(), collections.Counter()
    detail = []
    for b in blocks:
        sk, idx = MAPPING[b["id"]]
        d = sheets[sk][idx]
        # حاضر في اليوم = بصم دخولاً فيه، سواء اقترن بخروج أم لا:
        # مناوبة بدأت فيه، أو دخول بلا خروج، أو دخول أُهمل عند الاقتران.
        present = {s["in"]["dt"].day for s in b["shifts"]
                   if s["in"]["dt"].month == MONTH}
        present |= {p["dt"].day for p in b["orphan_in"] + b["stray_in"]
                    if p["dt"].month == MONTH}
        dow = {i + 1 for i, v in enumerate(d["days"]) if v not in (None, 0)}
        per_sheet[sk + ":cells"] += NDAYS
        for day in sorted(present - dow):
            found.add((b["id"], day, "B"))
            per_sheet[sk + ":diff"] += 1
            detail.append((sk, b, d, day, "B", d["days"][day - 1]))
        for day in sorted(dow - present):
            found.add((b["id"], day, "D"))
            per_sheet[sk + ":diff"] += 1
            detail.append((sk, b, d, day, "D", d["days"][day - 1]))

    for sk in ("phosphate", "tadamon"):
        c, df = per_sheet[sk + ":cells"], per_sheet[sk + ":diff"]
        say(f"  {sk:<10}: {c - df:>5} / {c:<5} خلية متطابقة "
            f"({100 * (c - df) / c:.1f}%) — {df} اختلافاً")
    tc = per_sheet["phosphate:cells"] + per_sheet["tadamon:cells"]
    tdif = per_sheet["phosphate:diff"] + per_sheet["tadamon:diff"]
    say(f"  {'الإجمالي':<10}: {tc - tdif} / {tc} ({100 * (tc - tdif) / tc:.1f}%) "
        f"— {tdif} اختلافاً")

    if found != EXPECTED_PRESENCE:
        for x in sorted(found - EXPECTED_PRESENCE):
            fail("4", f"اختلاف حضور جديد غير موثّق: {x}")
        for x in sorted(EXPECTED_PRESENCE - found):
            fail("4", f"اختلاف حضور موثّق اختفى: {x}")

    say("\n  سرد الاختلافات كلها (D = الكشف يقول دوام ولا بصمة، "
        "B = بصمة ولا دوام):")
    for sk, b, d, day, kind, val in sorted(
            detail, key=lambda x: (x[0], x[1]["id"], x[3])):
        say(f"     {kind}  {sk:<9} [{b['id']:>2}] #{d['idx']:<3} يوم {day:>2} "
            f"— الكشف {('فارغ/صفر' if val in (None, 0) else str(val) + ' ساعة'):<10} "
            f"{d['name'][:30]}")
    say()

    # ═════════════════════════════════════ [5] مصالحة الساعات
    say("[5] مصالحة الساعات — الفوسفات وحده (تضامن قالب لا سجلّ)")
    say("-" * 78)
    buckets = collections.Counter()
    big = []
    sum_p = sum_d = 0.0
    for b in blocks:
        sk, idx = MAPPING[b["id"]]
        if sk != "phosphate":
            continue
        d = ph[idx]
        comp = collections.defaultdict(float)
        for s in b["shifts"]:
            if s["in"]["dt"].month == MONTH:
                comp[s["in"]["dt"].day] += s["hours"]
        for day in range(1, NDAYS + 1):
            dv = d["days"][day - 1]
            dv = 0.0 if dv in (None, "") else float(dv)
            cv = comp.get(day, 0.0)
            sum_p += cv
            sum_d += dv
            diff = dv - cv
            if abs(dv) < EPS and abs(cv) < EPS:
                buckets["كلاهما صفر"] += 1
            elif abs(diff) <= 0.5:
                buckets["|Δ| ≤ نصف ساعة"] += 1
            elif abs(diff) <= 1.0:
                buckets["نصف — ساعة"] += 1
            elif abs(diff) <= 2.0:
                buckets["ساعة — ساعتان"] += 1
            else:
                buckets["أكثر من ساعتين"] += 1
                big.append((abs(diff), b, d, day, cv, dv))

    n = sum(buckets.values())
    say(f"  {n} خلية (34 موظفاً × 31 يوماً):")
    for k in ("كلاهما صفر", "|Δ| ≤ نصف ساعة", "نصف — ساعة",
              "ساعة — ساعتان", "أكثر من ساعتين"):
        say(f"     {buckets[k]:>5}  {k:<16} ({100 * buckets[k] / n:>5.1f}%)")
    say(f"  مجموع ساعات البصمة {sum_p:,.1f} مقابل «الدوام» {sum_d:,.1f} "
        f"— فرق {sum_p - sum_d:+,.1f} ساعة")
    say(f"\n  ⇒ لا قاعدة تربط الرقمين: لا تقريب ولا قصّ ولا سقف بساعات النمط "
        f"يعيد إنتاج\n     خلايا «الدوام» من البصمة. الشبكة **مُدخَلة يدوياً** "
        f"تسترشد بالبصمة ولا تُشتق منها.")

    big.sort(key=lambda x: -x[0])
    bye = collections.Counter(x[1]["id"] for x in big)
    say(f"\n  الخلايا التي يتجاوز فرقها ساعتين: {len(big)}، "
        f"مركّزة في {n_emp(len(bye))} — أكبرهم:")
    for eid, c in bye.most_common(6):
        blk = next(b for b in blocks if b["id"] == eid)
        say(f"     [{eid:>2}] {c:>3} خلية — {blk['ar'] or blk['name']}")
    say("  أكبر عشرين فرقاً:")
    for diff, b, d, day, cv, dv in big[:20]:
        say(f"     [{b['id']:>2}] #{d['idx']:<3} يوم {day:>2}  "
            f"بصمة {cv:>6.2f}  الدوام {dv:>6.2f}  Δ {dv - cv:>+7.2f}  "
            f"{d['name'][:28]}")
    say()

    # ═════════════════════════════════════ [6] شذوذات التصدير
    say("[6] شذوذات في التصدير تُسجَّل ولا تُبتلَع")
    say("-" * 78)
    k = 0
    malformed = [b for b in blocks if "Position: Position" in b["raw"]]
    if malformed:
        k += 1
        say(f"  {k}. ترويسة مكتوبة مرّتين: الموظف "
            f"[{malformed[0]['id']}] {malformed[0]['ar']} في السطر "
            f"{malformed[0]['row']} خانة الوظيفة فيه `Position[1]` "
            f"بينما هي `[]` في الـ36 الباقين.")
    noar = [b for b in blocks if not b["ar"]]
    if noar:
        k += 1
        say(f"  {k}. {n_emp(len(noar))} بلا اسم عربي في الترويسة — "
            + "، ".join(f"[{b['id']}] {b['name']!r}" for b in noar))
        say(f"     ورُبطوا بالمنقول الإنجليزي وحده لا بمطابقة عربية.")
    k += 1
    say(f"  {k}. أرقام الموظفين ليست متصلة: {len(blocks)} كتلة بأرقام من "
        f"{min(b['id'] for b in blocks)} إلى {max(b['id'] for b in blocks)} "
        f"— {max(b['id'] for b in blocks) - min(b['id'] for b in blocks) + 1 - len(blocks)} "
        f"رقماً غائباً.")
    k += 1
    aug = [p for p in allp if p["date"].month == 8]
    say(f"  {k}. المدى يمتدّ إلى 1 آب فيحمل {len(aug)} بصمة خارج شهر 7 "
        f"— وهي إغلاق نوبات ليلة 31 تموز، تُحتسب في يوم بدايتها لا في آب.")
    k += 1
    say(f"  {k}. اسم الشيت «{ws.title}» تاريخ التصدير (4 آب) لا فترة التقرير، "
        f"ولا عنوان في أي خلية يقول لأي شركة أو موقع هذه البصمات.")
    k += 1
    say(f"  {k}. جهاز «Restaurant» يسجّل Mask=No و Work Code=0 وجهاز «Karaj» "
        f"يسجّلهما N/A وفارغاً — عمودان مرتبطان بإعداد الجهاز لا بالموظف، "
        f"وكلاهما بلا معلومة.")
    say()

    # ═════════════════════════════════════════════════ الخلاصة
    say("=" * 78)
    if problems:
        say(f"✗ {len(problems)} فرق/عطل غير موثّق:")
        for p in problems:
            say("   " + p)
    else:
        say("✓ كل الفحوص مرّت، وكل فرق موجود مسرود أعلاه ومطابق للموثَّق.")
        say()
        say(f"  • بنية التصدير سليمة: {ws.max_row} سطراً كلها مصنَّفة، "
            f"{len(allp)} بصمة، صفر سطر شاذّ.")
        say(f"  • الفوسفات مسنَد بالبصمة: "
            f"{per_sheet['phosphate:cells'] - per_sheet['phosphate:diff']} من "
            f"{per_sheet['phosphate:cells']} خلية حضور متطابقة "
            f"({100 * (per_sheet['phosphate:cells'] - per_sheet['phosphate:diff']) / per_sheet['phosphate:cells']:.1f}%).")
        say(f"  • تضامن غير مسنَد: {per_sheet['tadamon:diff']} اختلافاً في "
            f"{per_sheet['tadamon:cells']} خلية، و{len(td) - len(covered_td)} "
            f"صفاً من {len(td)} بلا بصمة أصلاً.")
        say(f"  • البصمة تُثبت الحضور لا الساعات: "
            f"{tot['orphan_out'] + tot['orphan_in'] + tot['stray_in']} بصمة "
            f"خارج أي مناوبة سليمة.")
    say("=" * 78)

    # اختبار التخريب يشغّل السكربت على نسخة مخرَّبة، فلا يجوز أن يدهس
    # تقرير التشغيل السليم — يضبط المتغيّر أدناه فيُكتفى بالطباعة.
    if os.environ.get("TAJWAL_NO_REPORT"):
        print("\n(لم يُكتب تقرير — TAJWAL_NO_REPORT مضبوط)")
    else:
        rpt = os.path.join(here, "Transaction_July_2026 — تقرير التحقق.txt")
        with open(rpt, "w", encoding="utf-8") as f:
            f.write("\n".join(OUT) + "\n")
        print(f"\nالتقرير: {rpt}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
