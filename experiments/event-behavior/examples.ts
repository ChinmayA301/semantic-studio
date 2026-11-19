import { decide } from './decision';
import type { BehaviorDefinition, DomainEvent, EntitySnapshot } from './decision';
import type { JsonSchema } from '../../src/workspace/types';

const schema = (properties: Record<string, JsonSchema>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const flag = { type: 'boolean' };
const count = { type: 'integer', minimum: 0 };

export const creatorNews = {
  schemaVersion: 'studio-behavior/0',
  id: 'creator.news-card',
  version: 1,
  intent: 'Turn an in-game moment into a shareable fictional news card.',
  entityType: 'news_card',
  states: ['draft', 'render_requested', 'ready'],
  events: {
    'creator.generation-requested': schema({
      description: { type: 'string', minLength: 8, maxLength: 240 },
    }),
    'creator.card-rendered': schema({ assetId: { type: 'string', minLength: 1 } }),
  },
  transitions: [
    {
      id: 'request_card',
      from: 'draft',
      on: 'creator.generation-requested',
      to: 'render_requested',
      action: 'render_fictional_card',
    },
    { id: 'record_asset', from: 'render_requested', on: 'creator.card-rendered', to: 'ready' },
  ],
} satisfies BehaviorDefinition;

export const weekendVote = {
  schemaVersion: 'studio-behavior/0',
  id: 'weekend.close-vote',
  version: 1,
  intent: 'Choose a group outing when a private vote reaches its deadline.',
  entityType: 'weekend_plan',
  states: ['voting', 'selected', 'fallback_pending'],
  events: {
    'weekend.vote-deadline-reached': schema({
      votes: count,
      quorum: { type: 'integer', minimum: 1 },
    }),
  },
  transitions: [
    {
      id: 'select_outing',
      from: 'voting',
      on: 'weekend.vote-deadline-reached',
      to: 'selected',
      guard: 'votes >= quorum',
    },
    {
      id: 'request_fallback',
      from: 'voting',
      on: 'weekend.vote-deadline-reached',
      to: 'fallback_pending',
      guard: 'votes < quorum',
      action: 'suggest_private_fallback',
    },
  ],
} satisfies BehaviorDefinition;

export const logisticsException = {
  schemaVersion: 'studio-behavior/0',
  id: 'logistics.exception-review',
  version: 1,
  intent: 'Review a shipment exception before proposing an operations update.',
  entityType: 'shipment_exception',
  states: ['open', 'awaiting_review', 'update_pending', 'resolved', 'rejected'],
  events: {
    'logistics.exception-triaged': schema({ reviewRequired: flag }),
    'logistics.reviewer-accepted': schema({ authorizedReviewer: flag }),
    'logistics.reviewer-rejected': schema({ authorizedReviewer: flag }),
    'logistics.update-confirmed': schema({ receiptId: { type: 'string', minLength: 1 } }),
  },
  transitions: [
    {
      id: 'request_review',
      from: 'open',
      on: 'logistics.exception-triaged',
      to: 'awaiting_review',
      guard: 'reviewRequired',
    },
    {
      id: 'propose_update',
      from: 'awaiting_review',
      on: 'logistics.reviewer-accepted',
      to: 'update_pending',
      guard: 'authorizedReviewer',
      action: 'record_approved_exception',
    },
    {
      id: 'decline_update',
      from: 'awaiting_review',
      on: 'logistics.reviewer-rejected',
      to: 'rejected',
      guard: 'authorizedReviewer',
    },
    {
      id: 'record_receipt',
      from: 'update_pending',
      on: 'logistics.update-confirmed',
      to: 'resolved',
    },
  ],
} satisfies BehaviorDefinition;

export function sampleSnapshot(
  definition: BehaviorDefinition,
  scope: string,
  state: string,
): EntitySnapshot {
  return {
    scope,
    entityType: definition.entityType,
    entityId: 'example-1',
    definitionId: definition.id,
    definitionVersion: definition.version,
    state,
    revision: 0,
  };
}

export function sampleEvent(
  snapshot: EntitySnapshot,
  id: string,
  type: string,
  data: unknown,
): DomainEvent {
  return {
    id,
    scope: snapshot.scope,
    entityType: snapshot.entityType,
    entityId: snapshot.entityId,
    expectedRevision: snapshot.revision,
    type,
    data,
  };
}

export const referenceCases = [
  {
    definition: creatorNews,
    snapshot: sampleSnapshot(creatorNews, 'creator-demo', 'draft'),
    eventType: 'creator.generation-requested',
    data: { description: 'A traffic jam makes the morning news.' },
  },
  {
    definition: weekendVote,
    snapshot: sampleSnapshot(weekendVote, 'weekend-private-demo', 'voting'),
    eventType: 'weekend.vote-deadline-reached',
    data: { votes: 1, quorum: 3 },
  },
  {
    definition: logisticsException,
    snapshot: sampleSnapshot(logisticsException, 'logistics-demo', 'awaiting_review'),
    eventType: 'logistics.reviewer-accepted',
    data: { authorizedReviewer: true },
  },
];

export function runReferenceCases() {
  return referenceCases.map(({ definition, snapshot, eventType, data }, i) =>
    decide(definition, snapshot, sampleEvent(snapshot, `fixture-${i + 1}`, eventType, data)),
  );
}
