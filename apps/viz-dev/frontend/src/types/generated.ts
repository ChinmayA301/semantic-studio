// GENERATED FROM schema/*.schema.json BY tools/codegen.py — DO NOT EDIT.


export type MetricName =
  | 'doc_hold_rate'
  | 'doc_holds'
  | 'demurrage_days'
  | 'demurrage_cost'
  | 'outreach_actions'
  | 'wasted_outreach'
  | 'escalations'
  | 'missed_escalations'
  | 'false_escalations'
  | 'entry_late_hours'
  | 'detention_days'
  | 'resolution_latency_hours'
export type Trigger = {
  [k: string]: unknown
} & {
  id: string
  type: 'schedule' | 'event' | 'threshold'
  signal: SignalName
  condition?: Expression
  description?: string
} & {
  id: string
  type: 'schedule' | 'event' | 'threshold'
  signal: SignalName
  condition?: Expression
  description?: string
}
/**
 * A logical signal. Must resolve either to a data_bindings entry or to a derived signal the interpreter computes from bindings (sim/signals.py registry).
 */
export type SignalName = string
/**
 * The `when` / `if` grammar. Deliberately minimal — see ARCHITECTURE.md §Expression grammar. Comparison, boolean composition, membership, parentheses. NO arithmetic, NO function calls, NO assignment. Parsed by sim/expr.py into an AST; any expression that fails to parse is a schema-level validation error surfaced in the UI, not a runtime crash.
 */
export type Expression = string
export type Node = {
  [k: string]: unknown
} & {
  [k: string]: unknown
} & {
  [k: string]: unknown
} & {
  id: NodeId
  type: 'event' | 'decision' | 'action' | 'human_task' | 'agent' | 'state' | 'policy_gate'
  label: string
  note?: string
  /**
   * Scheduling point for event nodes, as hours before arrival. Positive = before arrival. This is the field the demo's first edit changes (0 -> 72).
   */
  at?: number
  decision?: Decision
  /**
   * Mock integration target.
   */
  system?: string
  role?: string
  capability?: string
  /**
   * For action/human_task nodes: which documents this outreach asks for.
   */
  requests?: ('isf' | 'commercial_invoice' | 'packing_list' | 'certificate_of_origin' | 'any_missing')[]
  addressed_to?: 'shipper' | 'carrier' | 'broker' | 'terminal' | 'internal'
  /**
   * Blast radius of this node, declared rather than inferred. Tier 2 is triggered by any change to an action node whose exposure is customer_facing or financial — the tiering rule reads this field instead of pattern-matching integration names, so the classification is auditable in the artifact rather than buried in the diff engine.
   */
  exposure?: 'internal' | 'customer_facing' | 'financial' | 'regulatory'
} & {
  id: NodeId
  type: 'event' | 'decision' | 'action' | 'human_task' | 'agent' | 'state' | 'policy_gate'
  label: string
  note?: string
  /**
   * Scheduling point for event nodes, as hours before arrival. Positive = before arrival. This is the field the demo's first edit changes (0 -> 72).
   */
  at?: number
  decision?: Decision
  /**
   * Mock integration target.
   */
  system?: string
  role?: string
  capability?: string
  /**
   * For action/human_task nodes: which documents this outreach asks for.
   */
  requests?: ('isf' | 'commercial_invoice' | 'packing_list' | 'certificate_of_origin' | 'any_missing')[]
  addressed_to?: 'shipper' | 'carrier' | 'broker' | 'terminal' | 'internal'
  /**
   * Blast radius of this node, declared rather than inferred. Tier 2 is triggered by any change to an action node whose exposure is customer_facing or financial — the tiering rule reads this field instead of pattern-matching integration names, so the classification is auditable in the artifact rather than buried in the diff engine.
   */
  exposure?: 'internal' | 'customer_facing' | 'financial' | 'regulatory'
} & {
  id: NodeId
  type: 'event' | 'decision' | 'action' | 'human_task' | 'agent' | 'state' | 'policy_gate'
  label: string
  note?: string
  /**
   * Scheduling point for event nodes, as hours before arrival. Positive = before arrival. This is the field the demo's first edit changes (0 -> 72).
   */
  at?: number
  decision?: Decision
  /**
   * Mock integration target.
   */
  system?: string
  role?: string
  capability?: string
  /**
   * For action/human_task nodes: which documents this outreach asks for.
   */
  requests?: ('isf' | 'commercial_invoice' | 'packing_list' | 'certificate_of_origin' | 'any_missing')[]
  addressed_to?: 'shipper' | 'carrier' | 'broker' | 'terminal' | 'internal'
  /**
   * Blast radius of this node, declared rather than inferred. Tier 2 is triggered by any change to an action node whose exposure is customer_facing or financial — the tiering rule reads this field instead of pattern-matching integration names, so the classification is auditable in the artifact rather than buried in the diff engine.
   */
  exposure?: 'internal' | 'customer_facing' | 'financial' | 'regulatory'
}
export type NodeId = string
/**
 * Right-hand side of a rule `then`. Form: `<identifier> = <literal>`.
 */
