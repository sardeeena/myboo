import type { ServerConfigStatus } from '../types/studio.ts';

export async function fetchServerConfigStatus(): Promise<ServerConfigStatus> {
  const res = await fetch('/api/config/status', {
    headers: { Accept: 'application/json' },
  });

  if (!res.ok) {
    throw new Error('Unable to read server configuration status.');
  }

  return (await res.json()) as ServerConfigStatus;
}
