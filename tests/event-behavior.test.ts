import assert from 'node:assert/strict';
import test from 'node:test';
import { decide } from '../experiments/event-behavior/decision';
import {
  creatorNews,
  logisticsException,
  weekendVote,
  runReferenceCases,
  sampleEvent,
  sampleSnapshot,
} from '../experiments/event-behavior/examples';

test('each product projects a different outcome from the same decision contract', () => {
  const cases = runReferenceCases();
  assert.deepEqual(
    cases.map(
      (result) =>
        result.status === 'accepted' && [
          result.next.state,
          result.next.revision,
          result.proposedAction,
          result.evidence.transitionId,
        ],
    ),
    [
      ['render_requested', 1, 'render_fictional_card', 'request_card'],
      ['fallback_pending', 1, 'suggest_private_fallback', 'request_fallback'],
      ['update_pending', 1, 'record_approved_exception', 'propose_update'],
    ],
  );
});

test('out-of-scope, stale, malformed, and out-of-order events cannot advance state', () => {
  const snapshot = sampleSnapshot(creatorNews, 'creator-demo', 'draft');
  const event = sampleEvent(snapshot, 'generate-1', 'creator.generation-requested', {
    description: 'A traffic jam makes the morning news.',
  });
  const first = decide(creatorNews, snapshot, event);
  assert.equal(first.status, 'accepted');
  if (first.status !== 'accepted') return;
  for (const [current, received, reason] of [
    [snapshot, { ...event, scope: 'other-creator' }, 'scope_mismatch'],
    [snapshot, { ...event, entityId: 'other-card' }, 'entity_mismatch'],
    [snapshot, { ...event, id: '' }, 'invalid_event'],
    [snapshot, { ...event, data: { description: 123 } }, 'invalid_payload'],
    [
      snapshot,
      sampleEvent(snapshot, 'rendered-1', 'creator.card-rendered', { assetId: 'a1' }),
      'no_transition',
    ],
    [{ ...snapshot, definitionVersion: 2 }, event, 'definition_mismatch'],
    [first.next, event, 'revision_mismatch'],
  ] as const) {
    const result = decide(creatorNews, current, received);
    assert.equal(result.status, 'rejected');
    if (result.status === 'rejected') assert.equal(result.reason, reason);
    assert.equal('next' in result, false);
    assert.equal('proposedAction' in result, false);
  }
  assert.equal(snapshot.state, 'draft');
  assert.equal(snapshot.revision, 0);
});

test('a deadline selects one branch and approval guards fail closed', () => {
  const vote = sampleSnapshot(weekendVote, 'private-circle', 'voting');
  const deadline = sampleEvent(vote, 'deadline-1', 'weekend.vote-deadline-reached', {
    votes: 3,
    quorum: 3,
  });
  const selected = decide(weekendVote, vote, deadline);
  assert.equal(selected.status, 'accepted');
  if (selected.status === 'accepted') assert.equal(selected.next.state, 'selected');
  const conflicting = {
    ...weekendVote,
    transitions: weekendVote.transitions.map((transition) => ({ ...transition, guard: 'true' })),
  };
  const ambiguous = decide(conflicting, vote, deadline);
  assert.equal(ambiguous.status, 'rejected');
  if (ambiguous.status === 'rejected') assert.equal(ambiguous.reason, 'ambiguous_transition');
  const exception = sampleSnapshot(logisticsException, 'operations', 'awaiting_review');
  const refused = sampleEvent(exception, 'review-1', 'logistics.reviewer-accepted', {
    authorizedReviewer: false,
  });
  const result = decide(logisticsException, exception, refused);
  assert.equal(result.status, 'rejected');
  if (result.status === 'rejected') assert.equal(result.reason, 'guard_blocked');
  assert.equal('proposedAction' in result, false);

  const invalid = {
    ...weekendVote,
    transitions: weekendVote.transitions.map((transition) => ({ ...transition, guard: 'votes' })),
  };
  const invalidResult = decide(invalid, vote, deadline);
  assert.equal(invalidResult.status, 'rejected');
  if (invalidResult.status === 'rejected') assert.equal(invalidResult.reason, 'guard_error');
});
