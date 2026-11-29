import { describe, expect, it } from 'vitest';
import { ACTIONS, MATRIX, ROLES, can, orderActPermission, permissionsFor, type Action, type Role } from '@/lib/contracts';

const Y: Record<Action, Role[]> = {
  'ward.view': ['nurse', 'doctor', 'records_clerk'],
  'patient.search': ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist'],
  'identity.verify': ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist'],
  'identity.override': ['nurse', 'doctor', 'records_clerk'],
  'identity.profile.edit': ['nurse', 'doctor', 'records_clerk'],
  'photo.view': ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist'],
  'photo.capture': ['nurse', 'records_clerk'],
  'wristband.issue': ['nurse', 'records_clerk'],
  'summary.view': ['nurse', 'doctor'],
  'identifiers.reveal': ['doctor', 'records_clerk'],
  'link.suggest': ['nurse', 'doctor', 'records_clerk', 'lab'],
  'link.decide': ['doctor', 'records_clerk'],
  'link.undo': ['doctor', 'records_clerk'],
  'order.view': ['nurse', 'doctor', 'lab', 'pharmacist'],
  'order.act.medication': ['nurse', 'doctor', 'pharmacist'],
  'order.act.lab': ['nurse', 'doctor', 'lab'],
  'order.act.imaging': ['doctor', 'lab'],
  'watchdog.override': ['nurse', 'doctor', 'lab'],
  'watchdog.review': ['doctor', 'auditor'],
  'summary.generate_ai': ['nurse', 'doctor'],
  'ai.explain': ['nurse', 'doctor'],
  'import.run': ['records_clerk', 'admin'],
  'audit.view': ['admin', 'auditor'],
  'users.manage': ['admin'],
  'duplicate.decide': ['doctor', 'records_clerk'],
  'flag.view': ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist'],
  'flag.resolve': ['doctor', 'records_clerk'],
  'queue.call': ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist'],
  'case_review.run': ['doctor', 'records_clerk'],
  'impact.view': ['doctor', 'records_clerk', 'admin', 'auditor'],
  'admission.transfer': ['nurse', 'doctor', 'records_clerk'],
  'admission.discharge': ['doctor'],
  'monitoring.view': ['doctor', 'records_clerk', 'admin', 'auditor'],
  'note.view': ['nurse', 'doctor'],
  'note.write': ['nurse', 'doctor'],
  'visit.view': ['nurse', 'doctor', 'records_clerk', 'lab', 'pharmacist', 'auditor'],
};

describe('RBAC matrix (architecture section 5)', () => {
  const cases = ROLES.flatMap((role) => ACTIONS.map((action) => [role, action, Y[action].includes(role)] as const));
  it.each(cases)('%s / %s -> %s', (role, action, allowed) => {
    expect(can(role, action)).toBe(allowed);
  });

  it('has no extra or duplicate grants', () => {
    for (const role of ROLES) {
      expect(new Set(MATRIX[role]).size).toBe(MATRIX[role].length);
      expect([...MATRIX[role]].sort()).toEqual(ACTIONS.filter((a) => Y[a].includes(role)).sort());
    }
  });

  it('admin has no clinical access', () => {
    expect(permissionsFor('admin').sort()).toEqual(['audit.view', 'impact.view', 'import.run', 'monitoring.view', 'users.manage']);
  });

  it('auditor only reviews', () => {
    expect(permissionsFor('auditor').sort()).toEqual(['audit.view', 'impact.view', 'monitoring.view', 'visit.view', 'watchdog.review']);
  });

  it('pharmacist dispenses and runs the pharmacy queue, nothing else clinical', () => {
    expect(permissionsFor('pharmacist').sort()).toEqual(
      ['flag.view', 'identity.verify', 'order.act.medication', 'order.view', 'patient.search', 'photo.view', 'queue.call', 'visit.view'],
    );
    expect(can('pharmacist', 'summary.view')).toBe(false);
    expect(can('pharmacist', 'order.act.lab')).toBe(false);
    expect(can('pharmacist', 'ward.view')).toBe(false);
  });

  it('nurses cannot decide or undo links', () => {
    expect(can('nurse', 'link.decide')).toBe(false);
    expect(can('nurse', 'link.undo')).toBe(false);
  });

  it('unknown role and unknown action are denied', () => {
    expect(can('janitor' as Role, 'ward.view')).toBe(false);
    expect(can('doctor', 'everything' as Action)).toBe(false);
  });

  it('maps order kinds to act permissions', () => {
    expect(orderActPermission('medication')).toBe('order.act.medication');
    expect(orderActPermission('lab')).toBe('order.act.lab');
    expect(orderActPermission('imaging')).toBe('order.act.imaging');
  });
});
