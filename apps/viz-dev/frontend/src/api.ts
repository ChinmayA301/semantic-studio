import type { Badge, Provenanced } from './components/Provenance'
import type { IntentGraph } from './types/generated'

export type ExceptionCard = {
  id: string
  name: string
  definition: string
  depth: 'authored' | 'thin'
  capability_id: string | null
  capability_available: boolean
  count: Provenanced<number>
  share: Provenanced<number>
}

export type Board = {
  cards: ExceptionCard[]
  dataset: { n: number; seed: number; dgp_version: number; disclosure: string }
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`${path} -> HTTP ${response.status}`)
  return response.json() as Promise<T>
}

export const fetchBoard = () => get<Board>('/api/board')
export const fetchCapability = (id: string) => get<IntentGraph>(`/api/capabilities/${id}`)

export type ProjectedEdge = {
  from: string
  to: string
  label: string | null
  via: string[]
  collapsed: boolean
  /** every distinct route this edge stands for, when folding merged several */
  paths: string[]
}

export type BindingHealth = {
  logical: string
  /** semantic-layer entity.field — what the graph is bound to */
  source: string
  source_layer: string
  /** illustrative physical location, Mock, for the Level 9 SQL pane */
  physical_hint: string | null
  mapping_valid_from: string | null
  mapping_recorded_at: string | null
  freshness_sla_hours: number
  on_breach: string
  measurable: boolean
  stale_share: number | null
  read_by: string[]
  declared_fallbacks: string[]
  unhandled_staleness: boolean
}

export type DecisionWeight = {
  signal: string
  weight: number
  direction: string
  envelope: { min: number; max: number; rationale?: string } | null
  share: Provenanced<number>
}

export type View = {
  level: number
  name: string
  audience: string
  visible: string[]
  hidden: string[]
  edges: ProjectedEdge[]
  decisions?: Record<string, DecisionWeight[]>
  signal_reads?: Record<string, string[]>
  bindings?: BindingHealth[]
}

export const fetchViews = (id: string) =>
  get<{ capability_id: string; views: View[] }>(`/api/capabilities/${id}/views`).then((r) => r.views)

export type TierReason = { tier: number; element: string; detail: string }

export type TierResult = {
  tier: number
  path: string
  headline: string
  provisional: boolean
  deploy_label: string
  reasons: TierReason[]
}

export type DecisionEdit = {
  /** null for an edit that touches only scheduling */
  node_id: string | null
  schedule?: { node_id: string; at: number }[]
  weights: Record<string, number>
  thresholds: Record<string, number>
  rules: { id: string; authoritative: boolean }[]
  confidence_below: number | null
  confidence_action: string | null
  fallback_on: string | null
  fallback_action: string | null
  change_note: string | null
}

export type VersionSummary = {
  intent_version: number
  derived_from: number | null
  created_at: string
  author: string
  change_note: string | null
  change_tier: number | null
  proposal_source: string
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    // surface the server's own validation message; an invalid edit is a UI state, not a crash
    const detail = await response.json().catch(() => null)
    const message =
      typeof detail?.detail === 'string'
        ? detail.detail
        : detail?.detail?.errors
          ? detail.detail.errors.map((e: { path: string; detail: string }) =>
              `${e.path}: ${e.detail}`).join('; ')
          : `HTTP ${response.status}`
    throw new Error(message)
  }
  return response.json() as Promise<T>
}

export const fetchVersions = (id: string) =>
  get<{ capability_id: string; current: number; versions: VersionSummary[] }>(
    `/api/capabilities/${id}/versions`,
  )

export const previewEdit = (id: string, edit: DecisionEdit) =>
  post<{ would_become: number; tier: TierResult; simulation: { available: boolean; note: string } }>(
    `/api/capabilities/${id}/preview`, edit,
  )

export const applyEdit = (id: string, edit: DecisionEdit) =>
  post<{ intent_version: number; tier: TierResult; versions: VersionSummary[] }>(
    `/api/capabilities/${id}/edit`, edit,
  )

export const resetSession = () =>
  post<{ reset: boolean; discarded_versions: number }>('/api/session/reset')

