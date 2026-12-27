# Local container build data — removed 2026-10-15

## What was removed
`~/Library/Application Support/com.apple.container` (~23 GB) — the data folder of Apple's
`container` tool, which `make image` uses to build this project's OCI image. It held:

- `containers/buildkit` — the BuildKit builder VM (`ghcr.io/apple/container-builder-shim/builder:0.13.1`)
- `snapshots/` — 13 build snapshots (~1.4 GB each) from the image builds on 2026-08-10 → 08-14
- `content/`, `kernels/` — downloaded image layers and the VM kernel

Nothing else on the Mac used it, and nothing had touched it since 2026-08-14. It went to the
macOS Trash (Finder "Put Back" restores it until the Trash is emptied). The `container` CLI
itself (`/usr/local/bin/container`) was left installed.

None of this is needed to run or develop the project: the repo, the Dockerfile and `fly.toml`
are unchanged, and the live demo is built on Fly's servers, not from local images.

## Rebuilding

### Run locally without any container (lightest)
See the README's local-dev section (`make dev` / backend + frontend). No image needed.

### Build the image locally again (Apple `container`, macOS 26+, Apple silicon)
```bash
container system start          # first start re-downloads the VM kernel (asks to install it)
make image                      # re-pulls the base images + builder shim, ~1.5 GB per build
make image-run                  # serves on http://localhost:8000
make image-stop
container system stop           # stop the VM when done — it holds memory while running
```
Docker works too: `make image CONTAINER=docker`.

To keep it small afterwards: `container image prune -a` (old images) and `container rm buildkit`
(the builder VM; recreated on the next build). Each build adds ~1.4 GB of snapshots otherwise.

### Deploy without building anything locally (recommended)
```bash
fly deploy --ha=false --remote-only     # Fly builds the image on its own builders
```
Note (from project memory, 2026-09-30): the Fly demo has been unreachable since ~Sep 2026 —
check `fly status` / `fly logs` before assuming a deploy problem is image-related.
