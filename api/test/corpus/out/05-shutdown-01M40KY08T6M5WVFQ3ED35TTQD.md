# Corpus reconciliation — 05/shutdown

Run: `01M40KY08T6M5WVFQ3ED35TTQD` · report rows: 157 (INV-9)
Input truth: internal secondary sources

## Bucket counts

- (a) documented overrides: 0
- (b) expected deltas: 0
- (b) verified against 0 derived figures
- (c) accepted differences: 151
- (d) defects: 6

## (d) defects

- ماجد عبدالكريم عبدربه العبيسات AP (basic, money): file 427.08333333333337, system 0, delta -427.08333333333337
- ماجد عبدالكريم عبدربه العبيسات AU (net_payable, money): file 397.08333333333337, system 0, delta -397.08333333333337
- محمد عبدالرؤوف جمال خليل AP (basic, money): file 407.5, system 80.00000000000000000000, delta -327.5 — claimed row 9, derived —, observed -327.5
- محمد عبدالرؤوف جمال خليل AU (net_payable, money): file 347.5, system 20.00, delta -327.5
- نذير محمد عبدالجابر الرمحي AP (basic, money): file 1222.5, system 742.50000000000000000000, delta -480 — claimed row 9, derived —, observed -480
- نذير محمد عبدالجابر الرمحي AU (net_payable, money): file 922.5, system 442.50, delta -480

- NOTE (PD-414 ruling 5; T27-C4): the two remaining rows are the cycle's HAND-WRITTEN rows — احمد منصور ابراهيم العوضي (`All (Salary)!R14:AF14`, AP14 = (D14/12) × AN14 = 613.3333) and ماجد عبدالكريم عبدربه العبيسات (`All (Salary)!Q457:AK457`, AP457 = (D457/12) × AN457 = 427.0833). Neither has a `DATA` grid row (r14's name is reordered there; r457 is absent), and the unit carries no half-day grid, so no grid is invented for them — they stay (d) by design.

## (a) overrides by class

none

## (b) figures derived

none

## (c) accepted differences

