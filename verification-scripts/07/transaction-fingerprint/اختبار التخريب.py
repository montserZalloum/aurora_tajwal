#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
اختبار تخريب متعمد — Transaction_July_2026
==========================================
المعيار رقم [2] في «قائمة المتابعة»: نتيجة السكربت لا تُحتسب ما لم يُثبَت
أنه **يفحص المدخل الخام فعلاً** لا يعيد وصف ما في الملف.

وهنا للاختبار معنى أدقّ من الكشوف السابقة: ملف البصمة **لا معادلة فيه**،
فليس المطلوب إثبات أن السكربت يعيد حساباً — بل أن **سلسلة الاستدلال** التي
يبنيها عليه (تصنيف السطور ⇒ ثوابت الأعمدة ⇒ اقتران الدخول بالخروج ⇒ ربط
الأسماء ⇒ مطابقة أيام الحضور بالكشفين) تنكسر عند تعديل بصمة واحدة. فبصمةٌ
مزحزحة يوماً واحداً يجب أن تظهر **يومَ غياب في الكشف ويومَ حضور بلا سند** —
لا أن تُبتلع في المجاميع.

الطريقة: جراحة مباشرة على XML داخل حزمة xlsx لا عبر openpyxl — للسبب نفسه
المشروح في «تضامن»، ولأن كل خلايا هذا الملف نصوص مشتركة (`t="s"`) تشير
بالفهرس إلى `sharedStrings.xml`: تعديل النصّ المشترك نفسه يغيّر **كل** خلية
تشير إليه. فتُعاد كتابة الخلية المستهدفة وحدها نصّاً مضمَّناً (`inlineStr`).

التخريب يمسّ الأقسام الخمسة كلها:
  [1] ثابت عمود (Temperature) وتقابل الجهاز/الرقم التسلسلي
  [2] اقتران البصمات وأطوال المناوبات
  [3] ربط الاسم بصف «الدوام»
  [4] أيام الحضور — وهي الساق الأهم
  [5] مصالحة الساعات

الاستعمال:
  python3 "اختبار التخريب.py" [مسار Transaction_July_2026.xlsx]
