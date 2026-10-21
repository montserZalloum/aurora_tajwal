import type { Role } from './presenter.js';
import type { RoleKey } from './types.js';
export const REP_PASSWORD = 'WadiNour-Rep-2026!';
export const ROLES: Record<RoleKey, Role> = {
    admin: { key: 'admin', title: 'مدير النظام', short: 'نظ', login: 'U-152', color: '#475569', realm: 'staff' },
    hr: { key: 'hr', title: 'الموارد البشرية', short: 'مب', login: 'U-133', color: '#7c3aed', realm: 'staff' },
    pm: { key: 'pm', title: 'مدير المشروع', short: 'مم', login: 'U-140', color: '#0369a1', realm: 'staff' },
    sup: { key: 'sup', title: 'مشرف الموقع', short: 'مش', login: 'U-121', color: '#b45309', realm: 'staff' },
    head: { key: 'head', title: 'رئيس القسم', short: 'رق', login: 'U-112', color: '#be123c', realm: 'staff' },
    rep: { key: 'rep', title: 'ممثل العميل', short: 'عم', login: 'gp.rep', color: '#0f766e', realm: 'external' },
    pay: { key: 'pay', title: 'محاسب الرواتب', short: 'رو', login: 'U-104', color: '#15803d', realm: 'staff' },
};
