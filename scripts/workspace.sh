#!/bin/bash
set -eu
umask 077
cd "$(dirname "$0")/.."
export SS_REPO_HOME="${SS_REPO_HOME:-$PWD/../semantic-studio-local}"
mkdir -p "$SS_REPO_HOME/studio"
export SS_REPO_HOME="$(cd "$SS_REPO_HOME" && pwd -P)"
export SS_OWNER_FILE="$SS_REPO_HOME/studio/.team-owner"
export STUDIO_PROJECTS="$SS_REPO_HOME/studio/projects"
export PORT=4182 SS_CODEX=1 STACK_DB="$SS_REPO_HOME/studio/org.sqlite"
if command -v claude >/dev/null; then export SS_CLAUDE="${SS_CLAUDE:-1}"; fi
for port in 4182 4191; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then echo "Port $port in use. Close the previous workspace first.";exit 1;fi
done
if [[ ! -f dist/index.html ]];then npm run build;fi
node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4191 --strictPort &
workflow=$!
team=
finish_studio(){
  kill "$workflow" 2>/dev/null || true
  if [[ -n "$team" ]];then kill "$team" 2>/dev/null || true;fi
}
trap finish_studio EXIT
trap 'exit 0' INT TERM
node --env-file-if-exists="$SS_REPO_HOME/studio/.env" apps/repository/team-server.mjs &
team=$!
sleep 1
kill -0 "$workflow" "$team"
echo 'Intent graph · http://127.0.0.1:4182/repo'
echo 'Workflow studio · http://127.0.0.1:4191/'
echo 'Private host link stored in the local studio state directory. Control-C stops both apps.'
if [[ "${SS_NO_OPEN:-0}" != 1 ]];then
  link=$(cat "$SS_OWNER_FILE")
  query=repo
  if [[ "${SS_OPEN_CHECKOUT:-}" =~ ^[a-f0-9-]{36}$ ]]; then query="repo=$SS_OPEN_CHECKOUT";fi
  open "${link/join#/join?$query#}" || echo "See $SS_OWNER_FILE for sign-in."
fi
while kill -0 "$workflow" 2>/dev/null && kill -0 "$team" 2>/dev/null; do sleep 3; done
