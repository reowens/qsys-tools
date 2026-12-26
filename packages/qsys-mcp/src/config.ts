/**
 * Operator configuration, read from the environment once at startup.
 *
 * These settings belong to whoever installs the server, not to the agent: no
 * tool argument can loosen them, and credentials set here never enter the
 * agent's context. A bad value stops the server instead of falling back to a
 * default, because a typo in a safety setting must not silently mean "off".
 */

/**
 * The most this server may ever write to:
 *  - `off`       nothing; the write tools are not registered at all
 *  - `emulator`  Designer in Emulate mode only; `allow_live_writes` cannot override it
 *  - `live`      a real Core too, but still only after `allow_live_writes: true`
 */
export type WriteLimit = 'off' | 'emulator' | 'live';

export interface ServerConfig {
  host: string;
  port: number;
  /** Sent only to `host`:`port` above, never to another target the agent picks. */
  credentials: { user: string; password: string } | null;
  writes: WriteLimit;
}

const WRITE_LIMITS: readonly WriteLimit[] = ['off', 'emulator', 'live'];

export function parseConfig(env: Record<string, string | undefined>): ServerConfig {
  // MCP client configs often carry `"QSYS_USER": ""` placeholders: empty means unset.
  const read = (name: string): string | undefined => env[name]?.trim() || undefined;

  const rawPort = read('QSYS_PORT');
  const port = rawPort === undefined ? 1710 : Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`QSYS_PORT must be a port number from 1 to 65535, got "${rawPort}"`);
  }

  const user = read('QSYS_USER');
  const password = env.QSYS_PASSWORD || undefined; // not trimmed: spaces can be part of a password
  if ((user === undefined) !== (password === undefined)) {
    throw new Error(`QSYS_USER and QSYS_PASSWORD must be set together (${user === undefined ? 'QSYS_USER' : 'QSYS_PASSWORD'} is missing)`);
  }

  const writes = (read('QSYS_WRITES') ?? 'live').toLowerCase() as WriteLimit;
  if (!WRITE_LIMITS.includes(writes)) {
    throw new Error(`QSYS_WRITES must be one of ${WRITE_LIMITS.join(', ')}, got "${read('QSYS_WRITES')}"`);
  }

  return {
    host: read('QSYS_HOST') ?? '127.0.0.1',
    port,
    credentials: user !== undefined && password !== undefined ? { user, password } : null,
    writes,
  };
}
