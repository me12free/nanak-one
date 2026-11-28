import type { ImportInput, ImportResult } from '@/lib/contracts';
import type { Session } from '@/lib/auth/types';
import { assertCan } from '@/lib/rbac/guard';
import { getAdapter, importRecords } from '@/lib/adapters';

export async function runImport(s: Session, input: ImportInput): Promise<ImportResult> {
  assertCan(s, 'import.run');
  const adapter = getAdapter(input.adapter);
  return importRecords(adapter.parse(input.payload, { mapping: input.mapping }), {
    adapter: input.adapter,
    actor: { userId: s.userId, role: s.role, requestId: s.requestId },
    startedBy: s.userId,
  });
}
