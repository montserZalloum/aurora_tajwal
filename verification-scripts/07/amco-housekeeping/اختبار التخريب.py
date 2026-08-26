#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
اختبار تخريب متعمد — AMCO Housekeeping 7-2026
=============================================
المعيار رقم [2] في «قائمة المتابعة»: تطابق السكربت مع الملف لا يُحتسب ما لم
يُثبَت أن السكربت **يعيد الحساب فعلاً** لا يقرأ ناتج الشيت ليعيد كتابته.

الطريقة: تُعدَّل خلايا خام في **نسخة** من الملف عبر جراحة مباشرة على XML
داخل حزمة xlsx — لا عبر openpyxl. والسبب أن openpyxl عند الحفظ يُسقط إمّا
المعادلات وإمّا القيم المحسوبة المخزّنة، وكلاهما يُفسد الاختبار: نحتاج مدخلاً
خاماً **جديداً** بجانب نواتج معادلات **قديمة**، فيظهر الاختلاف حيث يُعيد
السكربت الحساب، ولا يظهر حيث يكتفي بالنقل.

وهنا للاختبار ساقان، لأن التحقق نفسه ذو ساقين:
  • السلسلة الحسابية: كل خلية مخرَّبة يجب أن تنعكس في مجموع صفها (AJ)
    ومجموع عمودها (صف 162) ومجموع تصنيفها (163/164/165) والإجمالي العام.
  • مطابقة الـPDF: كل خلية مخرَّبة يجب أن تخرج أيضاً في القسم [7] فرقاً
    حقيقياً مقابل كشف الحضور الموقّع لذلك اليوم.

النتيجة المتوقعة: رمز خروج 1، وفروق في السلسلة الحسابية، وستة فروق في
مطابقة الـPDF — واحد لكل خلية مخرَّبة.

الاستعمال:
  python3 "اختبار التخريب.py" [مسار الملف الأصلي.xlsx]
