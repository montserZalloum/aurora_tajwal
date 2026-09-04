#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
سكربت التحقق من ملف البصمة الثاني: FILO_20260815-101013.xls
============================================================
سابع سكربت في سلسلة «سكربت لكل شيت»، وأول ما يخرج عن ملفات شهر 7:
تصدير «أول دخول / آخر خروج» من جهاز العميل في عطارات، بتاريخ 15 آب
2026 الساعة 10:10. وهو الوحيد بين مسارات الإدخال الستة الذي **لا سند
مستقلاً له إطلاقاً** — لا كشف رواتب يغطّي يوميه، ولا ورقة موقّعة،
ولا تصدير ثانٍ يقابله. وهذا بعينه ما تسمّيه PRD المخاطرة R11، وما
يوجد هذا الملف لإغلاقه.

فالسؤال هنا ليس «هل الملف صحيح؟» — لا معادلة فيه ولا خلية محسوبة —
بل **«ماذا يمكن أن يُقال عن 213 سطراً كلها مقطوعة الطرف؟»**. لأن هذا
هو عطل الملف الأصلي: 212 سطراً من 213 أحادي الجانب (دخول بلا خروج أو
خروج بلا دخول)، وقارئٌ ساذج يقرأ كل سطر يوماً كاملاً فيصنع من 213
سطراً 213 يوم عمل، وقارئٌ حَذِرٌ يُسقط الأحادي كلَّه فيصنع منها يوماً
واحداً. والصواب بينهما ويُثبَت لا يُفترض.

فالتحقق ثلاث سيقان:

  [أ] سلامة التصدير نفسه: الشيت واحد اسمه `First In Last Out`، و213
      سطر بيانات × 10 أعمدة، وترويسة الأعمدة تُفحص كلمةً كلمة، وكل
      سطر يُصنَّف (دخول فقط / خروج فقط / الوجهان)، ولا يُترك سطر بلا
      تصنيف. وتُفحص أشكال البطاقات ورموز الأقسام وصيغ الساعات
      واتّساق اسم اليوم مع تاريخه، قيمةً قيمة.

  [ب] إعادة بناء المناوبات الليلية: **سطر خروجٍ في اليوم D يُقرَن
      بسطر دخولٍ في D−1 لنفس البطاقة إن كان وقت الدخول متأخراً عن
      وقت الخروج** — أي أن المناوبة عبرت منتصف الليل. والمناوبة
      تُنسب إلى **يوم بدايتها** (BR-5). وما لم يُقرَن يُسرد صراحةً،
      ولا يُحذف: 84 خروجاً في 14 آب دخولُه في 13 آب خارج نطاق
      التصدير، و97 دخولاً في 15 آب خروجُه بعد لحظة التصدير (10:10).

  [ج] ما يُثبته الملف وما لا يُثبته: أن سطراً أحادي الجانب **ليس
      غياباً ولا يوم عمل** بل بصمةٌ نصفها خارج نافذة التصدير، وأن
      الوحيد ذا الوجهين ليس مناوبةً بل ضجيجٌ (TEJ465: 16:51 → 16:52،
      دقيقة واحدة). ومخرَجه JSON هو ما يجب أن يُعيد إنتاجه المستورد
      بالـTypeScript زوجاً بزوج (`api/test/fixtures/corpus/filo-aug.json`).

الاستعمال:
  .venv/bin/python verification-scripts/08-filo/filo_20260815.py \
      [مسار FILO_20260815-101013.xls] [--json <مسار الإخراج>]

يحتاج `xlrd` وحده (الملف BIFF لا XLSX، فلا يقرأه openpyxl):
  python3 -m venv .venv && .venv/bin/pip install xlrd