export type Assignment = string
export type BehaviorTest = BehaviorTest1 & {
  id: string
  /**
   * The `when` / `if` grammar. Deliberately minimal — see ARCHITECTURE.md §Expression grammar. Comparison, boolean composition, membership, parentheses. NO arithmetic, NO function calls, NO assignment. Parsed by sim/expr.py into an AST; any expression that fails to parse is a schema-level validation error surfaced in the UI, not a runtime crash.
   */
  given: string
  description?: string
  /**
   * Exact executed path.
   */
  expect_path?: NodeId[]
  expect_path_contains?: NodeId[]
  expect_path_excludes?: NodeId[]
  /**
   * Fails if the selector matches fewer shipments than this. Prevents a test passing vacuously.
   */
  min_population?: number
}
export type BehaviorTest1 = {
  [k: string]: unknown
}

/**
 * The only writable artifact in the system. Simulator reads it, diff engine reads two versions of it, Level 9 renders from it, behavior tests assert against it. Source of truth for both frontend TypeScript types and backend Pydantic models, generated by tools/codegen.py. Do not hand-edit the generated files.
 */
export interface IntentGraph {
  capability_id: string
  name: string
  intent_version: number
  policy_version: number
  created_at: string
  author: string
  /**
   * intent_version this version was edited from. Absent on v1. Append-only lineage.
   */
  derived_from?: number | null
  change_note?: string | null
  /**
   * Where this version came from. The prototype only ever writes "human"; the other two values exist so the observed-intent increment is an extension rather than a migration.
   */
  proposal_source: 'human' | 'observed' | 'model'
  /**
   * Observation id backing this version, or null. Resolves against seed/observations.json.
   */
  evidence_ref?: string | null
  /**
   * COMPUTED from the semantic diff against `derived_from` — never authored. The loader overwrites any hand-authored value and logs a warning. Null iff `derived_from` is null: a version with no predecessor has no diff and therefore no tier. See ARCHITECTURE.md for the tier rules.
   */
  change_tier: number | null
  /**
   * Append-only record of proposals declined against this version. A rejection with a contractual / regulatory / capacity reason also writes a policies[] entry, referenced here by id.
   */
  rejected_proposals?: RejectedProposal[]
  outcome: {
    statement: string
    owner: string
    /**
     * @minItems 1
     */
    success_metrics: [MetricName, ...MetricName[]]
  }
  /**
   * @minItems 1
   */
  triggers: [Trigger, ...Trigger[]]
  /**
   * @minItems 2
   */
  nodes: [Node, Node, ...Node[]]
  /**
   * @minItems 1
   */
  edges: [Edge, ...Edge[]]
  policies: Policy[]
  /**
   * @minItems 1
   */
  data_bindings: [DataBinding, ...DataBinding[]]
  /**
   * Rendered with a Mock provenance badge. No integration exists.
   */
  systems_affected: string[]
  behavior_tests: BehaviorTest[]
}
export interface RejectedProposal {
  observation_id: string
  rejected_at: string
  reason_category: 'contractual' | 'regulatory' | 'capacity' | 'already_tried' | 'wrong_grounding'
  reason: string
  /**
   * id of the policies[] entry this rejection authored, or null. Always null for already_tried and wrong_grounding.
   */
  constraint_written?: string | null
}
/**
 * Where the entire argument lives. The user edits weights, thresholds, rules, confidence policy and fallbacks. Never code.
 */
export interface Decision {
  goal: string
  /**
   * The boolean the decision produces; edge `when` clauses reference it.
   */
  output: string
  /**
   * @minItems 1
   * @maxItems 8
   */
  inputs:
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
    | [
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        },
        {
          signal: SignalName
          weight: number
          direction?: 'higher_increases' | 'higher_decreases'
          envelope?: Envelope
        }
      ]
  /**
   * Evaluated before the weighted score. An `authoritative` rule short-circuits the score entirely and is recorded as such in the trace.
   */
  rules?: {
    id: string
    if: Expression
    then: Assignment
    authoritative?: boolean
    rationale?: string
  }[]
  thresholds: {
    [k: string]: number
  }
  /**
   * Envelopes keyed by the same names as `thresholds`. A threshold moved inside its envelope is tier-0 eligible; moved outside it, or moved with no envelope declared, it is tier 1.
   */
  threshold_envelopes?: {
    [k: string]: Envelope
  }
  /**
   * Key in `thresholds` that gates the decision output: output = (score >= thresholds[primary_threshold]) unless an authoritative rule fired. Explicit rather than positional, because JSON object ordering must not be load-bearing.
   */
  primary_threshold: string
  confidence_policy?: {
    below: number
    action: 'route_to_human' | 'use_default' | 'hold'
  }
  fallback?: {
    /**
     * Fallback conditions the interpreter recognises. A condition that exists in the enum but never occurs is a silent no-op — that is precisely the seeded v1 bug (shipper_stats_missing vs shipper_stats_stale).
     */
    on:
      | 'shipper_stats_stale'
      | 'shipper_stats_missing'
      | 'eta_stale'
      | 'eta_missing'
      | 'export_status_unknown'
      | 'export_status_stale'
    action: 'use_lane_median' | 'use_global_median' | 'route_to_human' | 'skip_node' | 'assume_worst'
  }
}
/**
 * Declared safe range for a weight or threshold. A change that stays inside its envelope, with all behavior tests passing, is the ONLY thing that can compute as tier 0 (auto-deployable). Absent envelope means no tier-0 eligibility — the tiering fails closed.
 */
