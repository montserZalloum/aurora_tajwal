-- Give existing lists a human label before requiring one on future writes.
ALTER TABLE price_list ADD COLUMN name_ar TEXT;

UPDATE price_list AS pl
   SET name_ar = 'قائمة أسعار ' || c.name_ar
  FROM commercial_contract AS cc
  JOIN client AS c ON c.id = cc.client_id
 WHERE cc.id = pl.commercial_contract_id;

UPDATE price_list SET name_ar = code WHERE name_ar IS NULL;

ALTER TABLE price_list ALTER COLUMN name_ar SET NOT NULL;
ALTER TABLE price_list ALTER COLUMN name_ar SET DEFAULT 'قائمة أسعار';
ALTER TABLE price_list ADD CONSTRAINT price_list_name_ar_not_blank CHECK (length(btrim(name_ar)) > 0);