رمز الخروج 0 عند مطابقة كل النتائج لما هو موثّق أدناه، و1 عند أي فرق.
"""
import argparse
import collections
import datetime
import hashlib
import json
import os
import re
import sys

try:
    import xlrd
except ImportError:
    sys.exit("يحتاج xlrd:  python3 -m venv .venv && .venv/bin/pip install xlrd")

# ─────────────────────────────────────────────── ثوابت بنية التصدير
SHEET = "First In Last Out"
HEADER = ["Employee ID", "First Name", "Last Name", "Department Code",
          "Department", "Date", "Weekday", "First Check In",
          "Last Check Out", "Total Time"]
NCOL = len(HEADER)

EXP_SHA256 = "0a77f8ef5226724233f7a4ab032add3d33f6b510d48abee254e933357fb71eb9"
EXP_ROWS = 213                  # صفوف البيانات، دون الترويسة
EXP_BADGES = 120
EXP_DATES = ["2026-08-14", "2026-08-15"]
EXP_WEEKDAY = {"2026-08-14": "Friday", "2026-08-15": "Saturday"}
EXP_ROWS_PER_DATE = {"2026-08-14": 100, "2026-08-15": 113}

# الأعداد التي يقوم عليها كل ما بعدها — تحليل §8.2 وgate.md §2 (C4)
EXP_IN_ONLY = 112
EXP_OUT_ONLY = 100
EXP_BOTH = 1
EXP_NOISE = ("TEJ465", "2026-08-14", "16:51", "16:52")   # C2

# إعادة البناء الليلي
EXP_NIGHT_PAIRS = 15
EXP_SAME_DAY_PAIRS = 1
EXP_ORPHAN_OUT = 85             # خروج بلا دخول يسبقه داخل التصدير
EXP_UNPAIRED_IN = 97            # دخول بلا خروج يليه داخل التصدير
EXP_TB140 = ("TB140", "2026-08-14", "19:34", "2026-08-15", "07:51")

# الأقسام كما كتبها جهاز العميل — نصٌّ حرفيّ، **بيّنةٌ لا حُكم** (INV-8)
EXP_DEPARTMENTS = {
    "122": "Contractors - TOPKEY - ITI - Boiler & Aux",
    "125": "ITI Contractors - MH Maintenance",
    "127": "Contractors - Tejwal Housekeeping",
    "130": "Contractors - ITI - SRIP - Boiler & Aux",
    "133": "Contractors - Gas - TEJ",
    "147": "BMD-HESSB Running Maintenance",
}
EXP_DEPT_ROWS = {
    "Contractors - Tejwal Housekeeping": 144,
    "ITI Contractors - MH Maintenance": 54,
    "BMD-HESSB Running Maintenance": 7,
    "Contractors - Gas - TEJ": 5,
    "Contractors - ITI - SRIP - Boiler & Aux": 2,
    "Contractors - TOPKEY - ITI - Boiler & Aux": 1,
}
EXP_BADGE_SHAPES = {"TEJ###": 147, "TB###": 66}
# ثمانية أسطر وحدها تملأ عمود «Last Name»، والباقي يضع الاسم كاملاً في
# «First Name». وهذا يخصّ خمس بطاقات لا ثماني: ثلاث منها بسطرين.
EXP_LASTNAME_ROWS = 8
EXP_LASTNAME_BADGES = 5

TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
BADGE_RE = re.compile(r"^(TEJ|TB)(\d{3})$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

problems = []
OUT = []


def say(s=""):
    OUT.append(s)
    print(s)


def fail(section, msg):
    problems.append(f"[{section}] {msg}")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def minutes(hhmm):
    """«19:34» → 1174. يُستعمل للمقارنة الساعيّة وحدها، لا للمدّة."""
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


# ═══════════════════════════════════════════════ [أ] قراءة التصدير
def load(path):
    """يقرأ الشيت الوحيد ويعيد صفوفه نصّاً كما كتبها الجهاز.

    كل خلية تُقرأ نصّاً ثم تُقلَّم: الجهاز يكتب التاريخ والوقت نصّاً
    لا رقماً تسلسلياً (نوع الخلية 1 = text في كل عمود إلا الفارغة)،
    فلا تحويل ولا تخمين — وأيّ خروج عن ذلك عطلٌ يُبلَّغ لا يُصلَح.
    """
    book = xlrd.open_workbook(path)
    if book.sheet_names() != [SHEET]:
        fail("أ", f"أسماء الشيتات {book.sheet_names()} والمتوقَّع ['{SHEET}']")
    sh = book.sheet_by_name(SHEET)
    if sh.ncols != NCOL:
        fail("أ", f"عدد الأعمدة {sh.ncols} والمتوقَّع {NCOL}")
    head = [str(sh.cell_value(0, c)).strip() for c in range(sh.ncols)]
    if head != HEADER:
        fail("أ", f"ترويسة الأعمدة {head}")
    rows = []
    for r in range(1, sh.nrows):
        v = [str(sh.cell_value(r, c)).strip() for c in range(sh.ncols)]
        rows.append({
            "row": r + 1, "badge": v[0], "first_name": v[1], "last_name": v[2],
            "dept_code": v[3], "dept": v[4], "date": v[5], "weekday": v[6],
            "in": v[7], "out": v[8], "total": v[9],
        })
    return sh, rows


def check_structure(sh, rows):
    """السيقة [أ]: كل صف مصنَّف، وكل عمود مفحوص قيمةً قيمة."""
    if len(rows) != EXP_ROWS:
        fail("أ", f"صفوف البيانات {len(rows)} والمتوقَّع {EXP_ROWS}")

    sides = collections.Counter()
    for x in rows:
        has_in, has_out = bool(x["in"]), bool(x["out"])
        x["side"] = ("both" if has_in and has_out else
                     "in" if has_in else "out" if has_out else "neither")
        sides[x["side"]] += 1
        if x["side"] == "neither":
            fail("أ", f"صف {x['row']} بلا دخول ولا خروج: {x['badge']} {x['date']}")
        for col in ("in", "out"):
            if x[col] and not TIME_RE.match(x[col]):
                fail("أ", f"صف {x['row']} وقت غير صالح في {col}: {x[col]!r}")
        if not DATE_RE.match(x["date"]):
            fail("أ", f"صف {x['row']} تاريخ غير صالح: {x['date']!r}")
        elif EXP_WEEKDAY.get(x["date"]) != x["weekday"]:
            fail("أ", f"صف {x['row']} اسم اليوم {x['weekday']} لا يوافق {x['date']}")
        if not BADGE_RE.match(x["badge"]):
            fail("أ", f"صف {x['row']} شكل بطاقة غير معروف: {x['badge']!r}")
        if EXP_DEPARTMENTS.get(x["dept_code"]) != x["dept"]:
            fail("أ", f"صف {x['row']} رمز القسم {x['dept_code']} لا يوافق «{x['dept']}»")

    if (sides["in"], sides["out"], sides["both"]) != (EXP_IN_ONLY, EXP_OUT_ONLY, EXP_BOTH):
        fail("أ", f"توزيع الجوانب دخول-فقط {sides['in']} / خروج-فقط "
                  f"{sides['out']} / الوجهان {sides['both']} والمتوقَّع "
                  f"{EXP_IN_ONLY} / {EXP_OUT_ONLY} / {EXP_BOTH}")

    per_date = collections.Counter(x["date"] for x in rows)
    if dict(per_date) != EXP_ROWS_PER_DATE:
        fail("أ", f"توزيع الصفوف على اليومين {dict(per_date)}")
    badges = {x["badge"] for x in rows}
    if len(badges) != EXP_BADGES:
        fail("أ", f"البطاقات المميّزة {len(badges)} والمتوقَّع {EXP_BADGES}")

    shapes = collections.Counter(
        ("TEJ###" if x["badge"].startswith("TEJ") else "TB###") for x in rows)
    if dict(shapes) != EXP_BADGE_SHAPES:
        fail("أ", f"أشكال البطاقات {dict(shapes)}")
    dept_rows = collections.Counter(x["dept"] for x in rows)
    if dict(dept_rows) != EXP_DEPT_ROWS:
        fail("أ", f"توزيع الأقسام {dict(dept_rows)}")

    # عمود «Total Time» فارغ في 212 صفاً، وقيمته في الصفّ الوحيد ذي
    # الوجهين «00:00» — أي أن الجهاز نفسه لا يعتبر الدقيقة مناوبة.
    totals = collections.Counter(x["total"] for x in rows)
    if totals != collections.Counter({"": EXP_ROWS - 1, "00:00": 1}):
        fail("أ", f"عمود Total Time {dict(totals)}")

    ln_rows = [x for x in rows if x["last_name"]]
    if len(ln_rows) != EXP_LASTNAME_ROWS or len({x['badge'] for x in ln_rows}) != EXP_LASTNAME_BADGES:
        fail("أ", f"صفوف باسم عائلة {len(ln_rows)} في "
                  f"{len({x['badge'] for x in ln_rows})} بطاقة")
    return sides, dept_rows, ln_rows


# ═══════════════════════════════════ [ب] إعادة بناء المناوبات الليلية
def repair_nights(rows):
    """يُقرن خروجَ اليوم D بدخول D−1 لنفس البطاقة حين عبرت المناوبةُ الليل.

    الشرط `in_clock > out_clock` هو ما يفصل المناوبة الليلية عن يومين
    منفصلين: من دخل 19:34 وخرج 07:51 عمل ليلاً، ومن خرج 16:53 يوم
    الجمعة ودخل 07:42 يوم السبت عمل يومين نهاريّين قُطع طرفاهما.
    والاثنان يبدوان سواءً في الملف — سطرا خروجٍ ودخولٍ متجاوران — ولا
    يفرّقهما إلا هذا الشرط. وهو أيضاً ما يجعل الاقتران **قراراً
    مُعلَناً** لا استنتاجاً صامتاً: كل زوج يُسرد ببطاقته وطرفيه.

    والمناوبة تُنسب إلى يوم بدايتها (BR-5)، فليلة الجمعة إلى السبت
    يومُ عملٍ **يوم الجمعة**، وهو ما يقلب جدول العطلة الأسبوعية عند
    التسعير في المرحلة السابعة.
    """
    by_badge = collections.defaultdict(list)
    for x in rows:
        by_badge[x["badge"]].append(x)

    pairs, used = [], set()
    for badge in sorted(by_badge):
        rs = sorted(by_badge[badge], key=lambda x: x["date"])
        by_date = {x["date"]: x for x in rs}
        # الوجهان في سطر واحد = مناوبة يومها نفسه، تُلتقط أولاً
        for x in rs:
            if x["side"] == "both":
                pairs.append({
                    "badge": badge, "entry_date": x["date"],
                    "in_date": x["date"], "in": x["in"],
                    "out_date": x["date"], "out": x["out"],
                    "method": "filo_row",
                    "duration_seconds": (minutes(x["out"]) - minutes(x["in"])) * 60,
                    "dept": x["dept"], "dept_code": x["dept_code"],
                    "name": " ".join(p for p in (x["first_name"], x["last_name"]) if p),
                    "rows": [x["row"]],
                })
                used.add(x["row"])
        for x in rs:
            if x["row"] in used or x["side"] != "out":
                continue
            prev = (datetime.date.fromisoformat(x["date"]) -
                    datetime.timedelta(days=1)).isoformat()
            p = by_date.get(prev)
            if (p and p["side"] == "in" and p["row"] not in used
                    and minutes(p["in"]) > minutes(x["out"])):
                pairs.append({
                    "badge": badge, "entry_date": prev,
                    "in_date": prev, "in": p["in"],
                    "out_date": x["date"], "out": x["out"],
                    "method": "filo_night_repair",
                    "duration_seconds": (24 * 60 - minutes(p["in"]) + minutes(x["out"])) * 60,
                    "dept": x["dept"], "dept_code": x["dept_code"],
                    "name": " ".join(q for q in (x["first_name"], x["last_name"]) if q),
                    "rows": [p["row"], x["row"]],
                })
                used.add(x["row"])
                used.add(p["row"])

    unpaired_in = [x for x in rows if x["row"] not in used and x["side"] == "in"]
    orphan_out = [x for x in rows if x["row"] not in used and x["side"] == "out"]
    pairs.sort(key=lambda p: (p["entry_date"], p["badge"]))
    return pairs, unpaired_in, orphan_out


def check_pairing(pairs, unpaired_in, orphan_out):
    night = [p for p in pairs if p["method"] == "filo_night_repair"]
    same = [p for p in pairs if p["method"] == "filo_row"]
    if len(night) != EXP_NIGHT_PAIRS:
        fail("ب", f"المناوبات الليلية المُعاد بناؤها {len(night)} والمتوقَّع {EXP_NIGHT_PAIRS}")
    if len(same) != EXP_SAME_DAY_PAIRS:
        fail("ب", f"الأزواج ذات اليوم الواحد {len(same)} والمتوقَّع {EXP_SAME_DAY_PAIRS}")
    if len(unpaired_in) != EXP_UNPAIRED_IN:
        fail("ب", f"دخول بلا خروج {len(unpaired_in)} والمتوقَّع {EXP_UNPAIRED_IN}")
    if len(orphan_out) != EXP_ORPHAN_OUT:
        fail("ب", f"خروج بلا دخول {len(orphan_out)} والمتوقَّع {EXP_ORPHAN_OUT}")
    if 2 * len(night) + len(same) + len(unpaired_in) + len(orphan_out) != EXP_ROWS:
        fail("ب", "الصفوف المصنَّفة لا تجمع إلى 213 — سطرٌ ضاع أو حُسب مرّتين")

    tb = [p for p in night if p["badge"] == EXP_TB140[0]]
    got = (tb[0]["badge"], tb[0]["in_date"], tb[0]["in"], tb[0]["out_date"], tb[0]["out"]) if len(tb) == 1 else None
    if got != EXP_TB140:
        fail("ب", f"زوج TB140 المرجعي {got} والمتوقَّع {EXP_TB140}")
    elif tb[0]["entry_date"] != EXP_TB140[1]:
        fail("ب", f"يوم القيد لزوج TB140 {tb[0]['entry_date']} والمتوقَّع {EXP_TB140[1]}")

    noise = [p for p in same
             if (p["badge"], p["entry_date"], p["in"], p["out"]) == EXP_NOISE]
    if len(noise) != 1:
        fail("ب", f"زوج الضجيج TEJ465 غير موجود كما هو موثّق: {same}")
    elif noise[0]["duration_seconds"] != 60:
        fail("ب", f"مدّة زوج الضجيج {noise[0]['duration_seconds']} ثانية والمتوقَّع 60")
    return night, same


# ═══════════════════════════════════════════════════════ التشغيل
def main():
    ap = argparse.ArgumentParser(add_help=True)
    ap.add_argument("workbook", nargs="?")
    ap.add_argument("--json", dest="json_out")
    args = ap.parse_args()

    here = os.path.dirname(os.path.abspath(__file__))
    path = args.workbook or os.path.join(here, "FILO_20260815-101013.xls")
    if not os.path.exists(path):
        root = os.path.abspath(os.path.join(here, "..", ".."))
        path = os.path.join(root, "docs", "files-sent-from-them",
                            "FILO_20260815-101013.xls")
    if not os.path.exists(path):
        sys.exit(f"لم أجد ملف FILO: {path}")

    say("=" * 78)
    say("تحقق برمجي — FILO_20260815-101013.xls (تصدير جهاز العميل، عطارات)")
    say("=" * 78)
    digest = sha256(path)
    say(f"الملف   : {path}")
    say(f"sha256  : {digest}")
    if digest != EXP_SHA256:
        fail("أ", f"بصمة الملف تغيّرت — المتوقَّع {EXP_SHA256}")
    say()

    # ═══════════════════════════════════ [1] سلامة بنية التصدير
    say("[1] سلامة بنية التصدير")
    say("-" * 78)
    sh, rows = load(path)
    sides, dept_rows, ln_rows = check_structure(sh, rows)
    say(f"  الشيت «{SHEET}» — {sh.nrows} سطراً × {sh.ncols} أعمدة، صفر معادلة")
    say(f"  التصنيف الكامل: 1 ترويسة + {len(rows)} صف بيانات = {sh.nrows}")
    say(f"  اليومان: " + "، ".join(
        f"{d} ({EXP_WEEKDAY[d]}) = {EXP_ROWS_PER_DATE[d]} صفاً" for d in EXP_DATES))
    say(f"  البطاقات: {len({x['badge'] for x in rows})} مميّزة — "
        f"TEJ### في {EXP_BADGE_SHAPES['TEJ###']} صفاً و TB### في "
        f"{EXP_BADGE_SHAPES['TB###']}")
    say(f"  الجوانب: دخول فقط {sides['in']} / خروج فقط {sides['out']} / "
        f"الوجهان {sides['both']} — أي أن {100 * (sides['in'] + sides['out']) / len(rows):.1f}% "
        f"من الصفوف مقطوعة الطرف")
    # الرمز يُقرأ من الصفّ نفسه لا من الجدول المتوقَّع: قسمٌ لم يُعرف
    # عطلٌ سُرد أعلاه، ولا يجوز أن يُسقط التقريرَ الذي يسرده.
    say(f"  الأقسام الستّة كما كتبها الجهاز (نصٌّ حرفيّ لا حكم — INV-8):")
    code_of = {x["dept"]: x["dept_code"] for x in rows}
    for dept, n in sorted(dept_rows.items(), key=lambda kv: -kv[1]):
        say(f"     [{code_of[dept]}] {dept} = {n} صفاً")
    say(f"  عمود «Last Name» مملوء في {len(ln_rows)} صفاً فقط "
        f"({len({x['badge'] for x in ln_rows})} بطاقات)، وفي الباقي الاسم "
        f"كاملاً في «First Name» — فالتقسيم غير موثوق ويُخزَّن الاسم كما ورد")
    say()

    # ═══════════════════════════════════ [2] إعادة بناء المناوبات
    say("[2] إعادة بناء المناوبات الليلية عبر حدّ اليوم")
    say("-" * 78)
    pairs, unpaired_in, orphan_out = repair_nights(rows)
    night, same = check_pairing(pairs, unpaired_in, orphan_out)
    say(f"  القاعدة: خروجُ اليوم D يُقرَن بدخول D−1 لنفس البطاقة إذا كان "
        f"وقت الدخول > وقت الخروج")
    say(f"  {len(night)} مناوبة ليلية أُعيد بناؤها، كلها من ليلة "
        f"{EXP_DATES[0]} إلى صباح {EXP_DATES[1]}:")
    for p in night:
        say(f"     {p['badge']:<7} {p['in']} ← {p['in_date']}  →  "
            f"{p['out']} {p['out_date']}   = {p['duration_seconds'] // 3600}س "
            f"{(p['duration_seconds'] % 3600) // 60}د   يوم القيد {p['entry_date']}")
    say(f"  {len(same)} زوج ذو يوم واحد — وهو TEJ465 16:51 → 16:52، "
        f"دقيقةٌ واحدة: **ضجيج لا مناوبة** (C2)، والجهاز نفسه كتب "
        f"Total Time = 00:00")
    say(f"  الباقي بلا قرين، ولا يُحذف منه سطر:")
    say(f"     {len(orphan_out)} خروجاً بلا دخول — "
        f"{sum(1 for x in orphan_out if x['date'] == EXP_DATES[0])} منها في "
        f"{EXP_DATES[0]} ودخولُها في 13 آب خارج نطاق التصدير")
    say(f"     {len(unpaired_in)} دخولاً بلا خروج — "
        f"{sum(1 for x in unpaired_in if x['date'] == EXP_DATES[1])} منها في "
        f"{EXP_DATES[1]} وخروجُها بعد لحظة التصدير 10:10")
    say(f"  الجمع: {2 * len(night)} + {len(same)} + {len(unpaired_in)} + "
        f"{len(orphan_out)} = {2 * len(night) + len(same) + len(unpaired_in) + len(orphan_out)} "
        f"صفاً، وهو العدد كلّه")
    say()

    # ═══════════════════════════════════ [3] ما يُثبته وما لا يُثبته
    say("[3] ما يُثبته هذا الملف وما لا يُثبته")
    say("-" * 78)
    say(f"  يُثبت: {len(night)} مناوبة ليلية كاملة الطرفين، بمدّة مضبوطة "
        f"بالثانية، منسوبة إلى يوم بدايتها.")
    say(f"  لا يُثبت: أن الـ{len(unpaired_in) + len(orphan_out)} سطراً الباقية "
        f"غيابٌ ولا أنها يوم عمل. كلٌّ منها بصمةٌ نصفُها خارج نافذة "
        f"التصدير، ومكانها طابور «إجراءات تحت التحقق» "
        f"(unpaired_punch / orphan_out) لا الكشف.")
    say(f"  ولا يُثبت: أن حاملي هذه البطاقات موظفو تجوال. "
        f"نصّ القسم بيّنةٌ لا حكم: بطاقةٌ لا تُحلّ إلى شخص تُحجَر "
        f"(foreign_candidate)، وبطاقةٌ تُحلّ إلى شخص حيّ **تُحلّ دائماً** "
        f"ويُرفع تعارض نصّ القسم بنداً مستقلاً (INV-8، INV-18).")
    say(f"  ولا يُثبت شيئاً عن يومٍ آخر: نافذة التصدير 14–15 آب وحدها، "
        f"ولا كشف رواتب يغطّيها — وهذا هو R11 بعينه، وهذا السكربت "
        f"هو سنده الوحيد اليوم.")
    say()

    # ═══════════════════════════════════════════════════ الخلاصة
    say("=" * 78)
    if problems:
        say(f"✗ {len(problems)} فرق/عطل غير موثّق:")
        for p in problems:
            say("   " + p)
    else:
        say("✓ كل الفحوص مرّت، وكل فرق موجود مسرود أعلاه ومطابق للموثَّق.")
        say()
        say(f"  • بنية التصدير سليمة: {len(rows)} صفاً كلها مصنَّفة، صفر صف شاذّ.")
        say(f"  • {EXP_IN_ONLY} دخولاً فقط و{EXP_OUT_ONLY} خروجاً فقط و"
            f"{EXP_BOTH} بالوجهين — 99.5% من الصفوف مقطوعة الطرف.")
        say(f"  • {len(night)} مناوبة ليلية أُعيد بناؤها عبر حدّ اليوم، "
            f"منسوبةً إلى يوم بدايتها.")
        say(f"  • {len(unpaired_in) + len(orphan_out)} سطراً بلا قرين، "
            f"محفوظةً كلها في الطابور — صفر سطر محذوف.")
    say("=" * 78)

    payload = {
        "source": os.path.basename(path),
        "sha256": digest,
        "sheet": SHEET,
        "generated_by": "verification-scripts/08-filo/filo_20260815.py",
        "window": {"from": EXP_DATES[0], "to": EXP_DATES[-1]},
        "counts": {
            "rows": len(rows), "badges": len({x["badge"] for x in rows}),
            "in_only": sides["in"], "out_only": sides["out"], "both": sides["both"],
            "night_pairs": len(night), "same_day_pairs": len(same),
            "unpaired_in": len(unpaired_in), "orphan_out": len(orphan_out),
        },
        "departments": EXP_DEPARTMENTS,
        "rows": [{k: x[k] for k in ("row", "badge", "first_name", "last_name",
                                    "dept_code", "dept", "date", "weekday",
                                    "in", "out", "total", "side")} for x in rows],
        "pairs": pairs,
        "unpaired_in": [{"row": x["row"], "badge": x["badge"], "date": x["date"],
                         "in": x["in"]} for x in unpaired_in],
        "orphan_out": [{"row": x["row"], "badge": x["badge"], "date": x["date"],
                        "out": x["out"]} for x in orphan_out],
    }
    if args.json_out:
        with open(args.json_out, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=1, sort_keys=False)
            f.write("\n")
        print(f"\nالمخرَج JSON: {args.json_out}")

    if os.environ.get("TAJWAL_NO_REPORT"):
        print("\n(لم يُكتب تقرير — TAJWAL_NO_REPORT مضبوط)")
    else:
        rpt = os.path.join(here, "FILO_20260815 — تقرير التحقق.txt")
        with open(rpt, "w", encoding="utf-8") as f:
            f.write("\n".join(OUT) + "\n")
        print(f"\nالتقرير: {rpt}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
