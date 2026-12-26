import { randomUUID } from 'node:crypto';
import type { QrcClient, QrcControl } from 'qsys-qrc';
import { reading, type Reading } from './verified-write.js';

export interface WatchTarget {
  /** Omitted for a Named Control. */
  component?: string;
  name: string;
}

export interface WatchedControl extends WatchTarget {
  changes: number;
  /** Set when nothing changed. */
  value?: Reading;
  /** Set when something changed. */
  first?: Reading;
  last?: Reading;
  /** Lowest and highest Value seen; absent when only the text changed. */
  min?: Reading;
  max?: Reading;
}

type Change = QrcControl & { Component?: string };

interface Track {
  target: WatchTarget;
  seen: Change[];
}

const keyOf = (component: string | undefined, name: string) => JSON.stringify([component ?? null, name]);

/**
 * Poll a set of controls for a bounded time in one private change group, and
 * always destroy that group: a Core allows only four per connection.
 */
export async function watchControls(
  client: QrcClient,
  targets: WatchTarget[],
  opts: { seconds: number; intervalMs: number; signal?: AbortSignal },
): Promise<{ polls: number; controls: WatchedControl[] }> {
  const id = `qsys-mcp-watch-${randomUUID()}`;
  const tracks = new Map<string, Track>();
  const named: string[] = [];
  const byComponent = new Map<string, string[]>();
  for (const target of targets) {
    const key = keyOf(target.component, target.name);
    if (tracks.has(key)) continue;
    tracks.set(key, { target, seen: [] });
    if (target.component === undefined) named.push(target.name);
    else byComponent.set(target.component, [...(byComponent.get(target.component) ?? []), target.name]);
  }

  let polls = 0;
  const poll = async () => {
    const { Changes } = await client.changeGroupPoll(id);
    polls++;
    for (const change of Changes as Change[]) tracks.get(keyOf(change.Component, change.Name))?.seen.push(change);
  };

  try {
    // Unknown names do not fail these calls: the Core lists them in a success.
    const unknown: string[] = [];
    if (named.length) unknown.push(...unknownIn(await client.changeGroupAddControl(id, named)));
    for (const [component, names] of byComponent) {
      const missing = unknownIn(await client.changeGroupAddComponentControl(id, component, names));
      unknown.push(...missing.map((n) => `${component}/${n}`));
    }
    if (unknown.length) throw new Error(`Unknown controls: ${unknown.join(', ')}`);

    const end = Date.now() + opts.seconds * 1000;
    await poll(); // the first poll returns every control: the starting values
    while (Date.now() < end && !opts.signal?.aborted) {
      await sleep(Math.min(opts.intervalMs, end - Date.now()), opts.signal);
      await poll();
    }
  } finally {
    // If this fails the connection is gone, and the Core's copy with it. But the client
    // replays its groups when it reconnects, so destroy it again then.
    await client.changeGroupDestroy(id).catch(() => {
      client.once('reconnected', () => void client.changeGroupDestroy(id).catch(() => {}));
    });
  }
  return { polls, controls: [...tracks.values()].map(summarize) };
}

function unknownIn(result: unknown): string[] {
  const names = (result as { UnknownControls?: unknown } | null)?.UnknownControls;
  return Array.isArray(names) ? names.map(String) : [];
}

function summarize({ target, seen }: Track): WatchedControl {
  // A reconnect replays the group and resends everything, so count real differences only.
  const distinct = seen.filter((c, i) => i === 0 || c.Value !== seen[i - 1].Value || c.String !== seen[i - 1].String);
  const first = distinct[0];
  if (distinct.length <= 1) return { ...target, changes: 0, ...(first ? { value: reading(first) } : {}) };
  const byValue = [...distinct].sort((a, b) => Number(a.Value) - Number(b.Value));
  const min = byValue[0];
  const max = byValue[byValue.length - 1];
  return {
    ...target,
    changes: distinct.length - 1,
    first: reading(first),
    last: reading(distinct[distinct.length - 1]),
    ...(Number(min.Value) < Number(max.Value) ? { min: reading(min), max: reading(max) } : {}),
  };
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });
}
