#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
اختبار تخريب متعمد — GAS_Salary_5_2026
=======================================
المعيار رقم [2] في «قائمة المتابعة»: تطابق السكربت مع الملف لا يُحتسب ما لم
يُثبَت أن السكربت **يعيد الحساب فعلاً** لا يقرأ ناتج الشيت ليعيد كتابته.

الطريقة: تُعدَّل مدخلات خام في **نسخة** من الملف عبر جراحة مباشرة على XML
داخل حزمة xlsx — لا عبر openpyxl. والسبب أن openpyxl عند الحفظ يُسقط إمّا
المعادلات وإمّا القيم المحسوبة المخزّنة، وكلاهما يُفسد الاختبار: نحتاج مدخلاً
خاماً **جديداً** بجانب نواتج معادلات **قديمة**، فيظهر الاختلاف حيث يُعيد
السكربت الحساب، ولا يظهر حيث يكتفي بالنقل.

المدخلات الثمانية تمسّ ثماني سلاسل مستقلة:
  1. ساعة يوم واحد لعامل شفتات ⇒ صفر  ⇒ التصنيف اليومي وأيام البدل معاً
  2. ساعة يوم واحد لعامل يوميات        ⇒ الأساسي والإضافي وأجر اليوميات المسطّح
  3. ساعة يوم في روستر النمط GAS1      ⇒ يمسّ الخمسة كلهم + المطلوب AL + AV
  4. يوم PH في روستر النمط GAS2 ⇒ يوم عمل ⇒ فرع العيد كله ومقام البدل معاً
  5. خانة أسبوع في Friday (فارغة ⇒ 5)  ⇒ نسبة الجمعة AP ومجموع Friday
  6. خانة Friday!AX (العمود المعلّق)   ⇒ الراتب الأساسي للشفتات وحدهم
  7. قيمة الضمان اليدوية BK            ⇒ الاستقطاعات والصافي وصافي البنك والملخص
  8. الراتب الشهري C                    ⇒ كل معادلات الأجر والضمان والمرآة معاً
  9. الرقم المرجعي BY                   ⇒ VLOOKUP السلف والاستقطاعات والملخص

النتيجة المتوقعة: رمز خروج 1 ومئات الخلايا المختلفة تمتد من الخلية اليومية
في «الدوام» حتى صف الإجمالي وملخص القنوات في SALARY وشيت Friday.

الاستعمال:
  python3 "اختبار التخريب.py" [مسار الملف الأصلي.xlsx]
"""
import os, re, shutil, subprocess, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "GAS_Salary_5_2026.py")
DEFAULT_SRC = os.path.join(
    HERE, "..", "..", "..", "docs", "files-sent-from-them",
    "GAS_Salary_5_2026.xlsx")

# (اسم الشيت، الخلية، القيمة الجديدة، الوصف)
EDITS = [
    ("SALARY", "S28",  "0",      "ساعات يوم 14 لابراهيم — شفتات GAS1 (12 ⇒ 0): "
                                 "يسقط يوم من أيام البدل أيضاً"),
    ("SALARY", "AE29", "4",      "ساعات يوم 26 للحسين — يوميات نمط K (12 ⇒ 4)"),
    ("SALARY", "AJ6",  "6",      "ساعة اليوم 31 في روستر GAS1 (12 ⇒ 6) — يمسّ الخمسة "
                                 "ومقام المطلوب 156"),
    ("SALARY", "AD7",  "12",     "يوم 25 في روستر GAS2: PH ⇒ يوم عمل — يمسّ فرع العيد "
                                 "كله ومقام البدل 12 ⇒ 13"),
    ("Friday", "AP27", "5",      "خانة الأسبوع F3 لابراهيم (فارغة ⇒ 5) — نسبة الجمعة AP"),
    ("Friday", "AX30", "10",     "خانة Friday!AX لبلال (فارغة ⇒ 10) — العمود المعلّق "
                                 "الذي يجمعه فرع الشفتات وحده"),
    ("SALARY", "BK35", "5",      "قيمة الضمان اليدوية لشافي (21.75 ⇒ 5)"),
    ("SALARY", "C34",  "400",    "الراتب الشهري لحمزه (290 ⇒ 400)"),
    ("SALARY", "BY30", "92814",  "الرقم المرجعي لأنس ⇒ VLOOKUP السلف يصيب سنداً آخر (50)"),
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
    dst = os.path.join(os.environ.get("TMPDIR", "/tmp"), "GAS5_SABOTAGED.xlsx")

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
    by_sheet, by_label = {}, {}
    for l in fails:
        k = l.split("!")[0].replace("✗", "").strip()
        by_sheet[k] = by_sheet.get(k, 0) + 1
        lab = l.split("|", 1)[1].split(":")[0].strip()
        by_label[lab] = by_label.get(lab, 0) + 1

    print(f"رمز الخروج: {r.returncode}   الخلايا المختلفة: {len(fails)}")
    print(f"توزيعها على الشيتات: {by_sheet}")
    print(f"عدد الأعمدة/الحقول المتأثرة: {len(by_label)}")
    print("\nأكثر الحقول تأثراً:")
    for lab, n in sorted(by_label.items(), key=lambda t: -t[1])[:12]:
        print(f"    {n:>5}  {lab}")
    print("\nعيّنة من السلسلة المكتشفة:")
    for l in fails[:6] + ["      …"] + fails[-6:]:
        print(l)

    # يجب أن يظهر الأثر في الشيتات الثلاثة، وفي صف الإجمالي وملخص القنوات معاً
    reached_totals = any("الإجمالي" in l for l in fails)
    reached_summary = any("ملخص القنوات" in l for l in fails)
    ok = (r.returncode == 1 and len(fails) >= 150 and len(by_sheet) >= 3
          and reached_totals and reached_summary)
    print("\n" + ("=" * 70))
    if ok:
        print("النتيجة: ✓ اجتاز — كل مدخل خام مخرَّب انعكس عبر سلسلة الحساب كلها،")
        print("         ووصل الأثر إلى صف الإجمالي وملخص قنوات الصرف.")
    else:
        print("النتيجة: ✗ لم يجتز — السكربت لم يكشف التخريب كما ينبغي.")
        print(f"         (رمز الخروج={r.returncode}، فروقات={len(fails)}، "
              f"شيتات={len(by_sheet)}، الإجمالي={reached_totals}، "
              f"الملخص={reached_summary})")
    print("=" * 70)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
