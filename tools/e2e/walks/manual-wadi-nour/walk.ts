import { ROLES, STAGES, STEPS, REP_PASSWORD } from './steps.js'
import type { WalkDefinition } from '../_presenter/types.js'
export const WALK: WalkDefinition = { slug: 'manual_wadi_nour', roles: ROLES, stages: STAGES, steps: STEPS, repPassword: REP_PASSWORD,
 cover: {kind:'cover', subtitle:'دليل تشغيلي للمستخدم النهائي — عرض حيّ', title:'دورة شهر كامل في نظام تجوال', lines:['نتابع «رائد الوادي» حتى إقفال راتب أيلول 2026.','في كل خطوة: من يعمل، ولماذا، وماذا نفعل، ولمن نسلّم العمل بعدها.','→ التالي · ← السابق · P تلقائي · H إخفاء البطاقة']},
 end: {kind:'end', title:'أُقفلت دورة أيلول', lines:['اكتملت الدورة من العميل حتى الصرف والإقفال.','صافي راتب رائد الوادي: 720.0875 دينار.']}
}