"""
import os
import re
import shutil
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "Transaction_July_2026.py")
DOCS = os.path.join(HERE, "..", "..", "..", "docs", "files-sent-from-them")
DEFAULT_SRC = os.path.join(DOCS, "Transaction_July_2026.xlsx")

# (الخلية، القيمة الجديدة، الوصف، القسم الذي يجب أن يكشفها)
EDITS = [
    ("A295", "2026-07-10",
     "تاريخ دخول احمد الخلايفة ليوم 25 (⇒ يوم 10) — يوم يختفي ويوم يظهر", "4"),
    ("C299", "Check Out",
     "حالة بصمة 06:10 ليوم 23 لاحمد الخلايفة (دخول ⇒ خروج)", "2+4"),
    ("B145", "19:37",
     "وقت دخول طه المصري ليوم 31 (05:37 ⇒ 19:37) — مناوبة تعبر 22 ساعة", "2+5"),
    ("E5", "36.5",
     "درجة حرارة أول بصمة (N/A ⇒ 36.5) — كسر ثابت العمود", "1"),
    ("I296", "Restaurant",
     "اسم جهاز بصمة على السيريال BRMC220860113 (Karaj ⇒ Restaurant)", "1"),
    ("A140", "Employee: Kareem Nasser كريم ناصر الزعبي,,Male [13]  "
              "Position: [] Department: قسم الميكانيك[1]",
     "اسم الموظف [13] في ترويسة كتلته (طه المصري ⇒ كريم الزعبي)", "3"),
]
SHEET_XML = "xl/worksheets/sheet1.xml"


def patch(xml, cell, val):
    """يعيد كتابة الخلية نصّاً مضمَّناً مع الحفاظ على نمطها.

    كل خلايا هذا الملف `t="s"` تشير بالفهرس إلى النصوص المشتركة، فلا
    يجوز تعديل النص المشترك (تشترك فيه خلايا كثيرة). و`inlineStr`
    يحصر التعديل في الخلية المستهدفة وحدها.
    """
    m = re.search(r'<c r="%s"(?P<attr>[^>]*?)(?:/>|>.*?</c>)' % cell, xml, re.S)
    if not m:
        sys.exit(f"لم يُعثر على الخلية {cell}")
    attr = re.sub(r'\s+t="[^"]*"', "", m.group("attr"))
    esc = (val.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
    new = f'<c r="{cell}"{attr} t="inlineStr"><is><t>{esc}</t></is></c>'
    return xml[:m.start()] + new + xml[m.end():]


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
    if not os.path.exists(src):
        sys.exit(f"لم يُعثر على الملف الأصلي: {src}")
    tmp = os.environ.get("TMPDIR", "/tmp")
    dst = os.path.join(tmp, "Transaction_July_2026.xlsx")   # الاسم نفسه مطلوب
    work = os.path.join(tmp, "sabotage_fingerprint")
    os.makedirs(work, exist_ok=True)
    dst = os.path.join(work, "Transaction_July_2026.xlsx")

    # السكربت يبحث عن الكشفين في مجلد ملف البصمة، فتُنسخ الثلاثة معاً
    shutil.copy(src, dst)
    for f in ("Phosphate_Salary_7_2026.xlsx", "Tadamon_Salary 7 2026.xlsx"):
        s = os.path.join(os.path.dirname(os.path.abspath(src)), f)
        if not os.path.exists(s):
            sys.exit(f"لم يُعثر على الكشف المطلوب: {s}")
        shutil.copy(s, os.path.join(work, f))

    with zipfile.ZipFile(dst) as zf:
        items = {n: zf.read(n) for n in zf.namelist()}

    print("البصمات المخرَّبة (نسخة، لا الملف الأصلي):")
    xml = items[SHEET_XML].decode("utf-8")
    for cell, val, desc, sec in EDITS:
        xml = patch(xml, cell, val)
        print(f"  ✎ {cell:<5} ← {val[:46]:<48} [{sec}] {desc}")
    items[SHEET_XML] = xml.encode("utf-8")

    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zf:
        for n, d in items.items():
            zf.writestr(n, d)

    print(f"\nالنسخة المخرَّبة: {dst}\nتشغيل سكربت التحقق عليها…\n")
    env = dict(os.environ, TAJWAL_NO_REPORT="1")   # لا يدهس تقرير التشغيل السليم
    r = subprocess.run([sys.executable, SCRIPT, dst],
                       capture_output=True, text=True, env=env)
    lines = r.stdout.splitlines()
    # الأعطال وحدها: ما بعد سطر «✗» في الخلاصة، لا عناوين الأقسام
    try:
        start = next(i for i, l in enumerate(lines) if l.lstrip().startswith("✗"))
    except StopIteration:
        start = len(lines)
    caught = [l.strip() for l in lines[start + 1:] if re.match(r"^\s*\[\d\]", l)]
    secs = sorted({re.match(r"^\[(\d)\]", c).group(1) for c in caught})

    print(f"رمز الخروج: {r.returncode}   الأعطال المكتشفة: {len(caught)}")
    print(f"الأقسام التي اشتعلت: {', '.join('[' + s + ']' for s in secs)}\n")
    for c in caught:
        print("   " + c)

    # الأثر على أيام الحضور تحديداً
    pres = [c for c in caught if c.startswith("[4]")]
    print(f"\nمنها {len(pres)} في أيام الحضور — أي أن بصمة واحدة مزحزحة تظهر "
          f"يومَ\nغياب في الكشف ويومَ حضور بلا سند، ولا تُبتلع في المجاميع.")

    ok = (r.returncode == 1 and len(caught) >= 8
          and {"1", "2", "3", "4"} <= set(secs))
    print("\n" + "=" * 74)
    print("النتيجة: ✓ اجتاز — كل بصمة مخرَّبة انكسرت عندها سلسلة الاستدلال."
          if ok else
          "النتيجة: ✗ لم يجتز — السكربت لم يكشف التخريب كما ينبغي.")
    print("=" * 74)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
