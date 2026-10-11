import {loadConfig} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import {readonlyQuery} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/sql.js'
const config=loadConfig();if(config.expectedDb!=='tajwal_qa_phosphate')throw new Error('refuses wrong QA database')
const sql=`SELECT json_agg(json_build_object('account',ua.login,'roles',roles.codes) ORDER BY ua.login)::text FROM (
 SELECT ua.id,ua.login,array_agg(r.code ORDER BY r.code) AS codes
 FROM user_account ua JOIN user_role ur ON ur.user_account_id=ua.id JOIN role r ON r.id=ur.role_id
 WHERE ua.login IN ('U-104','U-112','U-121','U-133','U-140','U-152','U-171') AND ur.withdrawn_at IS NULL AND (ur.valid_to IS NULL OR ur.valid_to>=CURRENT_DATE)
 GROUP BY ua.id,ua.login
) roles JOIN user_account ua ON ua.id=roles.id`
const result=readonlyQuery(sql,{name:'phos-seed-role-readback',config}).result.trim();process.stdout.write(result+'\n')
