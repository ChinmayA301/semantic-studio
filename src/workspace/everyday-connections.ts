import type { StudioConnection } from './types';
export const everydayConnections: StudioConnection[] = [
  {
    id: 'calendar_availability',
    name: 'Calendar \u00b7 find availability',
    category: 'cloud',
    transport: 'http',
    endpoint: '',
    method: 'GET',
    tool: '',
    authEnv: 'CALENDAR_API_TOKEN',
    inputSchema: {
      type: 'object',
      properties: {
        requested_time: {
          type: 'string',
        },
        duration_minutes: {
          type: 'number',
        },
      },
      required: ['requested_time', 'duration_minutes'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        available: {
          type: 'boolean',
        },
        start: {
          type: 'string',
        },
      },
      required: ['available', 'start'],
      additionalProperties: false,
    },
    sampleOutput: {
      available: true,
      start: '2026-09-15T15:00:00Z',
    },
    enabled: false,
    allowWrites: false,
    database: '',
    sql: '',
  },
  {
    id: 'calendar_create',
    name: 'Calendar \u00b7 create meeting',
    category: 'cloud',
    transport: 'http',
    endpoint: '',
    method: 'POST',
    tool: '',
    authEnv: 'CALENDAR_API_TOKEN',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
        },
        start: {
          type: 'string',
        },
        duration_minutes: {
          type: 'number',
        },
        agenda: {
          type: 'string',
        },
      },
      required: ['title', 'start', 'duration_minutes', 'agenda'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
        },
        title: {
          type: 'string',
        },
        start: {
          type: 'string',
        },
        end: {
          type: 'string',
        },
        agenda: {
          type: 'string',
        },
      },
      required: ['id', 'title', 'start', 'end', 'agenda'],
      additionalProperties: false,
    },
    sampleOutput: {
      id: 'DEMO-MTG-15',
      title: 'Website launch check-in',
      start: '2026-09-15T15:00:00Z',
      end: '2026-09-15T15:30:00Z',
      agenda: 'Review the launch checklist, confirm owners, and agree on the Friday release.',
    },
    enabled: false,
    allowWrites: false,
    database: '',
    sql: '',
  },
  {
    id: 'task_sync',
    name: 'Tasks \u00b7 create action items',
    category: 'cloud',
    transport: 'http',
    endpoint: '',
    method: 'POST',
    tool: '',
    authEnv: 'TASK_API_TOKEN',
    inputSchema: {
      type: 'object',
      properties: {
        meeting_id: {
          type: 'string',
        },
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: {
                type: 'string',
              },
              title: {
                type: 'string',
              },
              owner: {
                type: 'string',
              },
              due: {
                type: 'string',
              },
            },
            required: ['id', 'title', 'owner', 'due'],
            additionalProperties: false,
          },
        },
      },
      required: ['meeting_id', 'tasks'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
        },
        created: {
          type: 'number',
        },
      },
      required: ['status', 'created'],
      additionalProperties: false,
    },
    sampleOutput: {
      status: 'Simulated \u2014 no external tasks created',
      created: 3,
    },
    enabled: false,
    allowWrites: false,
    database: '',
    sql: '',
  },
];
