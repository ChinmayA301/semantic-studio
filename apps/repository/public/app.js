const byId = id => document.getElementById(id);
const dom = Object.fromEntries([
  'connection', 'revision', 'prompt-form', 'prompt', 'provider', 'provider-note', 'build', 'broad',
  'reset', 'events', 'graph', 'graph-status', 'inspector', 'review-subtitle', 'replay', 'accept',
  'checks', 'fixture', 'preview', 'status', 'notice', 'repo-dialog', 'repo-open', 'repo-close',
  'repo-form', 'repo-url', 'repo-status', 'repo-result'
].map(id => [id, byId(id)]));
const get = id => dom[id];
const model = {
  state: null, proposal: null, comparison: null, selected: null, fixture: null, recent: null,
  events: new Map(), busy: false, pendingOperations: [], pendingProposal: null
};

function element(tag, children = [], attributes = {}) {
  const result = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== null) result.setAttribute(name, String(value));
  }
  for (const child of [].concat(children)) {
    if (child !== undefined && child !== null) result.append(child);
  }
  return result;
}

const pill = (message, kind = 'mild') => element('span', message, { class: 'pill ' + kind });
const number = value => Number.isFinite(value) ? value.toFixed(2) : '—';

async function request(path, body) {
  const options = body === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  };
  const response = await fetch('/api/' + path, options);
  if (!response.ok) {
    const failure = await response.json().catch(() => ({}));
    throw new Error(failure.error?.message ?? failure.error ?? failure.message ?? 'Request failed (' + response.status + ')');
  }
  return response.json();
}

function acceptEnabled() {
  return model.proposal && model.comparison?.allowed && !model.busy;
}

function controls() {
  for (const key of ['build', 'broad', 'reset', 'provider']) get(key).disabled = model.busy || !model.state;
  get('replay').disabled = model.busy || !model.proposal;
  get('accept').disabled = !acceptEnabled();
  get('accept').title = model.comparison && !model.comparison.allowed
    ? 'Required checks must pass before acceptance.' : '';
  for (const field of get('inspector').querySelectorAll('input, button')) field.disabled = model.busy;
}

function alert(message = '') {
  get('notice').textContent = message;
  get('notice').hidden = !message;
}

async function perform(task, label) {
  if (model.busy) return;
  model.busy = true;
  alert();
  get('status').textContent = label;
  controls();
  try {
    await task();
    get('status').textContent = 'Workspace updated.';
  } catch (error) {
    model.pendingOperations = [];
    model.pendingProposal = null;
    graphView();
    alert(error.message);
  } finally {
    model.busy = false;
    controls();
  }
}

function effectiveDefinition() {
  const definition = { ...model.state?.baseline };
  for (const operation of model.pendingOperations.length ? model.pendingOperations : model.proposal?.operations ?? []) {
    if (operation.op === 'set-threshold') definition.threshold = operation.value;
    if (operation.op === 'set-missing-isf-rule') definition.missingIsfRule = operation.enabled;
    if (operation.op === 'set-outreach-limit') definition.outreachLimit = operation.value;
  }
  return definition;
}

function addEvents(events, live = false) {
  for (const item of events) {
    model.events.set(item.id ?? [item.kind, item.label, item.detail].join('|'), item);
    if (live && item.blockId) model.recent = item.blockId;
    if (live && model.busy && item.kind === 'draft' && item.proposalId && item.operation) {
      if (model.pendingProposal !== item.proposalId) model.pendingOperations = [];
      model.pendingProposal = item.proposalId;
      model.pendingOperations.push(item.operation);
    }
  }
  if (model.events.size > 100) model.events = new Map([...model.events.entries()].slice(-100));
  const stream = [...model.events.values()].slice(-14).reverse();
  get('events').replaceChildren(...(stream.length ? stream.map(item =>
    element('li', [element('strong', item.label), item.detail && element('p', item.detail)].filter(Boolean))
  ) : [element('li', [element('strong', 'Workspace ready'), element('p', 'Build a draft to see agent actions and runtime events here.')])]));
  if (live) graphView();
}

