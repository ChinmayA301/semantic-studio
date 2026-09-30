import type { Workflow, RunMode, RunEvent } from './types';
export async function streamRun(
  workflow: Workflow,
  input: Record<string, unknown>,
  mode: RunMode,
  onEvent: (e: RunEvent) => void,
  signal: AbortSignal,
  guided = false,
) {
  const r = await fetch('/api/studio/run', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Studio-Client': 'workspace',
    },
    body: JSON.stringify({ workflow, input, mode, guided }),
    signal,
  });
  if (!r.ok) {
    const data = await r.json();
    throw new Error(data.error || 'Run could not start');
  }
  const reader = r.body!.getReader(),
    decoder = new TextDecoder();
  let buffer = '',
    terminal = false;
  const consume = (line: string) => {
    if (!line.trim()) return;
    const e = JSON.parse(line) as RunEvent;
    terminal ||= ['run.completed', 'run.failed', 'run.cancelled'].includes(e.type);
    onEvent(e);
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let i;
      while ((i = buffer.indexOf('\n')) >= 0) {
        consume(buffer.slice(0, i));
        buffer = buffer.slice(i + 1);
      }
    }
    if (buffer.trim()) consume(buffer);
    if (!terminal) throw new Error('Connection ended before the run completed');
  } finally {
    await reader.cancel().catch(() => {});
  }
}
