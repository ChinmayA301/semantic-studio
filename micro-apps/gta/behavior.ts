import {
  decide,
  type BehaviorDefinition,
  type EntitySnapshot,
} from '../../experiments/event-behavior/decision';
import { creatorNews } from '../../experiments/event-behavior/examples';

export { creatorNews };

export const stories = {
  traffic: { charge: 'Aggravated Parallel Parking', label: 'Traffic chaos', heat: 1, bounty: 500 },
  chase: { charge: 'Unlicensed Scenic Detour', label: 'Wild chase', heat: 2, bounty: 1500 },
  stunt: { charge: 'Grand Theft Airtime', label: 'Impossible stunt', heat: 3, bounty: 3000 },
  mayhem: { charge: 'Disrupting the Vibe', label: 'Public spectacle', heat: 4, bounty: 5000 },
} as const;
export type Category = keyof typeof stories;

const description = { type: 'string', minLength: 8, maxLength: 240 };
export const creatorRecords = {
  schemaVersion: 'studio-behavior/0',
  id: 'creator.criminal-record',
  version: 1,
  intent: 'Build a recurring fictional dossier from gameplay incidents.',
  entityType: 'player_dossier',
  states: ['draft', 'active'],
  events: {
    'creator.incident-logged': {
      type: 'object',
      additionalProperties: false,
      required: ['description', 'category'],
      properties: { description, category: { enum: Object.keys(stories) } },
    },
  },
  transitions: ['draft', 'active'].map((from) => ({
    id: from === 'draft' ? 'open_dossier' : 'extend_dossier',
    from,
    to: 'active',
    on: 'creator.incident-logged',
    action: 'render_dossier',
  })),
} satisfies BehaviorDefinition;

function snapshot(definition: BehaviorDefinition, entityId: string): EntitySnapshot {
  return {
    scope: 'gta-creator',
    entityType: definition.entityType,
    entityId,
    definitionId: definition.id,
    definitionVersion: definition.version,
    state: 'draft',
    revision: 0,
  };
}

function advance(
  definition: BehaviorDefinition,
  current: EntitySnapshot,
  type: string,
  data: unknown,
) {
  const result = decide(definition, current, {
    id: current.entityId + ':' + (current.revision + 1),
    scope: current.scope,
    entityType: current.entityType,
    entityId: current.entityId,
    expectedRevision: current.revision,
    type,
    data,
  });
  if (result.status === 'rejected')
    throw new Error('Enter a gameplay recap between 8 and 240 characters.');
  return result;
}

export function startBulletin(description: string) {
  return advance(creatorNews, snapshot(creatorNews, 'bulletin'), 'creator.generation-requested', {
    description,
  });
}

export function finishBulletin(current: EntitySnapshot, assetId: string) {
  return advance(creatorNews, current, 'creator.card-rendered', { assetId });
}

export type Incident = { description: string; category: Category };
export type Profile = { alias: string; incidents: Incident[] };
export const MAX_INCIDENTS = 40;
export const MAX_PROFILES = 12;

export function replayProfile(profile: Profile) {
  if (
    !profile ||
    typeof profile.alias !== 'string' ||
    !profile.alias.trim() ||
    profile.alias.length > 32 ||
    !Array.isArray(profile.incidents) ||
    profile.incidents.length > MAX_INCIDENTS
  )
    throw new Error('Invalid fictional dossier.');
  let current = snapshot(creatorRecords, 'dossier');
  const transitions = profile.incidents.map((incident) => {
    const result = advance(creatorRecords, current, 'creator.incident-logged', incident);
    current = result.next;
    return result.evidence;
  });
  const heat = profile.incidents.reduce((sum, i) => sum + stories[i.category].heat, 0);
  const bounty = profile.incidents.reduce((sum, i) => sum + stories[i.category].bounty, 0);
  const rank =
    heat >= 12
      ? 'City Legend'
      : heat >= 7
        ? 'Public Nuisance'
        : heat >= 3
          ? 'Person of Interest'
          : 'Local Menace';
  return { current, transitions, heat, bounty, rank, stars: Math.min(5, Math.ceil(heat / 3)) };
}

export const sample = {
  alias: 'Nico Nightshift',
  district: 'Oceanfront',
  description: 'A stalled sedan turned the morning commute into an unofficial street parade.',
  category: 'traffic' as Category,
};