function fixtureList() {
  const list = new Map((model.state?.fixtures ?? []).map(item => [item.id, item]));
  for (const row of model.comparison?.cases ?? []) if (row.fixture) list.set(row.fixture.id, row.fixture);
  return [...list.values()];
}

function providerView() {
  const previous = get('provider').value;
  const providers = new Map([['demo', { id: 'demo', label: 'Saved demo', configured: true }]]);
  for (const provider of model.state?.providers ?? []) providers.set(provider.id, provider);
  get('provider').replaceChildren(...[...providers.values()].map(provider => element('option',
    provider.label + (provider.configured ? '' : ' · set up required'), {
      value: provider.id, disabled: provider.configured ? undefined : '', title: provider.model ?? undefined
    }
  )));
  get('provider').value = providers.get(previous)?.configured ? previous : 'demo';
  providerNote();
}

function providerNote() {
  const id = get('provider').value;
  const provider = model.state?.providers?.find(item => item.id === id);
  get('provider-note').textContent = id === 'demo' ? 'Uses a saved proposal for the freight demonstration.' :
    [provider?.model, 'Builds an editable draft on the selected provider.'].filter(Boolean).join(' · ');
}

function blockRole(block) {
  const signature = [block.id, block.kind, block.label].join(' ').toLowerCase();
  if (/constraint|outreach|limit/.test(signature)) return 'constraint';
  if (/decision|escalation rule|n5/.test(signature)) return 'decision';
  return '';
}

function graphView() {
  if (!model.state) return;
  const definition = effectiveDefinition();
  const blocks = model.state.blocks ?? [];
  get('graph').style.setProperty('--nodes', Math.max(1, blocks.length));
  get('graph-status').textContent = model.pendingOperations.length ? 'Draft in progress' :
    model.proposal ? 'Draft definition' : 'Active definition';
  get('graph').replaceChildren(...blocks.map(block => {
    const role = blockRole(block);
    const data = role === 'decision' ? 'Threshold ' + number(definition.threshold) :
      role === 'constraint' ? 'Outreach limit ' + definition.outreachLimit : '';
    const button = element('button', [
      element('span', [element('span', block.kind), element('code', block.id)], { class: 'block-meta' }),
      element('strong', block.label), data && element('span', data, { class: 'block-value' })
    ].filter(Boolean), {
      type: 'button', class: 'block', 'aria-pressed': model.selected === block.id,
      'data-recent': model.recent === block.id
    });
    button.addEventListener('click', () => selectBlock(block.id, true));
    return button;
  }));
}

function selectBlock(id, focus = false) {
  model.selected = id;
  graphView();
  inspectorView();
  controls();
  if (focus) get('graph').querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
}

function operationForm(role, definition) {
  const form = element('form', [], { class: 'typed-form' });
  const flag = element('input', [], { type: 'checkbox', id: 'missing-rule' });
  flag.checked = definition.missingIsfRule;
  const field = element('input', [], {
    id: 'typed-value', type: 'number', required: '', min: role === 'decision' ? '0.50' : '0',
    max: role === 'decision' ? '0.80' : '10', step: role === 'decision' ? '0.01' : '1',
    value: role === 'decision' ? definition.threshold : definition.outreachLimit
  });
  form.append(element('label', role === 'decision' ? 'Threshold' : 'Outreach limit', { for: field.id }), field);
  if (role === 'decision') form.append(element('label', [flag, ' Missing ISF overrides score']));
  form.append(element('button', 'Stage change', { class: 'button quiet', type: 'submit' }));
  form.addEventListener('submit', event => {
    event.preventDefault();
    const baseline = model.state.baseline;
    const current = effectiveDefinition();
    const next = role === 'decision' ? { ...current, threshold: field.valueAsNumber, missingIsfRule: flag.checked } :
      { ...current, outreachLimit: field.valueAsNumber };
    const operations = [];
    if (next.threshold !== baseline.threshold) operations.push({ op: 'set-threshold', value: next.threshold });
    if (next.missingIsfRule !== baseline.missingIsfRule) operations.push({ op: 'set-missing-isf-rule', enabled: next.missingIsfRule });
    if (next.outreachLimit !== baseline.outreachLimit) operations.push({ op: 'set-outreach-limit', value: next.outreachLimit });
    if (!operations.length) {
      alert('Change a typed field before staging a draft.');
      return;
    }
    perform(async () => updateProposal(await request('draft', {
      operations, proposalId: model.proposal?.id, fixtureId: model.fixture
    })), 'Validating the typed draft.');
  });
  return form;
}

