import {
  MAX_INCIDENTS,
  MAX_PROFILES,
  replayProfile,
  sample,
  startBulletin,
  finishBulletin,
  stories,
  type Category,
  type Profile,
} from './behavior';
import { defaultArt, loadImage, drawCard, type Card, type Format } from './card';

function byId<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}
const alias = byId<HTMLInputElement>('alias');
const description = byId<HTMLTextAreaElement>('description');
const category = byId<HTMLSelectElement>('category');
const district = byId<HTMLSelectElement>('district');
const file = byId<HTMLInputElement>('image');
const profilesMenu = byId<HTMLSelectElement>('saved-profile');
const recordInput = byId<HTMLInputElement>('load-record');
const canvas = byId<HTMLCanvasElement>('card');
const form = byId<HTMLFormElement>('composer');
const create = byId<HTMLButtonElement>('create');
const status = (message: string) => {
  byId('status').textContent = message;
};
const storageKey = 'semantic-studio.gta-creator.dossiers.v1';
const money = (value: number) => '$' + value.toLocaleString('en-US');
let mode: 'news' | 'records' = 'news';
let format: Exclude<Format, 'news'> = 'poster';
let bulletin = { ...sample };
let isSample = true;
let profiles: Profile[] = [];
let selectedProfile = -1;
let photo: HTMLImageElement | undefined;
let imageTicket = 0;
let renderTicket = 0;
let rendering = Promise.resolve();
let busy = false;
const exampleProfile: Profile = {
  alias: sample.alias,
  incidents: [{ description: sample.description, category: sample.category }],
};

function parseProfiles(raw: string): Profile[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length > MAX_PROFILES)
    throw new Error('This record archive is too large.');
  return parsed.map((profile: Profile) => {
    replayProfile(profile);
    return {
      alias: profile.alias,
      incidents: profile.incidents.map(({ description, category }) => ({ description, category })),
    };
  });
}
try {
  profiles = parseProfiles(localStorage.getItem(storageKey) || '[]');
} catch {
  /* Hosted iframe may restrict browser storage. */
}
function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(profiles));
    return true;
  } catch {
    return false;
  }
}

const list = (id: string, values: string[]) => {
  byId(id).replaceChildren(
    ...values.map((value) => {
      const li = document.createElement('li');
      li.textContent = value;
      return li;
    }),
  );
};

function updateDossiers() {
  const active = profiles[selectedProfile];
  byId('incident-count').textContent = active ? String(active.incidents.length) : 'Sample';
  list(
    'history',
    (active || exampleProfile).incidents
      .slice()
      .reverse()
      .map((incident) => stories[incident.category].charge + ' · ' + incident.description),
  );
  const chart = profiles
    .map((p) => ({ alias: p.alias, ...replayProfile(p) }))
    .sort((a, b) => b.bounty - a.bounty || a.alias.localeCompare(b.alias));
  list(
    'leaderboard',
    chart.length
      ? chart.map((p) => p.alias + ' · ' + p.rank + ' · ' + money(p.bounty))
      : ['Your saved profiles will appear here.'],
  );
  profilesMenu.replaceChildren(
    new Option('Unsaved profile', '-1'),
    ...profiles.map((p, i) => new Option(p.alias, String(i))),
  );
  profilesMenu.value = String(selectedProfile);
}

function fillStory(story: typeof sample) {
  alias.value = story.alias;
  district.value = story.district;
  category.value = story.category;
  description.value = story.description;
  count();
}

function count() {
  byId('count').textContent = description.value.length + ' / 240';
}
description.addEventListener('input', count);
function clearPhoto() {
  ++imageTicket;
  photo = undefined;
  file.value = '';
  byId('reset-image').hidden = true;
}

