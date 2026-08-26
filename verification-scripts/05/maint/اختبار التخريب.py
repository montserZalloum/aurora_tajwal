#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
اختبار تخريب متعمد — Maint_Salary_5_2026
=========================================
المعيار رقم [2] في «قائمة المتابعة»: تطابق السكربت مع الملف لا يُحتسب ما لم
يُثبَت أن السكربت **يعيد الحساب فعلاً** لا يقرأ ناتج الشيت ليعيد كتابته.

الطريقة: تُعدَّل مدخلات خام في **نسخة** من الملف عبر جراحة مباشرة على XML
داخل حزمة xlsx — لا عبر openpyxl. والسبب أن openpyxl عند الحفظ يُسقط إمّا
المعادلات وإمّا القيم المحسوبة المخزّنة، وكلاهما يُفسد الاختبار: نحتاج مدخلاً
خاماً **جديداً** بجانب نواتج معادلات **قديمة**، فيظهر الاختلاف حيث يُعيد
السكربت الحساب، ولا يظهر حيث يكتفي بالنقل.

المدخلات الثمانية تمسّ ثماني سلاسل مستقلة في هذا الملف بالذات:
  1) ساعة يوم واحد لموظف          ⇒ «الدوام» (خمس كتل) ← SALARY ← الإجمالي
  2) ساعة يوم في روستر نمط MHD4   ⇒ يمسّ التسعة الذين يستعملونه + Friday + AL
  3) يوم PH في نمط MHD4 ⇒ 8 ساعات ⇒ يقلب التصنيف من «عيد» إلى أساسي/إضافي
  4) الراتب الشهري                 ⇒ ريت الساعة فكل أعمدة الأجر + عتبة الضمان
  5) خانة نسبة جمعة أسبوعية يدوية  ⇒ Friday!AU ← SALARY!AP ← الراتب الأساسي
  6) بدل العيد اليدوي (48 ⇒ 24)    ⇒ نفس السلسلة بمقدار مختلف
  7) ساعات الإجازة المرضية         ⇒ SUMIF ← BF ← BG (قاعدة ÷3) ← المستحق
  8) قيمة سند سلفة                 ⇒ VLOOKUP ← BL ← الاستقطاعات ← الصافي

النتيجة المتوقعة: رمز خروج 1 ومئات الخلايا المختلفة تمتد من الخلية اليومية
في «الدوام» حتى صف الإجمالي وملخص القنوات في SALARY.

الاستعمال:
  python3 "اختبار التخريب.py" [مسار الملف الأصلي.xlsx]
"""
import os, re, shutil, subprocess, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "Maint_Salary_5_2026.py")
DEFAULT_SRC = os.path.join(
    HERE, "..", "..", "..", "docs", "files-sent-from-them", "Maint_Salary_5_2026.xlsx")

# (اسم الشيت، الخلية، القيمة الجديدة، الوصف)
EDITS = [
    ("SALARY", "K28",  "4",    "ساعات يوم 6 لاحمد علي الداوديه (12 ⇒ 4)"),
    ("SALARY", "R9",   "6",    "ساعة اليوم 13 في روستر نمط MHD4 (8 ⇒ 6) — تسعة موظفين"),
    ("SALARY", "AD9",  "8",    "يوم 25 في نمط MHD4 (PH ⇒ 8) — يقلب «عيد» إلى أساسي/إضافي"),
    ("SALARY", "C30",  "700",  "راتب اكرم عبدالله الروله (450 ⇒ 700) — ريت الساعة والضمان"),
    ("Friday", "AO28", "5.333", "خانة F2 لاحمد محمد القوابعه (8 ⇒ 5.333)"),
    ("Friday", "AV27", "24",   "بدل العيد لاحمد علي الداوديه (48 ⇒ 24 ساعة)"),
    ("Sick",   "C4",   "96",   "ساعات مرضية لاحمد علي الداوديه (48 ⇒ 96) — سلسلة SUMIF و÷3"),
    ("سلف",    "C17",  "175",  "سند سلفة احمد علي الداوديه (50 ⇒ 175) — سلسلة VLOOKUP"),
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
    dst = os.path.join(os.environ.get("TMPDIR", "/tmp"), "Maint5_SABOTAGED.xlsx")

    shutil.copy(src, dst)
    with zipfile.ZipFile(dst) as zf:
        paths = sheet_paths(zf)
        items = {n: zf.read(n) for n in zf.namelist()}

    print("المدخلات الخام المعدَّلة:")
    for sheet, cell, val, desc in EDITS:
        xml, how = patch(items[paths[sheet]].decode("utf-8"), cell, val)
        items[paths[sheet]] = xml.encode("utf-8")
        print(f"  ✎ {sheet}!{cell} ← {val}  ({how}) — {desc}")

    with zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zf:
        for n, d in items.items():
            zf.writestr(n, d)

    print(f"\nالنسخة المخرَّبة: {dst}\nتشغيل سكربت التحقق عليها…\n")
    r = subprocess.run([sys.executable, SCRIPT, dst], capture_output=True, text=True)
    fails = [l for l in r.stdout.splitlines()
             if l.strip().startswith("✗") and "|" in l]
    by_sheet = {}
    for l in fails:
        k = l.split("!")[0].replace("✗", "").strip()
        by_sheet[k] = by_sheet.get(k, 0) + 1

    print(f"رمز الخروج: {r.returncode}   الخلايا المختلفة: {len(fails)}")
    print(f"توزيعها على الشيتات: {by_sheet}")
    print("\nعيّنة من السلسلة المكتشفة:")
    for l in fails[:8] + ["      …"] + fails[-8:]:
        print(l)

    ok = r.returncode == 1 and len(fails) >= 100 and len(by_sheet) >= 3
    print("\n" + ("=" * 70))
    print("النتيجة: ✓ اجتاز — كل مدخل خام مخرَّب انعكس عبر سلسلة الحساب كلها."
          if ok else
          "النتيجة: ✗ لم يجتز — السكربت لم يكشف التخريب كما ينبغي.")
    print("=" * 70)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
