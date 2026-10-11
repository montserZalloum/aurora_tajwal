# لقطة بيئة التطوير — 2026-09-26

كل استعلام أدناه نُفّذ على `tajwal_dev` عبر `psql -X -A` بعد تحميل `.env`، مع `PGOPTIONS='-c default_transaction_read_only=on'`. كلها `SELECT` فقط. لا تُحفظ سلسلة الاتصال أو أسرارها. الجداول لا تحمل `tenant_id` هنا؛ النطاق القانوني في هذه اللقطة هو `legal_entity_id=00000000000000000000000000`. هذه آخر مشاهدة، لا وعد ببقاء الحالة.

النتيجة: 11 عميلاً، 11 موقعاً، 40 قسماً، 728 شخصاً، 747 عقد عمل، 16 فترة محاسبية، 4 تشغيلات رواتب. شركة مناجم الفوسفات الأردنية نشطة ومرتبطة بموقع الفوسفات — الشيدية وخمسة أقسام. قسم التعدين — شفت A / يوليو 2026 فترة `open` بلا تشغيل راتب، و12 عقد شفتات نشط في هذا القسم. الأربعة المرشحون للفحص فقط: أرقام `80231`، `80287`، `80400`، `80739`؛ أشخاص وعقود نشطة، أجر `hourly` قديم، اشتراك الضمان ووعاؤه موجودان. لا دليل هنا على نوع روسترهم أو بصماتهم أو تطابقهم مع QA-E01…E04. الحسابات U-140/U-133/U-104/U-152 نشطة بأدوار project_manager/hr/payroll_accountant/super_admin، على التوالي.

## نصوص SQL التي نُفذت

```sql
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('tenant','client','site','department','person','employment_contract','accounting_period','payroll_run','users','user_account') ORDER BY table_name;

SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('client','site','department','person','employment_contract','accounting_period','payroll_run','user_account') AND column_name IN ('id','tenant_id','client_id','site_id','department_id','person_id','employee_number','status','period','period_month','month','year','effective_from','effective_to','valid_from','valid_to','pay_rate_kind','attendance_type','role','role_code','email','name_ar','number') ORDER BY table_name,column_name;

SELECT table_name,string_agg(column_name, ', ' ORDER BY ordinal_position) AS columns FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('client','site','department','person','employment_contract','accounting_period','payroll_run','user_account') GROUP BY table_name ORDER BY table_name;

SELECT current_database() AS db, (SELECT count(*) FROM client) AS clients, (SELECT count(*) FROM site) AS sites, (SELECT count(*) FROM department) AS departments, (SELECT count(*) FROM person) AS persons, (SELECT count(*) FROM employment_contract) AS contracts, (SELECT count(*) FROM accounting_period) AS periods, (SELECT count(*) FROM payroll_run) AS payroll_runs;

SELECT c.id,c.legal_entity_id,c.name_ar,c.status,count(DISTINCT s.id) AS sites,count(DISTINCT d.id) AS departments,count(DISTINCT ec.person_id) AS contracted_people FROM client c LEFT JOIN site s ON s.client_id=c.id LEFT JOIN department d ON d.site_id=s.id LEFT JOIN employment_contract ec ON ec.site_id=s.id GROUP BY c.id,c.legal_entity_id,c.name_ar,c.status ORDER BY c.name_ar;

SELECT c.name_ar AS client_name,s.id AS site_id,s.name_ar AS site_name,d.id AS department_id,d.name_ar AS department_name,ec.attendance_type,ec.pay_rate_kind,ec.status AS contract_status,count(DISTINCT ec.person_id) AS people FROM site s JOIN client c ON c.id=s.client_id LEFT JOIN department d ON d.site_id=s.id LEFT JOIN employment_contract ec ON ec.department_id=d.id GROUP BY c.name_ar,s.id,s.name_ar,d.id,d.name_ar,ec.attendance_type,ec.pay_rate_kind,ec.status ORDER BY c.name_ar,s.name_ar,d.name_ar,ec.attendance_type;

SELECT ap.id,ap.department_id,ap.year_month,ap.status,count(pr.id) AS runs,string_agg(DISTINCT pr.version_kind || ':' || pr.status, ', ') AS run_states FROM accounting_period ap LEFT JOIN payroll_run pr ON pr.accounting_period_id=ap.id GROUP BY ap.id,ap.department_id,ap.year_month,ap.status ORDER BY ap.year_month DESC,ap.department_id LIMIT 40;

SELECT p.id,p.master_job_number,p.status AS person_status,ec.id AS contract_id,d.name_ar AS department_name,ec.attendance_type,ec.pay_rate_kind,ec.status AS contract_status,ec.effective_from,ec.effective_to,p.ss_enrolled,(p.ss_registered_wage IS NOT NULL) AS ss_wage_present FROM person p JOIN employment_contract ec ON ec.person_id=p.id JOIN department d ON d.id=ec.department_id JOIN site s ON s.id=d.site_id JOIN client c ON c.id=s.client_id WHERE c.name_ar='شركة مناجم الفوسفات الأردنية' AND ec.attendance_type='شفتات' AND ec.status='active' ORDER BY d.name_ar,p.master_job_number LIMIT 12;

SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%role%' ORDER BY table_name;

SELECT table_name,string_agg(column_name, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='public' AND table_name IN ('role','user_role') GROUP BY table_name ORDER BY table_name;

SELECT ua.id,ua.login,ua.status,string_agg(r.code, ', ' ORDER BY r.code) AS roles FROM user_account ua JOIN user_role ur ON ur.user_account_id=ua.id JOIN role r ON r.id=ur.role_id WHERE ua.status='active' AND ur.withdrawn_at IS NULL AND (ur.valid_from IS NULL OR ur.valid_from<=CURRENT_DATE) AND (ur.valid_to IS NULL OR ur.valid_to>CURRENT_DATE) AND r.code IN ('super_admin','project_manager','hr','payroll_accountant') GROUP BY ua.id,ua.login,ua.status ORDER BY ua.id LIMIT 20;
```

السجلات المدخلة من ملفات شركة فعلية مقابل بيانات seed أو تجريبية لم تُصنّف فردياً في قاعدة التطوير؛ لا تُنسب الأرقام المرشحة إلى مصدر بعينه قبل التحقق. اختيار شهر تشغيل حي يحتاج فحص جديد، فشهر يوليو تاريخي بالنسبة للواجهة الحالية وقد تقيده نافذة P-2.
