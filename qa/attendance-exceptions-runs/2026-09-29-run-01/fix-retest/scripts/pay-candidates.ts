import { loadConfig, readonlyQuery } from '@tajwal/e2e'
const config=loadConfig()
const sql=`SELECT json_agg(json_build_object('month',st.period_ref,'channel',pi.channel,'amount',pi.amount::text,'instruction_status',pi.status,'filed',pi.payment_file_id IS NOT NULL)) FROM payment_instruction pi JOIN settlement st ON st.id=pi.settlement_id WHERE pi.amount>0 AND pi.status='normal' AND pi.payment_file_id IS NULL`
process.stdout.write(readonlyQuery(sql,{name:'RT-P10-positive-candidates-all-periods',config}).result.trim()+'\n')