export type DeltaRow = {
  metric: string
  before: number
  after: number
  change: number
  pct: number | null
  unit: string | null
  formula: string
  badge: string
}

export type BehaviorTest = {
  id: string
  description: string
  given: string
  passed: boolean
  population: number
  failures: number
  reason: string | null
}

export type Delta = {
  capability_id: string
  baseline_version: number
  candidate_version: number
  unchanged: boolean
  estimator: string
  basis: string
  evaluated_on: string
  rows: DeltaRow[]
  behavior_tests: { label: string; all_passed: boolean; tests: BehaviorTest[] }
  policy_conflicts: string[]
}

export const fetchDelta = (id: string) => post<Delta>(`/api/capabilities/${id}/delta`)

export type DiffChange = { field: string; before: unknown; after: unknown; phrase: string }
export type ChangedElement = {
  element: string
  kind: string
  label: string
  changes: DiffChange[]
}

export type Diff = {
  capability_id: string
  from_version: number
  to_version: number
  unchanged: boolean
  tier: TierResult
  changes: ChangedElement[]
  consequence: { text: string; badge: string; note: string }
  population_affected: {
    count: number
    total: number
    share: number
    formula: string
    examples: string[]
  }
  policy_conflicts: {
    policy_id: string
    statement: string
    before: number
    after: number
    change: number
    conflict: boolean
  }[]
  conflict_count: number
  behavior_tests: { label: string; all_passed: boolean; tests: BehaviorTest[] }
  basis: string
}

export const fetchDiff = (id: string) => post<Diff>(`/api/capabilities/${id}/diff`)

export type RunSummary = {
  shipment_id: string
  status: 'ok' | 'warning' | 'violation'
  triggered: boolean
  steps: number
  doc_hold: boolean
  escalated: boolean
  outreach: number
  demurrage_days: number
  demurrage_cost: number
  policy_violations: string[]
  warnings: string[]
}

export type RunsList = {
  capability_id: string
  intent_version: number
  filter: string
  total: number
  matching: number
  counts: { attention: number; violations: number; holds: number; all: number }
  runs: RunSummary[]
}

export type Contribution = {
  signal: string
  raw: number | string | boolean
  normalised: number
  weight: number
  contribution: number
  direction: string
  stale: boolean
  age_hours: number | null
  sla_hours: number | null
  substituted: boolean
}

export type Why = {
  expected: string
  actual: string
  matched: boolean
  contributions: Contribution[]
  stale_signals: string[]
  fallback_declared_on: string | null
  fallback_applied: string | null
  counterfactual: {
    score_if_fallback_applied: number
    would_flip: boolean
    substituted: string[]
    action: string | null
  } | null
  verdict: string | null
  badge: string
}

export type RunDetail = {
  shipment_id: string
  facts: Record<string, string | number>
  summary: RunSummary
  path: string[]
  steps: {
    step_id: string
    label: string
    kind: string
    at_hb: number | null
    status: string
    why: Why | null
  }[]
  outcome: { demurrage_days: number; demurrage_cost: number; consequence: string }
}

export const fetchRuns = (id: string, only: string) =>
  get<RunsList>(`/api/capabilities/${id}/runs?only=${only}`)

export const fetchRun = (id: string, shipmentId: string) =>
  get<RunDetail>(`/api/capabilities/${id}/runs/${shipmentId}`)

export type ArtifactPane = {
  id: string
  title: string
  language: string
  badge: Badge
  verifiable: boolean
  body: string
  note: string
}

export type Artifacts = {
  capability_id: string
  intent_version: number
  header: string
  read_only_note: string
  panes: ArtifactPane[]
}

export type VerifyResult = {
  reproduces: boolean
  differences: Record<string, { expected: number; actual: number }>
  message: string
}

export const fetchArtifacts = (id: string) => get<Artifacts>(`/api/capabilities/${id}/artifacts`)

export const verifyIr = (id: string, yaml: string) =>
  post<VerifyResult>(`/api/capabilities/${id}/verify`, { yaml })