- ابراهيم جميل سلامه ابو قديري AU: -0.00333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- ابراهيم خالد محمد الاجهر AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد حسن احمد ابو عمره AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد شحده يونس العداربة AU: -0.0033333333335 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد عاطف ابراهيم بشارات AU: -0.00333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد محمد احمد الحموري AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد محمد عبدالحميد محمد AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد مدالله سالم العمراني AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد مرعي سليمان الدهامشة AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد منصور ابراهيم العوضي AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد ناصر حسن محمد AU: -0.003333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد نصار حمدان ابوقرشين AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- احمد نصر فرهود عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- ادهم صبحي حمدان ابو عاذره AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- اسماعيل احمد توفيق نصر AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- اشرف نايف حسن ابوخديجه AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- المعتصم بالله حسن احمد ابو عمره AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- انس طايل شريف مقبل AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- انس فؤاد مصطفى تلاوية AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- ايمن غازي ابراهيم موسى AU: -0.0033333333335 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- ايهاب اشرف نصر عيد AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- بدر عبدالله محمد الشبول AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- بسام احمد سعيد البدو AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- بشار احمد فلاح بني عبده AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- بلال احمد سعيد البدو AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- بلال محمد فرهود ابو جريري AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- بلال يونس حسن ابوغليون AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- جاد رضوان جاد رشوان AU: -0.003333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- جودت صالح محمد ابوهويدي AU: -0.0033333333335 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حازم صلاح الدين حميدان عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حبيب محمود صالح المشاقبه AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حسام اسماعيل احمد عرجان AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حسين فرحان حسن دلكي AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حسين محمد عطيه الحسين AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حسين محمود حسين ارزيقين AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حمزه رائد عبدالكريم بني هاني AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- حمزه علي محمد الشبيلات AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- خالد ابراهيم صبيح البلوي AU: -0.00333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- خالد محمد ضيف الله غرابيه AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- خليل محمد خليل عبدالعاطي AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- رشيد زياد رشيد الكردي AU: -0.005 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- رضوان ابراهيم باير دلكي AU: -0.00333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- ريان محمود علي الشتيوي AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- زكي عبدالكريم عبدالرحمن ابوجاموس AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- زهدي ثابت زهدي ثابت AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- زياد محمد سلامه ابو صفره AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- سالم كامل سالم بلال AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- سامر عليان عايش العمور AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- سامي موسى علي الدقس AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- سعيد الياس يوسف حسين AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- سفيان ابراهيم نورس الزيدان AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- سلامه كامل سالم بلال AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- سيد ناصر سيد احمد AU: -0.003333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- شرحبيل محمود حسين ارزيقين AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- شريف مصطفى عتيق السعدي1 AU: -0.00666666666663 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- شهم عبدالله عبدالعزيز البطوش AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- صقر وسيم هاني الخزاعلة AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- طارق زياد عبدالله فرج AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عاصم سطام عليان جبر AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عاطف علي خليل الكردي AU: -0.003333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عامر عوني محمد ابو منديل AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عباده صالح محمد المرعي AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالرحمن حرب سليم الاجهر AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالرحمن حسين علي وهيبي AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالرحمن محمد خميس الحو AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالعظيم وائل منصور ابورزق AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالله زياد عبدالله فرج AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالله صالح عوض الصوالحة AU: -0.00333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالله محمد سليمان ابوعالول AU: -0.0033333333335 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالله محمد عبدالرحمن الشملوني AU: -0.00333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالمهدي عايد عبدالمهدي الرهايفه AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عبدالهادي احمد توفيق نداف AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عدي خليل امين الاطرش AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عصام صلاح الدين حمدان عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- علاء عدنان احمد الخطيب AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- علاء محمد جابر عليان AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- علاء محمد محمود صلاح AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- علاء نايف عوض الله عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- علاءالدين ابراهيم عياش البشتاوي AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- علي ايمن صبحي القوابعة AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- علي جلال علي عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عمار خالد مصطفى الضمور AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عمر ابراهيم احمد المر AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عمر احمد محمد ابو هويدي AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عمر ذيب عارف زياد AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عمر عيسى محمد الفسفوس AU: -0.0033333333335 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عمرو محمد ابراهيم غانم AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عوني محمد حمدان ابو عاذره AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- عياش عيسى علي عباسي AU: -0.003333333333336 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- غيث ابراهيم حسن عبدالهادي AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- فارس عبدالهادي محمد قطوس AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- فارس محمد عبدالرحيم الخطيب AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- قصي وائل منصور ابو رزق AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- قصي يوسف مسعود عبيد AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- ليث سعيد مبارك المصري AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- ليث علي محمود القرعان AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مأمون زايد ابراهيم بني عامر AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مؤمن احمد علي الشتيوي AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مؤيد محمد عبدالرحيم ابو عطيه AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مالك رياض خضر بدوي AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مجاهد عبدالرزاق عبدالحميد الركابات AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد احمد جمعة الحمادين AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد اسحق فرهود عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد بلال ابراهيم الشقيرات AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد حاتم عبدالعزيز ابو شباب AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد حسن احمد ابو عمره AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد خليل امين الاطرش AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد رضوان فليح المواجده AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد سالم حسان رزق AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد صبيح سالم بلاونه AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد عباسي احمد عباسي AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد عبدالرزاق حمدان ابو قرشين AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد عدنان منصور رزق AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد عطاالله احمد برهم AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد علي عبدالكريم بني هاني AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد علي عيسى عباسي AU: -0.00666666666674 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد عمادالدين سعيد حسن AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد عوده مسلم الزيديين AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد فايز حمدان ابوقرشين AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد فايز عوض علان AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد مازن خليل عبدالعاطي AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد محمود سلمان عويمر AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد مدين صالح الرفوع AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمد منصور حمدان ابو رزق AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمود شفيق حسين ابراهيم AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- محمود نصار حمدان ابوقرشين AU: -0.0033333333335 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مراد عبدالرزاق حمدان ابو قرشين AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مشعل سالم علي الزناتيت AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مصطفى عواد بكري حسين AU: -0.0033333333335 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مصطفى فرج حمدان ابو قرشين AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- مصعب احمد فرج ابوقرشين AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- معاز شعبان سيد احمد AU: -0.003333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- معين فتحي احمد المغربي AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- منصور محمد منصور النيف AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- نعمان عطوه حسان العبيد AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- نور جبرئيل عبدالرحمن محمد AU: -0.003333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- نورالدين عماد هلال احمد AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- هاشم علي حماد الترابين AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- هاني محمد عليان عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- هيثم ثامر حميدان عيد AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- هيثم سمير محمد صبح AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- وائل علي صالح النعيمات AU: -0.00333333333337 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- وائل نايف عبدالكريم القراله AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- وسام سطام عليان جبر AU: -0.00666666666669 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- وسيم عصمت محمد الحمران AU: -60 — SALARY!AT withholds 0 for a worker whose voucher ledger (السلف المصدر) holds 60 JOD: the manual advance column left vouchers undeducted (تحقق برمجي «دورة السلف» — AR carries no VLOOKUP/SUMIF, the file's Σ withheld 25,750 ≠ 19,280 vouchered); the engine deducts the seeded vouchers (spec §2.9), so AU differs by exactly the vouchers. File rule, not an engine defect.
- وليد علي عوض الله عيد AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- وليد محمد احمد عبدالرزاق AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- وليد محمد جمعه محمد AU: -0.01 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- يامن محمد عليان عيد AU: -0.00333333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- يحيى محمد حسين منسي AU: -0.0066666666667 (display precision — |Δ| < 0.01, the cell's INV-6 scale)
- يوسف عبد جوده سدر AU: -0.0033333333334 (display precision — |Δ| < 0.01, the cell's INV-6 scale)

## Exceptions (PD-401 item 5)

- applied: 358
- accepted (خاصة / declared_region): 143
- unmatched (no line introduced): 2
- errors: 0
- unmatched: D117 خالد علي عوض الله عيد D — no file value to apply
- unmatched: D282 كايد محمد عبدالله ابو ارقيبه D — no file value to apply

## Line collection

- lines collected: 912
- notes: 18
- no slip · خالد علي عوض الله عيد: the run produced no payslip
- no slip · علاءالدين فؤاد محمود حسين: the run produced no payslip
- no slip · عماد خالد مصطفى الضمور: the run produced no payslip
- no slip · عمار خالد مصطفى الصقور: the run produced no payslip
- no slip · كايد محمد عبدالله ابو ارقيبه: the run produced no payslip
- no slip · ماجد عبدالكريم عبدربه العبيسات: person not seeded (AP)
- no slip · ماجد عبدالكريم عبدربه العبيسات: person not seeded (AU)
- no slip · محمد احمد عساف: the run produced no payslip
- no slip · محمد بلال ابراهيم الاشقر: the run produced no payslip
- no slip · محمود اسحق فرهود عيد: the run produced no payslip
- settle failed · خالد علي عوض الله عيد: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000212 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them
- settle failed · علاءالدين فؤاد محمود حسين: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000433 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them
- settle failed · عماد خالد مصطفى الضمور: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000445 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them
- settle failed · عمار خالد مصطفى الصقور: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000449 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them
- settle failed · كايد محمد عبدالله ابو ارقيبه: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000516 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them
- settle failed · محمد احمد عساف: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000546 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them
- settle failed · محمد بلال ابراهيم الاشقر: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000554 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them
- settle failed · محمود اسحق فرهود عيد: ValidationFailed: no payable slips to assemble for person PRSN0000000000000000000675 (cycle PAYC2026041300000000000308); a settlement aggregates slips a run produced, it never invents them

## Input notes

- leave ledgers recorded (not seeded as requests): 0
- channels mapped to cash (name not known): none
- seeding note: محمد عبدالرؤوف جمال خليل: error: conflicting key value violates exclusion constraint "punch_pair_effective_segments_do_not_overlap"
- seeding note: نذير محمد عبدالجابر الرمحي: error: attendance_record ATRF310ec0af8421f528903bc0: an attended day needs at least one effective segment (PD-673 R1)
- seeding note: ماجد عبدالكريم عبدربه العبيسات: error: attendance_record ATRF11796fedc24966f54f8ac1: an attended day needs at least one effective segment (PD-673 R1)
- seeding note: cycle participant خالد علي عوض الله عيد: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant علاءالدين فؤاد محمود حسين: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant عماد خالد مصطفى الضمور: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant عمار خالد مصطفى الصقور: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant كايد محمد عبدالله ابو ارقيبه: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant محمد احمد عساف: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant محمد بلال ابراهيم الاشقر: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant محمود اسحق فرهود عيد: no personal_daily_rate in the fixture — not registered (a (d) row, never a silent zero)
- seeding note: cycle participant ماجد عبدالكريم عبدربه العبيسات: person not seeded