async function render() {
  const ticket = ++renderTicket;
  const [street, portrait] = await defaultArt;
  if (ticket !== renderTicket) return;
  let card: Card;
  if (mode === 'news') {
    const started = startBulletin(bulletin.description);
    const headlines = {
      traffic: 'Traffic comes to a standstill',
      chase: 'Scenic detour goes off script',
      stunt: 'Gravity takes the day off',
      mayhem: 'Another quiet day goes sideways',
    };
    card = {
      format: 'news',
      title: headlines[bulletin.category],
      strap: bulletin.district.toUpperCase() + '  /  PLAY SESSION',
      details: bulletin.description,
      credit: 'Filed by ' + bulletin.alias,
    };
    drawCard(canvas, card, photo || street);
    const finished = finishBulletin(started.next, 'bulletin-png');
    list('trace', [
      started.evidence.eventType + ' → ' + started.next.state,
      finished.evidence.eventType + ' → ' + finished.next.state,
    ]);
    byId('badge').textContent = isSample ? 'Sample bulletin' : 'Bulletin ready';
  } else {
    const profile = profiles[selectedProfile] || exampleProfile;
    const record = replayProfile(profile);
    const last = profile.incidents.at(-1);
    const details = last
      ? stories[last.category].charge + '. ' + last.description
      : 'No incidents recorded.';
    card = {
      format,
      title: profile.alias,
      strap:
        format === 'poster'
          ? 'WANTED  /  ' + record.rank.toUpperCase()
          : format === 'record'
            ? 'ARREST RECORD  /  ' + profile.incidents.length + ' INCIDENTS'
            : 'MUGSHOT  /  ' + record.rank.toUpperCase(),
      details:
        format === 'mugshot'
          ? last
            ? stories[last.category].charge
            : 'Fictional character'
          : details,
      credit: money(record.bounty) + ' FICTIONAL BOUNTY',
      totals: record.stars + '/5 WANTED · ' + record.heat + ' HEAT',
    };
    drawCard(canvas, card, photo || portrait);
    list(
      'trace',
      record.transitions.map(
        (t) => t.eventType + ' → ' + t.nextState + ' · revision ' + (t.revision + 1),
      ),
    );
    byId('badge').textContent = profiles[selectedProfile] ? record.rank : 'Sample dossier';
    updateDossiers();
  }
  byId('caption').textContent = card.title + ' · ' + card.details + ' · ' + card.credit;
  canvas.setAttribute('aria-label', card.strap + '. ' + byId('caption').textContent);
}
function repaint() {
  rendering = render().catch((error) => {
    status(error.message);
    throw error;
  });
  void rendering.catch(() => {});
}
function switchMode(next: typeof mode) {
  mode = next;
  const records = mode === 'records';
  byId('news').setAttribute('aria-pressed', String(!records));
  byId('records').setAttribute('aria-pressed', String(records));
  byId('form-title').textContent = records ? 'Log an incident' : 'Write the bulletin';
  byId('alias-label').textContent = records ? 'Fictional alias' : 'Creator credit';
  for (const id of ['profile-tools', 'dossier', 'formats']) byId(id).hidden = !records;
  for (const id of ['district-field', 'remix']) byId(id).hidden = records;
  byId('link-label').hidden = true;
  create.textContent = records ? 'Add to record' : 'Generate bulletin';
  clearPhoto();
  status('');
  fillStory(
    records && profiles[selectedProfile]
      ? { ...sample, alias: profiles[selectedProfile].alias, description: '' }
      : records
        ? sample
        : bulletin,
  );
  repaint();
}
byId('news').onclick = () => switchMode('news');
byId('records').onclick = () => {
  if (selectedProfile === -1 && profiles.length) selectedProfile = 0;
  switchMode('records');
};
byId('example').onclick = () =>
  fillStory(mode === 'records' ? { ...sample, alias: alias.value || sample.alias } : sample);
byId('new-profile').onclick = () => {
  selectedProfile = -1;
  alias.value = '';
  description.value = '';
  count();
  clearPhoto();
  repaint();
  alias.focus();
};
profilesMenu.onchange = () => {
  selectedProfile = Number(profilesMenu.value);
  alias.value = profiles[selectedProfile]?.alias || '';
  description.value = '';
  count();
  clearPhoto();
  repaint();
};
byId('formats').onclick = (event) => {
  const selected = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-format]');
  if (!selected) return;
  format = selected.dataset.format as typeof format;
  byId('formats')
    .querySelectorAll('button')
    .forEach((button) => button.setAttribute('aria-pressed', String(button === selected)));
  repaint();
};
file.onchange = async () => {
  const upload = file.files?.[0];
  if (!upload) return;
  const ticket = ++imageTicket;
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(upload.type) ||
    upload.size > 12 * 1024 * 1024
  ) {
    status('Choose a PNG, JPEG or WebP image under 12 MB.');
    file.value = '';
    return;
  }
  const url = URL.createObjectURL(upload);
  try {
    const loaded = await loadImage(url);
    if (ticket !== imageTicket) return;
    photo = loaded;
    byId('reset-image').hidden = false;
    status('Image added to the preview.');
    repaint();
  } catch (error) {
    if (ticket === imageTicket) status((error as Error).message);
  } finally {
    URL.revokeObjectURL(url);
  }
};
byId('reset-image').onclick = () => {
  clearPhoto();
  repaint();
  status('Image removed.');
};

