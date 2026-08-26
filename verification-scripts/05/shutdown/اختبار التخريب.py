#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
اختبار تخريب متعمد — Shutdown Salray 4_5 2026
==============================================
المعيار رقم [2] في «قائمة المتابعة»: تطابق السكربت مع الملف لا يُحتسب ما لم
يُثبَت أن السكربت **يعيد الحساب فعلاً** لا يقرأ ناتج الشيت ليعيد كتابته.

الطريقة: تُعدَّل مدخلات خام في **نسخة** من الملف عبر جراحة مباشرة على XML
داخل حزمة xlsx — لا عبر openpyxl. والسبب أن openpyxl عند الحفظ يُسقط إمّا
المعادلات وإمّا القيم المحسوبة المخزّنة، وكلاهما يُفسد الاختبار: نحتاج مدخلاً
خاماً **جديداً** بجانب نواتج معادلات **قديمة**، فيظهر الاختلاف حيث يُعيد
السكربت الحساب، ولا يظهر حيث يكتفي بالنقل.

المدخلات العشرة تمسّ عشر سلاسل مستقلة:
  1. ساعة يوم في سطر مصدر (DATA!S4)   ⇒ SUMIF ذلك اليوم + AN + AP + AU
                                        + إجمالي الكشف + AN/AO في DATA وإجماليها
  2. اليومية في أول سطر للاسم (DATA!D4) ⇒ XLOOKUP اليومية ⇒ AP وAU والإجمالي
                                        وأجر السطر في DATA ومرآة «الدوام»
  3. المهنة في السطر نفسه (DATA!C4)     ⇒ XLOOKUP المهنة ⇒ عمود C ومرآة WORK
  4. اسم في DATA (DATA!B15)             ⇒ يكسر إسناد SUMIF لصاحبه كلَّه (324 ساعة)
                                        ويُنشئ اسماً يتيماً — أخطر سلسلة في الملف
  5. الرقم المرجعي (All!AY2)            ⇒ XLOOKUP الشركة ⇒ BC ومرآة «الدوام»
  6. سلفة يدوية (All!AR3)               ⇒ AT + AU + إجمالياهما + خلية تسوية السلف
  7. خصم يدوي (All!AS3)                 ⇒ AT + AU + الإجمالي + مرآة «الدوام»
  8. مبلغ سند سلفة (السلف المصدر!C2)    ⇒ SUMIF التجميع + إجمالياه + تسوية السلف
  9. ساعة في الصف المكتوب يدوياً (All!R14) ⇒ AN + AP + AU + الإجمالي (سلسلة لا
                                        تمرّ بـ DATA أصلاً)
 10. اسم الشركة في DATA (DATA!BP9)      ⇒ XLOOKUP الشركة لصاحب الرقم المرجعي

النتيجة المتوقعة: رمز خروج 1، ومئات الخلايا المختلفة موزعة على الشيتات الخمسة،
ووصول الأثر إلى صف الإجمالي وإلى مرآة «الدوام» معاً.

الاستعمال:
  python3 "اختبار التخريب.py" [مسار الملف الأصلي.xlsx]
