import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOperations, compare, compile, evaluateDecision, fixtures, initial, revisionFor, savedDraft } from '../lib/intent.mjs';
import { githubRepository, parseGitHub } from '../lib/github.mjs';
import { visiblePaths } from '../companion.mjs';

test('scope regression is visible even when the ordinary case passes', () => {
  const draft = savedDraft('show broad');
  const candidate = applyOperations(initial, draft.operations);
  const review = compare(initial, candidate, draft.fixture, 0.60);
  assert.equal(review.allowed, false);
  assert.equal(review.checks[0].passed, true);
  assert.equal(review.checks[1].passed, false);
  assert.equal(review.cases.find(item => item.fixture.id === 'borderline').after.outcome, 'Escalate');
  assert.equal(review.cases.find(item => item.fixture.id === 'missing-isf').after.outcome, 'Monitor');
});

test('a scoped edit changes the threshold outcome and retains approval boundaries', () => {
  const draft = savedDraft('lower it to 0.60');
  const candidate = applyOperations(initial, draft.operations);
  const review = compare(initial, candidate, draft.fixture, 0.60);
  assert.equal(review.allowed, true);
  assert.equal(review.cases.find(item => item.fixture.id === 'missing-isf').after.outcome, 'Escalate');
  assert.equal(review.cases.find(item => item.fixture.id === 'outreach-cap').after.effects[1].status, 'blocked');
  assert.notEqual(revisionFor(candidate), revisionFor(initial));
  assert.equal(revisionFor(candidate), revisionFor({ ...candidate }));
});

test('validation rejects invalid, duplicate, arbitrary, and no-op drafts', () => {
  assert.throws(() => applyOperations(initial, [{ op: 'set-threshold', value: '0.6' }]));
  assert.throws(() => applyOperations(initial, [{ op: 'set-threshold', value: 0.6 }, { op: 'set-threshold', value: 0.61 }]));
  assert.throws(() => applyOperations(initial, [{ op: 'execute-code', value: 'something' }]));
  assert.equal(compare(initial, initial).allowed, false);
  assert.equal(compare(initial, { ...initial, threshold: 0.65 }, undefined, 0.60).allowed, false);
  assert.throws(() => compare(initial, initial, fixtures[0]));
});

test('decision uses raw score and applies mandatory rule at the exact boundary', () => {
  const ir = compile(initial);
  assert.equal(evaluateDecision(ir, { score: 0.699999, missingIsf: false }).escalates, false);
  assert.equal(evaluateDecision(ir, { score: 0.70, missingIsf: false }).escalates, true);
  assert.equal(evaluateDecision(ir, { score: 0.41, missingIsf: true }).authoritativeRule, 'r1');
});

test('GitHub import pins a commit and loads the matching tree', async () => {
  const urls = [];
  const sha = 'a'.repeat(40);
  const treeSha = 'b'.repeat(40);
  const request = async (url, init) => {
    urls.push(url);
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization, 'Bearer test-token');
    if (urls.length === 1) return Response.json({ default_branch: 'main' });
    if (urls.length === 2) return Response.json({ sha, commit: { tree: { sha: treeSha } } });
    return Response.json({ tree: [{ type: 'blob', path: 'src/index.ts' }] });
  };
  const repo = await githubRepository('https://github.com/someone/sample.git', { request, token: 'test-token' });
  assert.deepEqual(repo.files, ['src/index.ts']);
  assert.equal(repo.sha, sha);
  assert.match(urls[2], new RegExp(treeSha + '\\?recursive=1$'));
  for (const bad of ['https://github.com@bad.test/a/b', 'https://bad.test/user/repo', 'someone/..']) {
    assert.throws(() => parseGitHub(bad));
  }
});

test('worktree observer reports safe changed path names and suppresses secrets', () => {
  assert.deepEqual(visiblePaths(' M src/index.js\0?? .env\0R  docs/new.md\0docs/old.md\0?? private.key\0'), [
    'M src/index.js', 'R docs/new.md',
  ]);
});
