#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
اختبار التخريب المتعمَّد — FILO_20260815-101013.xls
===================================================
المعيار الثاني في `verification-scripts/07/README.md`: **تطابقٌ بلا
اختبار تخريب لا يُحتسب.** فالسكربت الذي يقول «مرّ كل شيء» عن ملف لم
يُعبَث به لم يُثبت أنه يرى شيئاً أصلاً؛ وما يُثبته أن تُعدَّل خليةٌ
خامٌ في نسخةٍ منه فيكشفها السكربت **عبر السلسلة كلها**، وباسم السيقة
التي كُسِرت لا برقم عامٍّ.

**والتعديل هنا جراحةٌ على البايتات لا حفظٌ بمكتبة.** النموذج في
`tadamon/اختبار التخريب.py` يعدّل داخل XML الحزمة لأن حفظ openpyxl
يُسقط المعادلات. وملفّنا هذا BIFF لا XLSX — لا XML فيه أصلاً، ولا
يقرأه openpyxl، و`xlrd` قارئٌ محض لا يكتب. فالبديل الوحيد الأمين:
النصوص في BIFF محفوظة في جدول نصوص مشترك (SST) بترميز 8-bit، وكل نصّ
من نصوصنا يرد **مرّةً واحدة** في الملف كلّه، فيُستبدل بايتاً ببايت
بنصٍّ **بنفس الطول** — فلا يتغيّر أيّ إزاحة ولا طولُ سجلّ، ويبقى
الملف صالحاً للقراءة. أيّ اختلاف في الطول يُرفض هنا صراحةً.

**وبصمة الملف لا تُحتسب كشفاً.** السكربت يفحص sha256 أولاً، فأيّ
بايت متغيّر يُفشله ولو كان أعمى عن معناه. فالمطلوب من كل حالة أدناه
أن تُنتج **عطلاً آخر غير عطل البصمة**، وأن يكون نصّه هو المتوقَّع.
وتُفحص كذلك الحالة العكسية: النسخة غير المخرَّبة تمرّ برمز 0.

الاستعمال:
  .venv/bin/python "verification-scripts/08-filo/اختبار التخريب.py"

رمز الخروج 0 إذا كُشِفت كل حالات التخريب، و1 إذا نجت واحدة.
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
UNIT = os.path.join(HERE, "filo_20260815.py")
BOOK = os.path.join(ROOT, "docs", "files-sent-from-them",
                    "FILO_20260815-101013.xls")

# (الوصف، النصّ الأصلي، البديل، ما يجب أن يظهر في العطل، السيقة)
CASES = [
    ("وقت دخول ليلي يصير صباحياً فينكسر شرط عبور منتصف الليل",
     b"19:34", b"07:34", r"المناوبات الليلية المُعاد بناؤها", "ب"),
    ("زوج الضجيج يصير مناوبةً بساعتين",
     b"16:52", b"18:52", r"مدّة زوج الضجيج|زوج الضجيج TEJ465", "ب"),
    ("اسم اليوم يخالف تاريخه",
     b"Friday", b"Sunday", r"اسم اليوم", "أ"),
    ("رمز قسم يخالف اسمه",
     b"BMD-HESSB Running Maintenance", b"BMD-HESSB Running Maintenanse",
     r"رمز القسم", "أ"),
    ("وقت خارج نطاق الساعة",
     b"07:51", b"27:51", r"وقت غير صالح", "أ"),
    ("شكل بطاقة غير معروف",
     b"TEJ465", b"XYZ465", r"شكل بطاقة غير معروف", "أ"),
]


def run(book_path):
    """يشغّل الوحدة على ملفٍّ ويعيد (رمز الخروج، المخرَج)."""
    env = dict(os.environ, TAJWAL_NO_REPORT="1")
    p = subprocess.run([sys.executable, UNIT, book_path],
                       capture_output=True, text=True, env=env, cwd=ROOT)
    return p.returncode, p.stdout + p.stderr


def sabotage(data, old, new):
    if len(old) != len(new):
        raise SystemExit(f"البديل بطول مختلف: {old!r} ({len(old)}) ← "
                         f"{new!r} ({len(new)}) — تُزاح السجلّات فيفسد الملف")
    n = data.count(old)
    if n != 1:
        raise SystemExit(f"النصّ {old!r} يرد {n} مرّة لا مرّةً واحدة — "
                         f"التخريب سيطال أكثر من موضع بلا قصد")
    return data.replace(old, new)


def main():
    if not os.path.exists(BOOK):
        sys.exit(f"لم أجد ملف FILO: {BOOK}")
    print("=" * 78)
    print("اختبار التخريب المتعمَّد — FILO_20260815-101013.xls")
    print("=" * 78)

    # الضبط الأول: النسخة السليمة تمرّ. بدونه، سكربتٌ يفشل دائماً
    # يجتاز كل حالات التخريب أدناه ويكون الاختبار كلّه بلا معنى.
    code, out = run(BOOK)
    print(f"\n[0] الضبط — النسخة الأصلية بلا تعديل")
    if code != 0:
        print("    ✗ الأصل نفسه يفشل، فلا معنى لبقية الاختبار")
        print(out[-2000:])
        return 1
    print("    ✓ رمز الخروج 0 على الملف الأصلي")

    raw = open(BOOK, "rb").read()
    failures = []
    for i, (desc, old, new, expect, leg) in enumerate(CASES, start=1):
        data = sabotage(raw, old, new)
        with tempfile.TemporaryDirectory() as tmp:
            path = os.path.join(tmp, "FILO_20260815-101013.xls")
            with open(path, "wb") as f:
                f.write(data)
            code, out = run(path)

        print(f"\n[{i}] {desc}")
        print(f"    التعديل : {old.decode('ascii')} ← {new.decode('ascii')}  "
              f"(السيقة [{leg}])")
        if code == 0:
            print("    ✗ نجا التخريب — رمز الخروج 0")
            failures.append(desc)
            continue
        # عطل البصمة وحده لا يُحتسب: أيّ بايت متغيّر يُنتجه، ولو كان
        # السكربت أعمى عمّا يعنيه. المطلوب عطلٌ من السيقة المقصودة.
        found = [ln.strip() for ln in out.splitlines()
                 if ln.strip().startswith(f"[{leg}]") and re.search(expect, ln)]
        if not found:
            print(f"    ✗ فشل، لكن بغير العطل المتوقَّع «{expect}»")
            print("      الأعطال المرصودة: " + " | ".join(
                ln.strip() for ln in out.splitlines()
                if ln.strip().startswith("[") and "]" in ln[:4]) or "(لا شيء)")
            failures.append(desc)
            continue
        print(f"    ✓ كُشِف: {found[0][:120]}")

    print("\n" + "=" * 78)
    if failures:
        print(f"✗ نجا {len(failures)} تخريباً من {len(CASES)}:")
        for f in failures:
            print("   " + f)
        print("=" * 78)
        return 1
    print(f"✓ كُشِفت كل حالات التخريب الـ{len(CASES)} باسم سيقتها، "
          f"والأصل يمرّ برمز 0.")
    print("=" * 78)
    return 0


if __name__ == "__main__":
    sys.exit(main())
