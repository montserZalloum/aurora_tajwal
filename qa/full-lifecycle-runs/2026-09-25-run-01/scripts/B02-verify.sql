SELECT json_build_object(
        'client', (SELECT json_build_object('code', code, 'name_ar', name_ar, 'status', status) FROM client WHERE code='QA-PHX'),
        'commercial_contract', (SELECT json_build_object('code', cc.code, 'valid_from', cc.valid_from, 'price_list_id', cc.price_list_id, 'billable_default', cc.billable_default, 'client_approval_enabled', cc.client_approval_enabled) FROM commercial_contract cc JOIN client c ON c.id=cc.client_id WHERE c.code='QA-PHX' AND cc.code='QA-PHX-CC-01'),
        'site', (SELECT json_build_object('code', s.code, 'timezone', s.timezone, 'client_code', c.code) FROM site s JOIN client c ON c.id=s.client_id WHERE s.code='QA-PHX-S1'),
        'department', (SELECT json_build_object('code', d.code, 'opened_on', d.opened_on, 'outside_base_contract', d.outside_base_contract, 'site_code', s.code) FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='QA-PHX-D1'),
        'job_title', (SELECT json_build_object('code', code, 'name_ar', name_ar, 'is_billing_title', is_billing_title) FROM job_title WHERE code='QA-PHX-JT-01'),
        'grade', (SELECT json_build_object('code', g.code, 'name_ar', g.name_ar, 'title_code', j.code) FROM grade g JOIN job_title j ON j.id=g.job_title_id WHERE g.code='QA-PHX-G-01')
      );