form.onsubmit = async (event) => {
  event.preventDefault();
  if (busy) return;
  busy = create.disabled = true;
  const entry = { description: description.value.trim(), category: category.value as Category };
  const name = alias.value.trim();
  try {
    if (!name) throw new Error('Enter a fictional alias or creator credit.');
    if (mode === 'news') {
      startBulletin(entry.description);
      bulletin = { ...entry, alias: name, district: district.value };
      isSample = false;
      byId('link-label').hidden = true;
      repaint();
      await rendering;
      status('Bulletin ready.');
    } else {
      const previous = profiles[selectedProfile]?.incidents || [];
      if (previous.length >= MAX_INCIDENTS)
        throw new Error('This record has 40 incidents. Export it and start another profile.');
      if (!profiles[selectedProfile] && profiles.length >= MAX_PROFILES)
        throw new Error('This device has 12 profiles. Continue one of the saved profiles.');
      const profile = { alias: name, incidents: [...previous, entry] };
      replayProfile(profile);
      if (selectedProfile === -1) selectedProfile = profiles.length;
      profiles[selectedProfile] = profile;
      const saved = persist();
      description.value = '';
      count();
      repaint();
      await rendering;
      status(
        saved
          ? 'Incident added to your record.'
          : 'Incident added. Export records to keep this session.',
      );
    }
  } catch (error) {
    status((error as Error).message);
  } finally {
    busy = create.disabled = false;
  }
};

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
byId('download').onclick = async () => {
  try {
    await rendering;
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (value) => (value ? resolve(value) : reject(new Error('Could not export this card.'))),
        'image/png',
      ),
    );
    download(blob, mode === 'news' ? 'vice-city-bulletin.png' : 'vice-city-' + format + '.png');
  } catch (error) {
    status((error as Error).message);
  }
};
byId('save-record').onclick = () => {
  if (!profiles.length) {
    status('Add an incident before exporting records.');
    return;
  }
  download(
    new Blob([JSON.stringify(profiles, null, 2)], { type: 'application/json' }),
    'vice-city-records.json',
  );
};
recordInput.onchange = async () => {
  const imported = recordInput.files?.[0];
  if (!imported) return;
  try {
    if (imported.size > 256 * 1024) throw new Error('Choose a records archive under 256 KiB.');
    const incoming = parseProfiles(await imported.text());
    if (!incoming.length) throw new Error('This archive has no profiles.');
    const unique = new Map<string, Profile>();
    for (const profile of [...profiles, ...incoming]) unique.set(JSON.stringify(profile), profile);
    if (unique.size > MAX_PROFILES)
      throw new Error('Import would exceed this device’s 12 profile limit.');
    profiles = [...unique.values()];
    persist();
    selectedProfile = profiles.indexOf(unique.get(JSON.stringify(incoming[0]))!);
    switchMode('records');
    status('Records imported.');
  } catch (error) {
    status((error as Error).message);
  } finally {
    recordInput.value = '';
  }
};
byId('remix').onclick = async () => {
  const url = new URL(location.href);
  if (url.protocol === 'file:') {
    status('Open the hosted site or the Studio preview to create a remix link.');
    return;
  }
  url.pathname = url.pathname.replace(/\/page$/, '');
  url.hash = 'remix=' + encodeURIComponent(JSON.stringify(bulletin));
  const field = byId<HTMLInputElement>('link');
  field.value = url.href;
  byId('link-label').hidden = false;
  field.focus();
  field.select();
  try {
    await navigator.clipboard.writeText(url.href);
    status('Remix link copied.');
  } catch {
    status('Copy the selected remix link.');
  }
};
try {
  if (location.hash.startsWith('#remix=')) {
    const value = JSON.parse(decodeURIComponent(location.hash.slice(7))) as typeof sample;
    if (
      typeof value.alias !== 'string' ||
      value.alias.length > 32 ||
      typeof value.description !== 'string' ||
      !Object.hasOwn(stories, value.category) ||
      ![...district.options].some((option) => option.value === value.district)
    )
      throw new Error();
    startBulletin(value.description);
    bulletin = value;
    isSample = false;
  }
} catch {
  /* Invalid or outdated remix links open the sample. */
}
if (!location.pathname.startsWith('/creator')) byId('back').removeAttribute('href');
fillStory(bulletin);
repaint();
