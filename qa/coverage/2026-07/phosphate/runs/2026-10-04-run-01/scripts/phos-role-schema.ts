import {loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import {readonlyQuery} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('refuses wrong QA database')
const result=readonlyQuery(`SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' AND (table_name ILIKE '%role%' OR table_name IN ('user_account','user_role_grant','user_grant')) ORDER BY table_name,ordinal_position`,{name:'phos-seed-role-schema',config}).result.trim();process.stdout.write(result+'\n')