"""
import os, re, shutil, subprocess, sys, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "Shutdown Salray 4_5 2026.py")
DEFAULT_SRC = os.path.join(
    HERE, "..", "..", "..", "docs", "files-sent-from-them",
    "Shutdown Salray 4_5 2026.xlsx")

# (اسم الشيت، الخلية، القيمة الجديدة، نصّية؟، الوصف)
EDITS = [
    ("DATA", "S4", "0", False,
     "ساعات 27/4 لابراهيم خالد في سطر iti scaffolding 4-2026 (12 ⇒ 0)"),
    ("DATA", "D4", "55", False,
     "اليومية في **أول** سطر للاسم نفسه (20 ⇒ 55) — تُقرأ بـ XLOOKUP لكل الفترة"),
    ("DATA", "C4", "RIGGER", True,
     "المهنة في السطر نفسه (Helper ⇒ RIGGER)"),
    ("DATA", "B15", "ابراهيم محمود عبدالكريم ابو الحصين", True,
     "اسم في DATA بفراغ زائد ⇒ SUMIF لا يصيبه ⇒ 324 ساعة تسقط من صاحبها"),
    ("All (Salary)", "AY2", "285238", False,
     "الرقم المرجعي لابراهيم جميل ⇒ XLOOKUP الشركة يصيب صفاً شركته AMCO"),
    ("All (Salary)", "AR3", "500", False,
     "سلفة ابراهيم خالد اليدوية (60 ⇒ 500) ⇒ الاستقطاعات والصافي وتسوية السلف"),
    ("All (Salary)", "AS3", "77", False,
     "خصم ابراهيم خالد اليدوي (5 ⇒ 77)"),
    ("السلف المصدر", "C2", "999", False,
     "مبلغ السند 20277 (20 ⇒ 999) ⇒ SUMIF التجميع وإجمالياه وتسوية السلف"),
    ("All (Salary)", "R14", "1", False,
     "ساعات 26/4 في الصف المكتوب يدوياً كله (12 ⇒ 1) — سلسلة لا تمرّ بـ DATA"),
    ("DATA", "BP8", "AMCO", True,
     "شركة أول سطر للرقم المرجعي 285170 (OMCO ⇒ AMCO) ⇒ XLOOKUP الشركة"),
]

# لكل مدخل مخرَّب: بصمةٌ يجب أن تظهر في قائمة الفروقات — فلا يكفي أن «تكثر»
# الفروقات، بل يجب أن **يُكشف كل مدخل على حدة** عبر سلسلته الخاصة.
SIGNATURES = [
    ("DATA!S4  ⇒ ساعة اليوم في الكشف",        "All (Salary)!r3!S |"),
    ("DATA!S4  ⇒ مجموع ساعات الصف",           "All (Salary)!r3!AN |"),
    ("DATA!D4  ⇒ اليومية بـ XLOOKUP",          "All (Salary)!r3!D |"),
    ("DATA!C4  ⇒ المهنة بـ XLOOKUP",           "All (Salary)!r3!C |"),
    ("DATA!B15 ⇒ سقوط ساعات صاحب الاسم",       "All (Salary)!r9!K |"),
    ("All!AY2  ⇒ الشركة بـ XLOOKUP بالرقم",    "All (Salary)!r2!BC |"),
    ("All!AR3+AS3 ⇒ مجموع الاستقطاعات",        "All (Salary)!r3!AT |"),
    ("… ومنه إلى الصافي",                      "All (Salary)!r3!AU |"),
    ("السلف المصدر!C2 ⇒ SUMIF التجميع",        "السلف تجميع!C2 |"),
    ("… ومنه إلى إجمالي السندات",              "السلف المصدر!C519 |"),
    ("… ومنه إلى إجمالي التجميع",              "السلف تجميع!C334 |"),
    ("All!R14 ⇒ الصف المكتوب يدوياً",           "All (Salary)!r14!AN |"),
    ("DATA!BP8 ⇒ شركة صف آخر",                 "All (Salary)!r5!BC |"),
    ("الأثر يبلغ صف الإجمالي (المستحق)",        "All (Salary)!AP458 |"),
    ("الأثر يبلغ صف الإجمالي (الصافي)",         "All (Salary)!AU458 |"),
    ("الأثر يبلغ صف الإجمالي (الساعات)",        "All (Salary)!AN458 |"),
    ("الأثر يبلغ مرآة «الدوام»",                "الدوام!r3!HQ |"),
    ("DATA تُعيد حساب سطرها",                   "DATA!r4!AO |"),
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


def cell_xml(cell, val, is_text, attr=""):
    """خلية قيمية: رقم عادي، أو نص بصيغة inlineStr (لا تحتاج جدول النصوص)."""
    if is_text:
        esc = (val.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
        return f'<c r="{cell}"{attr} t="inlineStr"><is><t>{esc}</t></is></c>'
    return f'<c r="{cell}"{attr}><v>{val}</v></c>'


def patch(xml, cell, val, is_text):
    """يضبط قيمة خلية قيمية (بلا معادلة)، وينشئها إن لم تكن موجودة."""
    m = re.search(r'<c r="%s"(?P<attr>[^>]*?)(/>|>.*?</c>)' % cell, xml, re.S)
    if not m:
        row = re.match(r"[A-Z]+(\d+)", cell).group(1)
        rm = re.search(r'(<row r="%s"[^>]*>)' % row, xml)
        if not rm:
            sys.exit(f"لم يُعثر على الصف {row}")
        return xml[:rm.end()] + cell_xml(cell, val, is_text) + xml[rm.end():], "أُنشئت"
    attr = re.sub(r'\s+t="[^"]*"', "", m.group("attr"))   # إسقاط نوع النص القديم
    return xml[:m.start()] + cell_xml(cell, val, is_text, attr) + xml[m.end():], "عُدِّلت"


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_SRC
    if not os.path.exists(src):
        sys.exit(f"لم يُعثر على الملف الأصلي: {src}")
    dst = os.path.join(os.environ.get("TMPDIR", "/tmp"), "SHUTDOWN45_SABOTAGED.xlsx")

    shutil.copy(src, dst)
    with zipfile.ZipFile(dst) as zf:
        paths = sheet_paths(zf)
        items = {n: zf.read(n) for n in zf.namelist()}

    print("المدخلات الخام المعدَّلة:")
    for sheet, cell, val, is_text, desc in EDITS:
        xml, how = patch(items[paths[sheet]].decode("utf-8"), cell, val, is_text)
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
    print(f"عدد الحقول المتأثرة: {len(by_label)}")
    print("\nأكثر الحقول تأثراً:")
    for lab, n in sorted(by_label.items(), key=lambda t: -t[1])[:14]:
        print(f"    {n:>5}  {lab}")
    print("\nعيّنة من السلسلة المكتشفة:")
    for l in fails[:6] + ["      …"] + fails[-6:]:
        print(l)

    print("\nبصمة كل مدخل مخرَّب على حدة:")
    misses = []
    for desc, sig in SIGNATURES:
        hit = any(sig in l for l in fails)
        print(f"   {'✓' if hit else '✗'}  {desc:<42s} [{sig.rstrip(' |')}]")
        if not hit:
            misses.append(desc)

    ok = (r.returncode == 1 and not misses and len(by_sheet) >= 5)
    print("\n" + ("=" * 70))
    if ok:
        print("النتيجة: ✓ اجتاز — كل مدخل من المدخلات العشرة كُشف عبر سلسلته الخاصة،")
        print(f"         وامتد الأثر إلى {len(fails)} خلية في الشيتات الخمسة كلها،")
        print("         وبلغ صف الإجمالي ومرآة «الدوام» ودورة السلف معاً.")
    else:
        print("النتيجة: ✗ لم يجتز — السكربت لم يكشف التخريب كما ينبغي.")
        print(f"         (رمز الخروج={r.returncode}، فروقات={len(fails)}، "
              f"شيتات={len(by_sheet)}، بصمات مفقودة={len(misses)})")
        for m in misses:
            print(f"           ✗ {m}")
        if r.returncode not in (0, 1):
            print(r.stderr[-2000:])
    print("=" * 70)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
