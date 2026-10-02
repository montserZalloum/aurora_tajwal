import * as p4 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-e2elib/tools/e2e/actions/p4.ts'
import{openActor,writeJson,classifyFailure}from'./qb-lib.ts'
const s=await openActor('U-104');const out=[]
try{
 for(const [month,aliases]of [['2026-06',['QP1-E01','QP1-E02']],['2026-07',['QP1-E01','QP1-E02','QP1-E03','QP1-E04','QP1-E06']]]as const){
  for(const alias of aliases){
   try{const slip=await p4.readPayslip(s.page,{person:alias,month},{config:s.config,evidence:'shot',evidenceKey:`QB30-P4-${month}-${alias}`});out.push({alias,month,slip})}
   catch(e){out.push({alias,month,error:{failureClass:classifyFailure(e),message:e instanceof Error?e.message:String(e)}})}
   writeJson('QB30-P4-slips.json',out)
  }
 }
 console.log(JSON.stringify(out.map(x=>({alias:x.alias,month:x.month,status:(x as any).slip?.status,error:(x as any).error,lineCount:(x as any).slip?.lines?.length,net:(x as any).slip?.net})),null,2))
}finally{await s.close()}