export type Proposal = {
  capability_id: string
  source: 'canned' | 'model'
  matched: string | null
  notes: string[]
  restatement: string
  restatement_badge: Badge
  patch: Record<string, unknown>
  patch_badge: Badge | null
  valid: boolean
  errors: { path: string; detail: string }[]
  would_become?: number
  tier?: TierResult
  simulation?: { available: boolean; note: string }
}

export const interpret = (id: string, text: string) =>
  post<Proposal>(`/api/capabilities/${id}/interpret`, { text })

export const applyPatch = (id: string, patch: Record<string, unknown>) =>
  post<{ intent_version: number; tier: TierResult }>(`/api/capabilities/${id}/edit`, patch)

export type BreakResult = {
  stage: 'schema' | 'compile' | 'replay' | 'behavior'
  valid: boolean
  message: string
  schema_errors: { path: string; detail: string }[]
  compile_error?: string
  behavior_tests?: { label: string; all_passed: boolean; tests: BehaviorTest[] }
}

export const breakIt = (id: string, graph: unknown) =>
  post<BreakResult>(`/api/capabilities/${id}/break`, { graph })

export type GradeRow = {
  metric: string
  unit: string | null
  forecast: number
  realized: number
  forecast_on_history: number
  ci_low: number
  ci_high: number
  grade: 'consistent' | 'overstated' | 'understated'
  /** false when the interval spans zero — the holdout cannot establish the effect exists */
  establishes_effect: boolean
  note: string | null
}

export type Grade = {
  capability_id: string
  unchanged: boolean
  message?: string
  from_version: number
  to_version: number
  forecast_basis: string
  realized_basis: string
  band: string
  ci_label: string
  method: string
  caveat: string
  grade_meanings: Record<string, string>
  rows: GradeRow[]
  misses: number
  graded: number
  underpowered: number
  all_consistent: boolean
  honesty_note: string
}

export const fetchGrade = (id: string) => post<Grade>(`/api/capabilities/${id}/grade`)

/** M15 — one hand-authored observation. No field here can hold prose; see schema/observation.schema.json. */
export type Observation = {
  id: string
  capability_id: string
  kind: string
  node_id: string
  signal: string | null
  count: number
  window_days: number
  first_seen: string
  last_seen: string
  observed_value: number | null
  sample_shipment_ids: string[]
}

export type QueueEffect = {
  metric: string
  before: number
  after: number
  change: number
  material: boolean
  direction: 'improves' | 'worsens' | 'unchanged'
}

export type QueueItem = {
  observation: Observation
  patch: Record<string, unknown>
  tier: TierResult
  would_become: number
  headline_metric: string | null
  deciding_metric: string | null
  improvement: number
  verdict: 'recommended' | 'not_recommended' | 'no_measurable_effect'
  why: string
  improved: string[]
  worsened: string[]
  ranking_basis: string
  effects: QueueEffect[]
}

export type ImprovementQueue = {
  capability_id: string
  intent_version: number
  basis: string
  items: QueueItem[]
  suppressed: { observation_id: string; note: string }[]
  already_applied: string[]
  counts: Provenanced<Record<string, number>>
  honesty_note: string
  grounding: string
}

export const fetchQueue = (id: string) =>
  get<ImprovementQueue>(`/api/capabilities/${id}/queue`)

export const acceptProposal = (id: string, observation_id: string) =>
  post<{ intent_version: number; evidence_ref: string; tier: TierResult }>(
    `/api/capabilities/${id}/queue/accept`, { observation_id },
  )

/** Categories that describe the world author a policy; the other two describe the proposal. */
export const REJECTION_CATEGORIES = [
  { value: 'contractual', label: 'Contractual', writes: true },
  { value: 'regulatory', label: 'Regulatory', writes: true },
  { value: 'capacity', label: 'Capacity', writes: true },
  { value: 'already_tried', label: 'Already tried', writes: false },
  { value: 'wrong_grounding', label: 'Wrong grounding', writes: false },
] as const

export const rejectProposal = (
  id: string, observation_id: string, reason_category: string, reason: string,
) =>
  post<{
    intent_version: number
    constraint_written: { id: string; statement: string } | null
    note: string
  }>(`/api/capabilities/${id}/queue/reject`, { observation_id, reason_category, reason })
