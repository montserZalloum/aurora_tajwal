import { ROLES, REP_PASSWORD } from '../../_presenter/roles.js'
import { STAGES, STEPS } from './steps.js'
import type { WalkDefinition } from '../../_presenter/types.js'

export const WALK: WalkDefinition = {
  slug: 'features_shifts', roles: ROLES, repPassword: REP_PASSWORD,
  stages: STAGES, steps: STEPS, defaultFrom: '1.1',
  cover: { kind: 'cover', title: 'نتعلّم الشفتات', subtitle: 'الفوسفات، تموز 2026', lines: ['نقرأ الأطقم، نبني جداولها، ونضع الموظفين عليها.', 'ثم نعلن العدد ونرى أثر الإعداد في الشاشات.'] },
  end: { kind: 'end', title: 'الإعداد جاهز للمراجعة', lines: ['الأنواع والدورات والأنماط محفوظة.', 'الإسناد والمطلوب وفروقات الروستر تعرض أثرها.', 'نقل الموظف يحتاج إسناداً جديداً بتاريخ سريان.'] },
}
