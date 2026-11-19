# Hosting short-lived micro-apps

One Node 24 process serves multiple share links from one SQLite file. Publishing creates a random link, an empty JSON document (or supplied initial state), an expiry time and a private, app-specific finish credential. Every visitor with the share link can read and change that app's document. This fits a temporary collaborative poll or a throwaway shared list. Private group membership, one-person-one-vote, media uploads and authenticated enterprise actions require product-specific controls.

Each app consists of one self-contained HTML file with inline CSS and JavaScript. The host serves it in a sandboxed iframe. A small browser API provides revision-checked access to the app's document. The Studio authoring server, credentials, workflow connectors and generated React builds are separate. Publish self-contained micro-app files with the CLI below. Studio's generated workflow applications currently depend on its local runner and require an adapter before they can use this host.

## Try it locally

Run these commands from the Semantic Studio repository in a POSIX shell with Node 24. They start the host on loopback, generate a local publisher secret and publish the included poll for one hour. Preserve the secret privately if reusing this host. A restarted host must use the same database file to recover existing apps.

```sh
export MICRO_HOST_TOKEN="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")"
npm run micro:host &
npm run micro:manage -- publish micro-host/examples/weekend-poll.html 3600
```

If the host is still starting, wait for its listening message and rerun publish. The result contains `url`, `id`, `expiresAt` and `finishToken`. Share only `url`. Two browser sessions can vote on it and see each other's totals. Loopback links work on the host computer. Publishing against a remote instance returns its public URL.

An owner or trusted completion job can close the app as soon as its work is done:

```sh
npm run micro:manage -- close APP_ID
```

The CLI can use the publisher token or a `MICRO_FINISH_TOKEN` for that individual app. A backend job can send `DELETE /a/APP_ID` with the finish token as a Bearer credential. Keep it server-side when normal participants should lack deletion authority. The publisher can repeat a close request after a lost response. An already deleted app no longer recognizes an app-specific finish token.

## Prepare an internet-accessible instance

Build the included container with the micro-host directory as its build context. It uses Node's built-in HTTP and SQLite modules and runs as the non-root node user. Supply the publisher secret via the host's secret manager. Attach a persistent writable volume at `/data`. Put a TLS reverse proxy or managed HTTPS ingress in front of **one replica**. If proxying on the same machine, this loopback-published port is sufficient:

```sh
docker build -t semantic-micro-host micro-host/
docker run -d --name semantic-micro-host --restart unless-stopped \
  --env MICRO_HOST_TOKEN --mount source=semantic-micro-data,target=/data \
  -p 127.0.0.1:4747:4747 semantic-micro-host
```

Set `MICRO_HOST_URL` to the instance's actual HTTPS origin when using the publishing CLI. Configure ingress limits for request rate and bandwidth before opening a public campaign. Avoid retaining full share paths in proxy logs when links are confidential. The service also runs directly via `node micro-host/start.mjs` on a VM or container host with persistent disk. A static host or ephemeral function filesystem cannot preserve this database between invocations.

| Setting | Default / behavior |
| --- | --- |
| `MICRO_HOST_TOKEN` | Required publisher secret, at least 32 characters. |
| `MICRO_HOST_DB` | `work/micro-host/apps.sqlite` locally, `/data/apps.sqlite` in the image. Use a dedicated file. |
| `MICRO_HOST_BIND`, `PORT` | `127.0.0.1:4747` locally. The image listens on all container interfaces. |
| `MICRO_HOST_URL` | Publishing CLI destination. Defaults to loopback. Remote destinations require HTTPS. |
| `MICRO_FINISH_TOKEN` | Optional CLI credential scoped to closing a single app. |
| `GET /health` | Readiness response for a running instance. |

## Database contract and lifecycle

Place `<!-- studio:db -->` before scripts that use the database. Each read returns `{revision, state}`. A write replaces the app's JSON object only if its supplied revision is current. A successful write returns the updated revision and state. A conflict raises an error with `status === 409`. Read again and reapply the intended change. The sample poll shows a bounded retry and refreshes visible totals every three seconds.

```js
const current = await studioDB.read();
await studioDB.write(current.revision, { ...current.state, title: 'Park picnic' });
```

| Operation | Effect |
| --- | --- |
| Publish | `POST /apps` with publisher Bearer credential and JSON `{html, state?, ttlSeconds?}`. Returns 201. |
| Visit | `GET /a/:id` serves the application. The host bridge addresses only the current app's document. |
| Read/write | `GET /a/:id/state` and `PUT /a/:id/state` with JSON `{revision,state}`. Treat the link as a shared read/write capability. |
| Finish | Authorized `DELETE /a/:id` removes its page, state and finish-token hash in one database operation. The link returns 404. |
| Expire | Reads and writes stop at expiry. A sweep runs on startup, every 30 seconds and before publishing. Reopening a stopped host sweeps overdue data before listening. |

The default lifetime is 24 hours and the maximum is 30 days. The initial service limits each page to 256 KiB, shared state to 64 KiB and the host to 100 active apps. No idle process runs per app. SQLite FULL auto-vacuum compacts a dedicated database as rows are deleted, leaving the shared database schema in place for the next app. Host backup and proxy retention follow their operator's policies. [SQLite auto-vacuum documentation](https://www.sqlite.org/pragma.html#pragma_auto_vacuum).

The iframe permits scripts while keeping the page on an opaque origin. The trusted parent mediates database access, and the service sends a content policy restricting network connections and external resources. Use inline assets for this version. Publish code from trusted authors. Anyone holding a link can replace its document, and every open tab should surface a closed or expired app when its next database request fails. [Browser sandbox policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox).

Run `npm run test:micro-host` for lifecycle, write-conflict, credential, restart and disk-reclamation coverage. The test suite uses a temporary database and an ephemeral loopback port.
