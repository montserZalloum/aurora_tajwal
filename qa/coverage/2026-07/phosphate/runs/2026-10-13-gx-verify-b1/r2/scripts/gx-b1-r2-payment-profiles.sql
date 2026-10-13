BEGIN READ ONLY;
SELECT COALESCE(json_agg(json_build_object(
  'alias', regexp_replace(p.name_ar, '^موظف اختبار ', ''),
  'channel', dp.channel,
  'bankLookupPresent', dp.bank_id IS NOT NULL,
  'ibanPresent', NULLIF(trim(dp.iban), '') IS NOT NULL,
  'accountNamePresent', NULLIF(trim(dp.account_name_en), '') IS NOT NULL,
  'walletProviderPresent', NULLIF(trim(dp.wallet_provider), '') IS NOT NULL,
  'walletPhonePresent', NULLIF(trim(dp.wallet_phone), '') IS NOT NULL,
  'validFrom', dp.valid_from,
  'validTo', dp.valid_to
) ORDER BY regexp_replace(p.name_ar, '^موظف اختبار ', '')), '[]'::json)::text
FROM person p
LEFT JOIN LATERAL (
  SELECT d.* FROM person_disbursement_profile d
   WHERE d.person_id=p.id AND d.valid_from <= DATE '2026-07-31'
     AND (d.valid_to IS NULL OR d.valid_to > DATE '2026-07-01')
   ORDER BY d.valid_from DESC LIMIT 1
) dp ON true
WHERE p.name_ar LIKE 'موظف اختبار E%' AND regexp_replace(p.name_ar, '^موظف اختبار ', '') IN
  ('E04','E05','E12','E16','E18','E20','E25','E27','E37','E39','E40');
ROLLBACK;