"""
import os
import re
import shutil
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "AMCO Housekeeping 7-2026.py")
DEFAULT_SRC = os.path.join(
    HERE, "..", "..", "..", "docs", "files-sent-from-them",
    "AMCO Housekeeping 7-2026.xlsx")

# (اسم الشيت، الخلية، القيمة الجديدة، الوصف) — ست خلايا خام في ست سلاسل
EDITS = [
    ("7-2026", "E9",    "4", "يوم 1 لأحمد جمال جبريل حسن — Regular (8 ⇒ 4)"),
    ("7-2026", "J13",   "7", "يوم 6 لأحمد حمدي نصر بكر — OT (2 ⇒ 7)"),
    ("7-2026", "G17",   "2", "الجمعة 3 لأحمد رمضان سعد — OT Holiday (10 ⇒ 2)"),
    ("7-2026", "X39",   "3", "يوم 20 لحجازي شاكر — Regular (8 ⇒ 3)"),
    ("7-2026", "AF45",  "9", "يوم 28 لحسن جمال الصانع — Regular (6.5 ⇒ 9)"),
    ("7-2026", "AI161", "4", "الجمعة 31 ليزيد عوده العطوي — OT Holiday (10 ⇒ 4)"),
]


def sheet_paths(zf):
    """اسم الشيت ⇒ مسار ملف XML الخاص به داخل الحزمة."""
    wbx = zf.read("xl/workbook.xml").decode("utf-8")
    rels = zf.read("xl/_rels/workbook.xml.rels").decode("utf-8")
    rid2t = dict(re.findall(r'Id="([^"]+)"[^>]*?Target="([^"]+)"', rels))
    out = {}
    for m in re.finditer(r'<sheet[^>]*name="([^"]+)"[^>]*r:id="([^"]+)"', wbx):
        t = rid2t[m.group(2)]
        out[m.group(1)] = "xl/" + t.lstrip("/").replace("xl/", "", 1)
    return out


def patch(xml, cell, val):
    """يضبط قيمة خلية قيمية (بلا معادلة)، وينشئها إن لم تكن موجودة."""
    m = re.search(r'<c r="%s"(?P<attr>[^>]*?)(/>|>.*?</c>)' % cell, xml, re.S)
    if not m:
        row = re.match(r"[A-Z]+(\d+)", cell).group(1)
        rm = re.search(r'(<row r="%s"[^>]*>)' % row, xml)
        if not rm:
            sys.exit(f"لم يُعثر على الصف {row}")
        return xml[:rm.end()] + f'<c r="{cell}"><v>{val}</v></c>' + xml[rm.end():], "أُنشئت"
    attr = re.sub(r'\s+t="[^"]*"', "", m.group("attr"))   # إسقاط نوع النص إن وُجد
    return xml[:m.start()] + f'<c r="{cell}"{attr}><v>{val}</v></c>' + xml[m.end():], "عُدِّلت"


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
    if not os.path.exists(src):
        sys.exit(f"لم يُعثر على الملف الأصلي: {src}")
    dst = os.path.join(os.environ.get("TMPDIR", "/tmp"), "AMCO_HK_SABOTAGED.xlsx")

    shutil.copy(src, dst)
    with zipfile.ZipFile(dst) as zf:
        paths = sheet_paths(zf)
        items = {n: zf.read(n) for n in zf.namelist()}

    print("الخلايا الخام المعدَّلة:")
    for sheet, cell, val, desc in EDITS:
        xml, how = patch(items[paths[sheet]].decode("utf-8"), cell, val)
        items[paths[sheet]] = xml.encode("utf-8")
        print(f"  ✎ {sheet}!{cell} ← {val}  ({how}) — {desc}")

    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zf:
        for n, d in items.items():
            zf.writestr(n, d)

    print(f"\nالنسخة المخرَّبة: {dst}\nتشغيل سكربت التحقق عليها…\n")
    r = subprocess.run([sys.executable, SCRIPT, dst], capture_output=True, text=True)
    out = r.stdout.splitlines()

    chain = [l for l in out if l.strip().startswith("✗ ")
             and "المتوقَّع=" in l]
    pdf = [l for l in out if re.match(r"\s+يوم\s+\d+\s+\(صفحة", l)
           and "الورقة=" in l and "الإكسل=" in l]
    # استبعاد سطور «صيغة الكتابة» — تلك ليست كشفاً للتخريب
    pdf_real = []
    for i, l in enumerate(out):
        if l.strip().startswith("✗") and "فرقاً حقيقياً بين الورقة" in l:
            for k in out[i + 1:]:
                if not re.match(r"\s+يوم\s+\d+\s+\(صفحة", k):
                    break
                pdf_real.append(k)

    cells = {re.search(r"✗ ([A-Z]+\d+)", l).group(1)
             for l in chain if re.search(r"✗ ([A-Z]+\d+)", l)}
    rows = {int(re.search(r"[A-Z]+(\d+)", c).group(1)) for c in cells}

    print(f"رمز الخروج: {r.returncode}")
    print(f"فروق السلسلة الحسابية: {len(chain)} خلية "
          f"(في الصفوف {sorted(rows)})")
    print(f"فروق مطابقة الـPDF الحقيقية: {len(pdf_real)}")
    print("\nعيّنة من السلسلة المكتشفة:")
    for l in chain[:10]:
        print(l)
    if len(chain) > 10:
        print("      …")
    print("\nفروق الـPDF:")
    for l in pdf_real:
        print(l)

    # سكربت التحقق يحفظ تقريره بجانبه، فتشغيله على النسخة المخرَّبة يستبدل
    # التقرير الحقيقي. يُعاد تشغيله على الملف الأصلي كي يبقى المحفوظ صحيحاً.
    subprocess.run([sys.executable, SCRIPT, src], capture_output=True, text=True)

    # كل تخريب يجب أن يظهر في: صف الموظف (AJ) + صف الأعمدة 162
    #                        + صف التصنيف (163/164/165) + الإجماليات
    ok = (r.returncode == 1
          and len(chain) >= 20
          and len(pdf_real) == len(EDITS)
          and {162, 163, 164, 165} & rows == {162, 163, 164, 165})
    print("\n" + "=" * 70)
    print("النتيجة: ✓ اجتاز — كل خلية خام مخرَّبة انعكست عبر سلسلة الحساب كلها "
          "(مجموع الصف ⇐ مجموع العمود ⇐ مجموع التصنيف ⇐ الإجمالي) "
          "وخرجت أيضاً فرقاً مقابل كشف الحضور الموقّع."
          if ok else
          "النتيجة: ✗ لم يجتز — السكربت لم يكشف التخريب كما ينبغي.")
    print("=" * 70)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
