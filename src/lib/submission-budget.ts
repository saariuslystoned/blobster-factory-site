/** Hourly cap for accepted community template submissions. */
export const HOURLY_SUBMISSION_CAP = 30;

const CAP_ERROR = 'Submission queue is at hourly capacity. Try again shortly.';
const BUSY_ERROR = 'Queue busy; retry in a moment.';
const DUPLICATE_ERROR = 'This exact template manifest is already in the review queue.';

export interface BudgetStore {
  getVersioned(key: string): Promise<{ value: unknown; revision: string | null } | null>;
  compareAndSet(
    key: string,
    expectedRevision: string | null,
    value: unknown,
  ): Promise<{ applied: boolean }>;
  delete(key: string): Promise<boolean>;
}

export type SubmissionBudgetResult = { ok: true } | { ok: false; error: string };

function readCount(value: unknown): number {
  if (typeof value !== 'object' || value === null) return 0;
  const count = Reflect.get(value, 'count');
  return typeof count === 'number' && Number.isFinite(count) ? count : 0;
}

/**
 * Reserve one hourly slot for a new manifest.
 * A duplicate or a full queue does not consume a slot, and a rejected
 * duplicate claim is released so the same manifest can be retried later.
 */
export async function claimSubmissionBudget(
  store: BudgetStore,
  digest: string,
  now = Date.now(),
): Promise<SubmissionBudgetResult> {
  const duplicateKey = `duplicate:${digest}`;
  const claimed = await store.compareAndSet(duplicateKey, null, { at: now });
  if (!claimed.applied) {
    return { ok: false, error: DUPLICATE_ERROR };
  }

  const rateKey = `hour:${Math.floor(now / 3_600_000)}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const current = await store.getVersioned(rateKey);
    const count = readCount(current?.value);
    if (count >= HOURLY_SUBMISSION_CAP) {
      await store.delete(duplicateKey);
      return { ok: false, error: CAP_ERROR };
    }
    const cas = await store.compareAndSet(rateKey, current?.revision ?? null, { count: count + 1 });
    if (cas.applied) return { ok: true };
  }

  await store.delete(duplicateKey);
  return { ok: false, error: BUSY_ERROR };
}
