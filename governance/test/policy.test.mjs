import { test } from 'node:test';
import assert from 'node:assert/strict';
import { humanAccepted, mergeRule, reviewsOf, reviewStatus, validateMergePolicy } from '../gate/policy.mjs';

const GATES = { G1: { verifies: 'unit', steps: [] }, G2: { verifies: 'integration', steps: [] }, G3: { steps: [] } };
const POLICY = {
  low: { gate: 'G1' },
  medium: { gate: 'G2', reviews: { any: 1 } },
  high: { gate: 'G2', reviews: { agent: 1, human: 1 } },
  critical: { gate: 'G2', reviews: { agent: 2, human: 1 } },
};
const fail = (msg) => {
  throw new Error(msg);
};

test('a merge policy must cover every risk level with known gates and review counts', () => {
  validateMergePolicy(POLICY, GATES, fail);
  const without = (risk) => Object.fromEntries(Object.entries(POLICY).filter(([k]) => k !== risk));
  for (const [policy, message] of [
    [[], /must be an object/],
    [without('critical'), /no rule for critical risk/],
    [{ ...POLICY, severe: { gate: 'G1' } }, /"severe" is not a risk level/],
    [{ ...POLICY, low: { gate: 'G9' } }, /must name a configured gate/],
    [{ ...POLICY, low: { gate: 'G3' } }, /needs "verifies"/],
    [{ ...POLICY, low: { gate: 'G1', approvals: 1 } }, /unknown key "approvals"/],
    [{ ...POLICY, low: { gate: 'G1', reviews: { bot: 1 } } }, /"bot" must be one of/],
    [{ ...POLICY, low: { gate: 'G1', reviews: { any: 1.5 } } }, /whole number/],
  ]) {
    assert.throws(() => validateMergePolicy(policy, GATES, fail), message);
  }
  assert.deepEqual(mergeRule({ merge_policy: POLICY }, 'high'), { gate: 'G2', reviews: { any: 0, agent: 1, human: 1 }, from_profile: false });
  // "profile" takes the verifier count of the task's profile, 1 without one.
  const byProfile = { ...POLICY, medium: { gate: 'G2', reviews: { any: 'profile', human: 1 } } };
  validateMergePolicy(byProfile, GATES, fail);
  assert.deepEqual(mergeRule({ merge_policy: byProfile }, 'medium', 3), { gate: 'G2', reviews: { any: 3, agent: 0, human: 1 }, from_profile: true });
  assert.equal(mergeRule({ merge_policy: byProfile }, 'medium').reviews.any, 1);
  assert.throws(() => validateMergePolicy({ ...POLICY, low: { gate: 'G1', reviews: { any: 'plan' } } }, GATES, fail), /or "profile"/);
  assert.equal(mergeRule({}, 'high'), null);
});

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const review = (result, executor, sha = SHA) => ({ check: 'review', result, executor, sha });
const need = (reviews) => ({ any: 0, agent: 0, human: 0, ...reviews });

test('reviews count only on the exact commit, by executor', () => {
  assert.deepEqual(reviewStatus([], SHA, need({})), { ok: true, missing: [], short: { agent: 0, human: 0, any: 0 }, blocked: false, passes: 0 });
  const st = reviewStatus([review('pass', 'agent', OTHER), { check: 'integration', result: 'pass', executor: 'script', sha: SHA }], SHA, need({ any: 1 }));
  assert.deepEqual(st.missing, ['1 review(s) by an agent or a human']);
  assert.equal(reviewStatus([review('pass', 'human')], SHA, need({ any: 1 })).ok, true);

  const high = need({ agent: 1, human: 1 });
  assert.deepEqual(reviewStatus([review('pass', 'agent')], SHA, high).missing, ['1 human review(s)']);
  assert.deepEqual(reviewStatus([review('pass', 'human'), review('pass', 'human')], SHA, high).missing, ['1 agent review(s)']);
  assert.equal(reviewStatus([review('pass', 'agent'), review('pass', 'human')], SHA, high).ok, true);
  // Owed agent and human reviews also count toward the total.
  assert.deepEqual(reviewStatus([], SHA, need({ any: 3, agent: 1 })).missing, ['1 agent review(s)', '2 review(s) by an agent or a human']);
  assert.deepEqual(reviewStatus([], SHA, need({ any: 3, agent: 1 })).short, { agent: 1, human: 0, any: 2 }, 'the same, as numbers for a page in another language');
});

test('a failing review blocks until a human passes the commit after it', () => {
  const need1 = need({ any: 1 });
  const blocked = reviewStatus([review('pass', 'agent'), review('fail', 'agent')], SHA, need1);
  assert.deepEqual([blocked.ok, blocked.blocked], [false, true]);
  assert.equal(reviewStatus([review('fail', 'agent'), review('pass', 'agent')], SHA, need1).blocked, true);
  assert.equal(reviewStatus([review('fail', 'agent'), review('pass', 'human')], SHA, need1).ok, true);
  assert.equal(reviewStatus([review('fail', 'agent', OTHER)], SHA, need1).blocked, false);
});

test('a review recorded with the id of its change counts at another commit of that change', () => {
  const CHANGE = 'c'.repeat(40);
  const of = (result, executor, change, sha = OTHER) => ({ ...review(result, executor, sha), change });
  const need1 = need({ any: 1 });
  // The commit is another one after a rebase, and the change is the one that was reviewed.
  assert.equal(reviewStatus([of('pass', 'agent', CHANGE)], SHA, need1, CHANGE).ok, true);
  assert.deepEqual(reviewsOf([of('pass', 'agent', CHANGE), review('pass', 'human'), review('pass', 'agent', OTHER)], SHA, CHANGE).map((v) => v.executor), ['agent', 'human']);
  // Not without the id of the change the commit carries, not for another change, and not a review recorded without one.
  assert.equal(reviewStatus([of('pass', 'agent', CHANGE)], SHA, need1).ok, false);
  assert.equal(reviewStatus([of('pass', 'agent', CHANGE)], SHA, need1, 'd'.repeat(40)).ok, false);
  assert.equal(reviewStatus([of('pass', 'agent', null)], SHA, need1, CHANGE).ok, false);
  assert.equal(reviewStatus([review('pass', 'agent', OTHER)], SHA, need1, CHANGE).ok, false);
  // A failed review of the change stands at its next commit, until a person passes the change.
  assert.deepEqual([reviewStatus([of('fail', 'agent', CHANGE)], SHA, need1, CHANGE).blocked, reviewStatus([of('fail', 'agent', CHANGE)], SHA, need1).blocked], [true, false]);
  assert.equal(reviewStatus([of('fail', 'agent', CHANGE), review('pass', 'human')], SHA, need1, CHANGE).ok, true);
  // What a person accepted is told the same way.
  assert.deepEqual([humanAccepted([of('pass', 'human', CHANGE)], SHA, CHANGE), humanAccepted([of('pass', 'human', CHANGE)], SHA), humanAccepted([of('pass', 'human', CHANGE), review('fail', 'human')], SHA, CHANGE)], [true, false, false]);
});