function inspectorView() {
  const block = model.state?.blocks?.find(item => item.id === model.selected);
  if (!block) return;
  const contract = [
    block.inputs?.length ? element('span', ['Inputs ', element('code', block.inputs.join(', '))]) : null,
    block.outputs?.length ? element('span', ['Outputs ', element('code', block.outputs.join(', '))]) : null
  ].filter(Boolean);
  const detail = element('div', [
    element('h3', block.label), element('p', block.description), element('div', contract, { class: 'contract' })
  ]);
  const role = blockRole(block);
  get('inspector').replaceChildren(detail, ...(role ? [operationForm(role, effectiveDefinition())] : []));
}

function reviewView() {
  const fixtures = fixtureList();
  if (!fixtures.some(item => item.id === model.fixture)) model.fixture = fixtures[0]?.id;
  get('fixture').replaceChildren(...fixtures.map(item => element('option', item.label, { value: item.id })));
  if (model.fixture) get('fixture').value = model.fixture;
  if (!model.proposal || !model.comparison) {
    get('checks').replaceChildren();
    get('review-subtitle').textContent = 'Run baseline and draft on the same shipment.';
    compareFixture();
    return;
  }
  const proposal = model.proposal;
  get('review-subtitle').textContent = model.comparison.allowed ?
    'Required checks passed on this comparison.' : 'A required check failed. Fix the draft before acceptance.';
  const heading = element('div', [
    element('strong', proposal.title), pill(proposal.source === 'demo' ? 'Saved demo' : proposal.source ?? 'Draft'),
    proposal.summary && element('p', proposal.summary)
  ].filter(Boolean), { class: 'proposal-heading' });
  const checks = [...(model.comparison.checks ?? [])].sort((left, right) => Number(left.passed) - Number(right.passed));
  get('checks').replaceChildren(heading, ...checks.map(check => element('div', [
    pill(check.passed ? 'Pass' : 'Fail', check.passed ? 'success' : 'failure'),
    element('span', [element('strong', check.label), check.detail ? ' · ' + check.detail : ''])
  ], { class: 'check' })));
  compareFixture();
}

function snapshot(title, run, fixture) {
  const section = element('section', [], { class: 'snapshot' });
  section.append(element('div', [
    element('h3', title), run && pill(run.outcome, run.outcome === 'Escalate' ? 'failure' : 'success')
  ].filter(Boolean), { class: 'snapshot-header' }));
  if (!run) {
    section.append(element('p', fixture ?
      'Score ' + number(fixture.score) + ' · ISF ' + (fixture.missingIsf ? 'missing' : 'on file') +
      ' · Outreach ' + fixture.outreachCount : 'Build or stage a proposal to compare its runtime trace.'));
    return section;
  }
  section.append(element('p', run.reason));
  const trace = element('ol', [], { class: 'trace' });
  for (const event of run.trace ?? []) {
    const button = element('button', [
      element('strong', event.label), event.status && pill(event.status), element('p', event.detail)
    ].filter(Boolean), { type: 'button' });
    button.addEventListener('click', () => selectBlock(event.blockId, true));
    trace.append(element('li', button));
  }
  section.append(trace);
  const effects = (run.effects ?? []).map(effect => pill(effect.label + ' · ' + effect.status, 'mild'));
  if (effects.length) section.append(element('div', effects, { class: 'effects', 'aria-label': 'Recorded effects' }));
  return section;
}

function compareFixture() {
  const row = model.comparison?.cases?.find(item => item.fixture?.id === model.fixture);
  if (!row) {
    const fixture = fixtureList().find(item => item.id === model.fixture);
    const baseline = model.state?.baselineCases?.find(item => item.fixture?.id === model.fixture)?.before;
    get('preview').replaceChildren(snapshot(baseline ? 'Baseline run' : 'Baseline input', baseline, fixture), snapshot('Draft run', null));
    return;
  }
  get('preview').replaceChildren(snapshot('Baseline run', row.before), snapshot('Draft run', row.after));
}

