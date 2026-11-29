import { describe, expect, it } from 'vitest';
import { permissionsFor } from '@/lib/contracts';
import { groupedNav, homeForRole, navFor } from '@/components/shell/nav';

const hrefs = (role: Parameters<typeof permissionsFor>[0]) => navFor(permissionsFor(role), role).map((i) => i.href);

describe('outpatient flow in the sidebar', () => {
  it('gives the pharmacist the queue, visit tracker, find patient and flags, starting at the queue', () => {
    expect(hrefs('pharmacist')).toEqual(['/queues', '/visits', '/scan', '/flags']);
    expect(homeForRole('pharmacist', permissionsFor('pharmacist'))).toBe('/queues');
    expect(groupedNav(navFor(permissionsFor('pharmacist'), 'pharmacist'), 'pharmacist')[0].group).toBe('Arrival');
  });

  it('shows the outpatient queue to every role that works a stage', () => {
    for (const r of ['records_clerk', 'nurse', 'doctor', 'lab', 'pharmacist'] as const) expect(hrefs(r)).toContain('/queues');
  });

  it('shows the visit tracker to staff and the auditor, not the admin', () => {
    for (const r of ['records_clerk', 'nurse', 'doctor', 'lab', 'pharmacist', 'auditor'] as const) expect(hrefs(r)).toContain('/visits');
    expect(hrefs('admin')).not.toContain('/visits');
  });

  it('keeps each role landing page', () => {
    expect(homeForRole('doctor', permissionsFor('doctor'))).toBe('/wards');
    expect(homeForRole('lab', permissionsFor('lab'))).toBe('/scan');
    expect(homeForRole('records_clerk', permissionsFor('records_clerk'))).toBe('/register');
  });
});
