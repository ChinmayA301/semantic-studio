import type { RunRecord } from './types';

export const runHistoryKey = 'studio.runs.v2';
export const runHistoryEvent = 'studio:run-history';

export function readRunHistory(): RunRecord[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(runHistoryKey) || '[]');
    return Array.isArray(value) ? value.slice(0, 10) : [];
  } catch {
    return [];
  }
}

export function mergeRunHistory(current: RunRecord[], record: RunRecord): RunRecord[] {
  return [record, ...current.filter((item) => item.id !== record.id)].slice(0, 10);
}

export function saveRunHistory(record: RunRecord): RunRecord[] {
  const next = mergeRunHistory(readRunHistory(), record);
  localStorage.setItem(runHistoryKey, JSON.stringify(next));
  window.dispatchEvent(new Event(runHistoryEvent));
  return next;
}
