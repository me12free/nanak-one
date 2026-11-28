import type { Action, OrderKind, Role } from './enums';

export const MATRIX: Readonly<Record<Role, readonly Action[]>> = {
  nurse: [
    'ward.view',
    'patient.search',
    'identity.verify',
    'identity.override',
    'identity.profile.edit',
    'photo.view',
    'photo.capture',
    'wristband.issue',
    'summary.view',
    'link.suggest',
    'order.view',
    'order.act.medication',
    'order.act.lab',
    'watchdog.override',
    'summary.generate_ai',
    'ai.explain',
    'flag.view',
    'queue.call',
    'admission.transfer',
  ],
  doctor: [
    'ward.view',
    'patient.search',
    'identity.verify',
    'identity.override',
    'identity.profile.edit',
    'photo.view',
    'summary.view',
    'identifiers.reveal',
    'link.suggest',
    'link.decide',
    'link.undo',
    'order.view',
    'order.act.medication',
    'order.act.lab',
    'order.act.imaging',
    'watchdog.override',
    'watchdog.review',
    'summary.generate_ai',
    'ai.explain',
    'duplicate.decide',
    'flag.view',
    'flag.resolve',
    'case_review.run',
    'impact.view',
    'admission.transfer',
    'admission.discharge',
  ],
  records_clerk: [
    'ward.view',
    'patient.search',
    'identity.verify',
    'identity.override',
    'identity.profile.edit',
    'photo.view',
    'photo.capture',
    'wristband.issue',
    'identifiers.reveal',
    'link.suggest',
    'link.decide',
    'link.undo',
    'import.run',
    'duplicate.decide',
    'flag.view',
    'flag.resolve',
    'queue.call',
    'case_review.run',
    'impact.view',
    'admission.transfer',
  ],
  lab: [
    'patient.search',
    'identity.verify',
    'photo.view',
    'link.suggest',
    'order.view',
    'order.act.lab',
    'order.act.imaging',
    'watchdog.override',
    'flag.view',
    'queue.call',
  ],
  admin: ['import.run', 'audit.view', 'users.manage', 'impact.view'],
  auditor: ['watchdog.review', 'audit.view', 'impact.view'],
};

export function can(role: Role, action: Action): boolean {
  return MATRIX[role]?.includes(action) ?? false;
}

export function permissionsFor(role: Role): Action[] {
  return [...(MATRIX[role] ?? [])];
}

export function orderActPermission(kind: OrderKind): Action {
  return kind === 'medication' ? 'order.act.medication' : kind === 'lab' ? 'order.act.lab' : 'order.act.imaging';
}
