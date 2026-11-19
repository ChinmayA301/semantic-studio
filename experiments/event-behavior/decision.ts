import { evaluate, parseExpression } from '../../src/core/expression';
import { assertSchema } from '../../src/workspace/schema';
import type { JsonSchema } from '../../src/workspace/types';

export type BehaviorDefinition = {
  schemaVersion: 'studio-behavior/0';
  id: string;
  version: number;
  intent: string;
  entityType: string;
  states: readonly string[];
  events: Readonly<Record<string, JsonSchema>>;
  transitions: readonly {
    id: string;
    from: string;
    on: string;
    to: string;
    guard?: string;
    action?: string;
  }[];
};

export type EntitySnapshot = {
  scope: string;
  entityType: string;
  entityId: string;
  definitionId: string;
  definitionVersion: number;
  state: string;
  revision: number;
};

export type DomainEvent = {
  id: string;
  scope: string;
  entityType: string;
  entityId: string;
  expectedRevision: number;
  type: string;
  data: unknown;
};

export const eventEnvelope = {
  type: 'object',
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 128 },
    scope: { type: 'string', minLength: 1, maxLength: 128 },
    entityType: { type: 'string', minLength: 1, maxLength: 128 },
    entityId: { type: 'string', minLength: 1, maxLength: 128 },
    expectedRevision: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    type: { type: 'string', minLength: 1, maxLength: 128 },
    data: { type: 'object' },
  },
  required: ['id', 'scope', 'entityType', 'entityId', 'expectedRevision', 'type', 'data'],
  additionalProperties: false,
};

type Rejection =
  | 'invalid_event'
  | 'scope_mismatch'
  | 'entity_mismatch'
  | 'definition_mismatch'
  | 'revision_mismatch'
  | 'unknown_event'
  | 'invalid_payload'
  | 'no_transition'
  | 'guard_blocked'
  | 'guard_error'
  | 'ambiguous_transition';

function matchesSchema(schema: JsonSchema, value: unknown) {
  try {
    assertSchema(schema, value, 'Domain event');
    return true;
  } catch {
    return false;
  }
}

// Definitions and snapshots are trusted local inputs. A host must authenticate
// and authorize events, commit with a revision check, and handle effect delivery.
export function decide(
  definition: BehaviorDefinition,
  snapshot: EntitySnapshot,
  rawEvent: unknown,
) {
  const evidence = {
    definitionId: definition.id,
    definitionVersion: definition.version,
    state: snapshot.state,
    revision: snapshot.revision,
  };
  if (!matchesSchema(eventEnvelope, rawEvent)) {
    return { status: 'rejected', reason: 'invalid_event', evidence } as const;
  }

  const event = rawEvent as DomainEvent;
  const eventEvidence = { ...evidence, eventId: event.id, eventType: event.type };
  const reject = (reason: Rejection, transitionId?: string) =>
    ({ status: 'rejected', reason, evidence: { ...eventEvidence, transitionId } }) as const;

  if (snapshot.scope !== event.scope) return reject('scope_mismatch');
  if (snapshot.entityId !== event.entityId || snapshot.entityType !== event.entityType)
    return reject('entity_mismatch');
  if (
    definition.id !== snapshot.definitionId ||
    definition.version !== snapshot.definitionVersion ||
    definition.entityType !== snapshot.entityType ||
    !definition.states.includes(snapshot.state)
  )
    return reject('definition_mismatch');
  if (event.expectedRevision !== snapshot.revision || snapshot.revision >= Number.MAX_SAFE_INTEGER)
    return reject('revision_mismatch');

  if (!Object.hasOwn(definition.events, event.type)) return reject('unknown_event');
  if (!matchesSchema(definition.events[event.type], event.data)) return reject('invalid_payload');

  const transitions = definition.transitions.filter(
    (t) => t.from === snapshot.state && t.on === event.type,
  );
  if (!transitions.length || transitions.some((t) => !definition.states.includes(t.to)))
    return reject('no_transition');

  const eligible: typeof transitions = [];
  for (const transition of transitions) {
    try {
      const passes =
        transition.guard === undefined ||
        evaluate(parseExpression(transition.guard), event.data as Record<string, unknown>);
      if (typeof passes !== 'boolean') return reject('guard_error', transition.id);
      if (passes) eligible.push(transition);
    } catch {
      return reject('guard_error', transition.id);
    }
  }
  if (!eligible.length)
    return reject('guard_blocked', transitions.length === 1 ? transitions[0].id : undefined);
  if (eligible.length > 1) return reject('ambiguous_transition');
  const [transition] = eligible;

  return {
    status: 'accepted',
    next: { ...snapshot, state: transition.to, revision: snapshot.revision + 1 },
    proposedAction: transition.action,
    evidence: { ...eventEvidence, transitionId: transition.id, nextState: transition.to },
  } as const;
}
