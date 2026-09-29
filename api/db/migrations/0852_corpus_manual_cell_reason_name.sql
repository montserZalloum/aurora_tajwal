-- T18-W-14: repair only the untouched seeded label; preserve any owner-edited name.
UPDATE reason_code
   SET name_ar = 'خلية يدوية من ملف العميل'
 WHERE domain = 'payroll'
   AND code = 'RC-P04'
   AND name_ar = 'خلية يدوية من ملف العميل — corpus_manual_cell';
