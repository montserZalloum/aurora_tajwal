/** Stable display label for commercial contracts, shared by API read models. */
export function commercialContractLabelSql(contractAlias: string, clientAlias: string): string {
  const base = `COALESCE(NULLIF(btrim(${contractAlias}.contract_number), ''), ` +
    `${clientAlias}.name_ar || ' — من ' || ${contractAlias}.valid_from::text)`
  return `CASE WHEN EXISTS (
    SELECT 1 FROM commercial_contract label_sibling
     WHERE label_sibling.client_id = ${contractAlias}.client_id
       AND label_sibling.id <> ${contractAlias}.id
       AND daterange(label_sibling.valid_from, label_sibling.valid_to, '[)')
           && daterange(${contractAlias}.valid_from, ${contractAlias}.valid_to, '[)')
       AND COALESCE(NULLIF(btrim(label_sibling.contract_number), ''),
             ${clientAlias}.name_ar || ' — من ' || label_sibling.valid_from::text) = ${base}
  ) THEN ${base} || ' (' || ${contractAlias}.valid_from::text || ' – ' ||
    COALESCE(${contractAlias}.valid_to::text, 'مستمر') || ')'
  ELSE ${base} END`
}
