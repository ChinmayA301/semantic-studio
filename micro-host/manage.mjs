import { readFile } from 'node:fs/promises';
const [command, argument, lifetime] = process.argv.slice(2);
const host = new URL(process.env.MICRO_HOST_URL || 'http://127.0.0.1:4747');
if (
  host.protocol !== 'https:' &&
  !(host.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(host.hostname))
) {
  throw new Error('Use an HTTPS host URL for remote publishing');
}
const token =
  (command === 'close' && process.env.MICRO_FINISH_TOKEN) || process.env.MICRO_HOST_TOKEN;
if (!token) throw new Error('Set MICRO_HOST_TOKEN');
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
let response;
if (command === 'publish' && argument) {
  const html = await readFile(argument, 'utf8');
  response = await fetch(new URL('/apps', host), {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify({ html, ttlSeconds: Number(lifetime || 86400) }),
  });
} else if (command === 'close' && /^[a-f0-9]{48}$/.test(argument)) {
  response = await fetch(new URL('/a/' + argument, host), {
    method: 'DELETE',
    redirect: 'error',
    headers,
  });
} else {
  throw new Error('Usage: publish <html-file> [lifetime-seconds] or close <app-id>');
}
const result = await response.json();
if (!response.ok) throw new Error(result.error || response.statusText);
if (result.path) result.url = new URL(result.path, host).href;
console.log(JSON.stringify(result, null, 2));
