import test from 'node:test';
import assert from 'node:assert/strict';
import { finishBulletin, startBulletin, replayProfile, sample } from '../micro-apps/gta/behavior';
import { buildGtaCreator } from '../micro-apps/gta/build';

test('a bulletin requires a validated recap and an asset receipt', () => {
  assert.throws(() => startBulletin('short'));
  const started = startBulletin(sample.description);
  assert.equal(started.next.state, 'render_requested');
  assert.throws(() => finishBulletin(started.next, ''));
  assert.equal(finishBulletin(started.next, 'png-1').next.state, 'ready');
});

test('fictional ranks and bounty accumulate across validated incidents', () => {
  const first = { description: sample.description, category: 'traffic' } as const;
  const second = {
    description: 'A taco van became the unofficial mascot of the road rally.',
    category: 'mayhem',
  } as const;
  const record = replayProfile({ alias: sample.alias, incidents: [first, second] });
  assert.equal(record.current.revision, 2);
  assert.equal(record.bounty, 5500);
  assert.equal(record.rank, 'Person of Interest');
  assert.equal(record.stars, 2);
  assert.deepEqual(
    record.transitions.map((t) => t.transitionId),
    ['open_dossier', 'extend_dossier'],
  );
  assert.throws(() => replayProfile({ alias: '', incidents: [first] }));
});

test('Studio builds a single host-sized HTML file with both creator modes', async () => {
  const html = await buildGtaCreator();
  assert.match(html, /Breaking News/);
  assert.match(html, /Criminal Records/);
  assert.match(html, /data:image\/jpeg;base64/);
  assert.ok(Buffer.byteLength(html) <= 256 * 1024);
});