export interface Envelope {
  min: number
  max: number
  rationale?: string
}
export interface Edge {
  from: NodeId
  to: NodeId
  when?: Expression
  label?: string
}
export interface Policy {
  id: string
  statement: string
  /**
   * @minItems 1
   */
  enforced_at: [NodeId, ...NodeId[]]
  kind?: 'regulatory' | 'commercial' | 'internal'
  /**
   * The `when` / `if` grammar. Deliberately minimal — see ARCHITECTURE.md §Expression grammar. Comparison, boolean composition, membership, parentheses. NO arithmetic, NO function calls, NO assignment. Parsed by sim/expr.py into an AST; any expression that fails to parse is a schema-level validation error surfaced in the UI, not a runtime crash.
   */
  check?: string
}
/**
 * Bound to a SEMANTIC-LAYER entity, not to a table. This is the single change that makes a capability graph portable between two forwarders on different systems: the graph names Shipment.eta_utc, and each deployment maps that entity to its own warehouse. `physical_hint` exists only so the Level 9 SQL pane has something concrete to render, and is never resolved at runtime.
 */
export interface DataBinding {
  logical: SignalName
  source: {
    /**
     * Only the semantic layer may be bound. A binding that named a table directly would not survive being handed to another forwarder.
     */
    layer: 'semantic'
    /**
     * Cube-shaped entity: Shipment, Document, Shipper, Carrier, Terminal, ExportDeclaration.
     */
    entity: string
    field: string
  }
  /**
   * Illustrative physical location, for the Level 9 SQL pane only. Badged Mock. Never resolved.
   */
  physical_hint?: string | null
  freshness_sla_hours: number
  /**
   * Bi-temporal, on the MAPPING: when this binding became effective in the world.
   */
  valid_from?: string | null
  /**
   * Bi-temporal, on the MAPPING: when the system was told. Fact-level bi-temporality is separate — see schema/signals.json valid_from_column / recorded_at_column, which is what makes 'what did the system believe at decision time' answerable.
   */
  recorded_at?: string | null
  on_breach?: 'warn' | 'fallback' | 'block'
}

/**
 * Append-only. Written when an intent version is promoted. Carries the forecast made at deploy time so it can be graded later against the held-out months — a simulator nobody grades is a rhetorical device.
 */
export interface DeploymentRecord {
  deployment_id: string
  capability_id: string
  intent_version: number
  deployed_at: string
  deployed_by?: string
  change_tier: number
  approval?: {
    required: boolean
    owner: string | null
    granted_at?: string | null
  } | null
  /**
   * Simulated metrics at deploy time. Every value Computed, over the history partition only.
   */
  forecast: {
    [k: string]: number
  }
  /**
   * Human-readable statement of the population the forecast was computed over, e.g. 'months 1-12 · 1,714 shipments'. Rendered verbatim next to every forecast number — ambiguity about which population a number came from is the fastest way to lose a reviewer.
   */
  forecast_basis: string
  forecast_partition?: 'history' | 'holdout' | 'full'
  /**
   * Same metric keys as `forecast`, computed over the holdout partition. Null until graded.
   */
  realized?: {
    [k: string]: number
  } | null
  realized_basis?: string | null
  /**
   * Per-metric grade. The forecast is compared against a 95% central interval built by resampling the holdout shipments, not against a ratio: on a holdout this size most of a relative error is sampling noise, and grading noise as a verdict overstates what the measurement supports. `consistent` = the forecast falls inside the interval.
   */
  forecast_grade?: {
    [k: string]: {
      ci_low: number
      ci_high: number
      grade: 'consistent' | 'overstated' | 'understated'
      /**
       * False when the interval spans zero — the holdout cannot establish the change moved this metric at all, so a `consistent` grade there is not evidence of a good forecast.
       */
      establishes_effect: boolean
    }
  } | null
}