function updateProposal(response) {
  model.pendingOperations = [];
  model.pendingProposal = null;
  model.proposal = response.proposal;
  model.comparison = response.comparison;
  graphView();
  inspectorView();
  reviewView();
}

function renderRepo() {
  const repo = model.state?.repo;
  get('repo-open').textContent = repo?.name ?? 'GitHub repository';
  const target = get('repo-result');
  target.replaceChildren();
  if (!repo) return;
  const heading = element('div', [element('strong', repo.name),
    element('code', [repo.branch, repo.sha?.slice(0, 12)].filter(Boolean).join(' · '))
  ], { class: 'repo-info' });
  const files = (repo.files ?? []).slice(0, 200).map(path =>
    element('li', element('code', typeof path === 'string' ? path : path.path))
  );
  target.append(heading, element('ul', files, { class: 'repo-files', 'aria-label': 'Repository files' }));
}

async function loadState() {
  const next = await request('state');
  model.state = next;
  model.proposal = next.currentDraft?.proposal ?? null;
  model.comparison = next.currentDraft?.comparison ?? null;
  const decision = (next.blocks ?? []).find(block => blockRole(block) === 'decision');
  if (!(next.blocks ?? []).some(block => block.id === model.selected)) {
    model.selected = decision?.id ?? next.blocks?.[0]?.id;
  }
  get('revision').textContent = next.revision ?? '—';
  get('revision').title = next.revision ?? '';
  providerView();
  addEvents(next.events ?? []);
  graphView();
  inspectorView();
  reviewView();
  renderRepo();
}

get('prompt-form').addEventListener('submit', event => {
  event.preventDefault();
  const prompt = get('prompt').value.trim();
  if (!prompt) return alert('Enter a change request first.');
  const provider = get('provider').value;
  perform(async () => updateProposal(await request('propose', { prompt, provider })), 'Building a proposal.');
});
get('provider').addEventListener('change', providerNote);
get('broad').addEventListener('click', () => perform(async () => updateProposal(await request('propose', {
  prompt: 'Load the saved broad proposal to 0.55 that removes the missing ISF rule.', provider: 'demo'
})), 'Loading the saved overbroad draft.'));
get('fixture').addEventListener('change', () => {
  model.fixture = get('fixture').value;
  compareFixture();
});
get('replay').addEventListener('click', () => perform(async () => updateProposal(
  await request('replay', { proposalId: model.proposal.id, fixtureId: model.fixture })
), 'Replaying unchanged fixtures.'));
get('accept').addEventListener('click', () => {
  if (!acceptEnabled()) return;
  perform(async () => {
    await request('accept', { proposalId: model.proposal.id });
    model.proposal = null;
    model.comparison = null;
    await loadState();
  }, 'Accepting the reviewed draft.');
});
get('reset').addEventListener('click', () => perform(async () => {
  await request('reset', {});
  model.proposal = null;
  model.comparison = null;
  model.events.clear();
  model.recent = null;
  await loadState();
}, 'Resetting the demonstration.'));
get('repo-open').addEventListener('click', () => {
  get('repo-dialog').showModal();
});
get('repo-close').addEventListener('click', () => get('repo-dialog').close());
get('repo-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = get('repo-form').querySelector('button[type=submit]');
  button.disabled = true;
  get('repo-status').textContent = 'Reading repository metadata and tracked files.';
  try {
    const response = await request('repo', { url: get('repo-url').value.trim() });
    model.state.repo = response.repo;
    renderRepo();
    get('repo-status').textContent = 'Repository snapshot is ready.';
  } catch (error) {
    get('repo-status').textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

const stream = new EventSource('/api/events');
stream.addEventListener('open', () => {
  get('connection').dataset.live = 'true';
  get('connection').lastChild.textContent = ' Activity connected';
});
stream.addEventListener('error', () => {
  get('connection').dataset.live = 'false';
  get('connection').lastChild.textContent = ' Reconnecting';
});
stream.addEventListener('activity', event => {
  try { addEvents([JSON.parse(event.data)], true); } catch { /* Invalid event data is ignored. */ }
});

await perform(loadState, 'Loading the workspace.');
