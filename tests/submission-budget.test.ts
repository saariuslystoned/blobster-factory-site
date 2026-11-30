import test from 'node:test';
import assert from 'node:assert/strict';
import { claimSubmissionBudget, HOURLY_SUBMISSION_CAP } from '../src/lib/submission-budget.ts';

interface Row {
  value: unknown;
  revision: string;
}

function memoryStore() {
  let rev = 0;
  const rows = new Map<string, Row>();
  return {
    rows,
    async getVersioned(key: string) {
      const row = rows.get(key);
      return row ? { value: row.value, revision: row.revision } : null;
    },
    async compareAndSet(key: string, expectedRevision: string | null, value: unknown) {
      const current = rows.get(key)?.revision ?? null;
      if (current !== expectedRevision) return { applied: false };
      rev += 1;
      rows.set(key, { value, revision: String(rev) });
      return { applied: true };
    },
    async delete(key: string) {
      return rows.delete(key);
    },
  };
}

function countOf(store: ReturnType<typeof memoryStore>): number {
  const row = store.rows.get('hour:0');
  if (!row || typeof row.value !== 'object' || row.value === null) return 0;
  const count = Reflect.get(row.value, 'count');
  return typeof count === 'number' ? count : 0;
}

test('a rejected duplicate does not consume an hourly submission slot', async () => {
  const store = memoryStore();
  const first = await claimSubmissionBudget(store, 'digest-a', 0);
  const duplicate = await claimSubmissionBudget(store, 'digest-a', 0);
  assert.equal(first.ok, true);
  assert.equal(duplicate.ok, false);
  if (!duplicate.ok) {
    assert.match(duplicate.error, /already in the review queue/);
  }
  assert.equal(countOf(store), 1);
  const retry = await claimSubmissionBudget(store, 'digest-b', 0);
  assert.equal(retry.ok, true);
  assert.equal(countOf(store), 2);
});

test('a full queue releases the duplicate claim and stops at the cap', async () => {
  const store = memoryStore();
  for (let i = 0; i < HOURLY_SUBMISSION_CAP; i += 1) {
    const result = await claimSubmissionBudget(store, `digest-${i}`, 0);
    assert.equal(result.ok, true, `slot ${i}`);
  }
  const overflow = await claimSubmissionBudget(store, 'digest-overflow', 0);
  assert.equal(overflow.ok, false);
  if (!overflow.ok) assert.match(overflow.error, /hourly capacity/);
  assert.equal(countOf(store), HOURLY_SUBMISSION_CAP);
  assert.equal(store.rows.has('duplicate:digest-overflow'), false);
});

test('a contested hourly counter releases the duplicate claim', async () => {
  const store = memoryStore();
  store.compareAndSet = async (key, expectedRevision, value) => {
    if (key.startsWith('hour:')) return { applied: false };
    const current = store.rows.get(key)?.revision ?? null;
    if (current !== expectedRevision) return { applied: false };
    store.rows.set(key, { value, revision: '1' });
    return { applied: true };
  };
  const result = await claimSubmissionBudget(store, 'digest-busy', 0);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.error, /Queue busy/);
  assert.equal(store.rows.has('duplicate:digest-busy'), false);
  assert.equal(store.rows.has('hour:0'), false);
});
