import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startMockQrc } from './mock-qrc.js';
import { parseConfig, type ServerConfig } from '../src/config.js';
import { buildServer } from '../src/server.js';

/** Operator settings: parsing, credential containment, and write limits the agent cannot loosen. */
async function open(config: ServerConfig) {
  const server = buildServer(config);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'qsys-mcp-configtest', version: '0.0.0' });
  await client.connect(clientTransport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), text: String(r.content?.[0]?.text ?? '') };
  };
  const names = (await client.listTools()).tools.map((t) => t.name);
  return { client, call, names };
}

async function main(): Promise<void> {
  // Parsing
  assert.deepEqual(parseConfig({}), { host: '127.0.0.1', port: 1710, credentials: null, writes: 'live' });
  assert.deepEqual(
    parseConfig({ QSYS_HOST: '', QSYS_PORT: '', QSYS_USER: '', QSYS_PASSWORD: '', QSYS_WRITES: '' }),
    parseConfig({}),
    'empty placeholders count as unset',
  );
  assert.throws(() => parseConfig({ QSYS_WRITES: 'none' }), /QSYS_WRITES must be one of/, 'a typo in the safety setting is fatal');
  assert.throws(() => parseConfig({ QSYS_PORT: 'abc' }), /QSYS_PORT/);
  assert.throws(() => parseConfig({ QSYS_USER: 'a' }), /QSYS_PASSWORD is missing/);
  assert.throws(
    () => parseConfig({ QSYS_PASSWORD: 'hunter2' }),
    (e: Error) => /QSYS_USER is missing/.test(e.message) && !e.message.includes('hunter2'),
    'the error never prints the password',
  );

  const configured = await startMockQrc();
  const other = await startMockQrc();
  const live = await startMockQrc(0, { isEmulator: false });
  const env = (port: number, extra: Record<string, string> = {}) => parseConfig({ QSYS_PORT: String(port), ...extra });

  // Credentials: used for the configured target without the agent naming them...
  const login = { QSYS_USER: 'operator', QSYS_PASSWORD: 'hunter2' };
  const a = await open(env(configured.port, login));
  const connected = await a.call('qsys_connect');
  assert.equal(connected.isError, false);
  assert.equal(configured.logonCount(), 1, 'configured login is sent to the configured target');
  // Models often fill optional strings with "": that must not drop the login.
  await a.call('qsys_connect', { user: '', password: '' });
  assert.equal(configured.logonCount(), 2, 'blank login arguments still use the configured login');
  // ...and never sent anywhere else.
  const elsewhere = await a.call('qsys_connect', { port: other.port });
  assert.equal(other.logonCount(), 0, 'configured login is not sent to a target the agent picked');
  assert.match(elsewhere.text, /configured login was not sent/);
  assert.ok(![connected.text, elsewhere.text].some((t) => t.includes('hunter2')), 'the password never reaches the agent');
  // A failed connect must say so too, or the agent will ask the user for the password.
  const closedPort = 1; // nothing listens here
  const failed = await a.call('qsys_connect', { port: closedPort });
  assert.ok(failed.isError && /configured login was not sent/.test(failed.text), 'a failed connect explains the withheld login');
  await a.client.close();

  // writes=off: no write tools, on an emulator either
  const off = await open(env(configured.port, { QSYS_WRITES: 'off' }));
  assert.equal(off.names.length, 14, 'read-only server offers the 14 non-writing tools');
  assert.ok(!off.names.some((n) => /_set_|snapshot|loop_player/.test(n)), 'no write tool is offered');
  assert.match((await off.call('qsys_connect', { allow_live_writes: true })).text, /read-only/);
  const hidden = await off.call('qsys_set_control', { name: 'MainGain', value: 5 }).catch(() => ({ isError: true }));
  assert.ok(hidden.isError, 'calling a removed write tool fails');
  assert.match((await off.call('qsys_get_control', { names: ['MainGain'] })).text, /-10/, 'the value is unchanged and reads work');
  await off.client.close();

  // writes=emulator: emulator yes, live Core no, and allow_live_writes cannot change that
  const emu = await open(env(configured.port, { QSYS_WRITES: 'emulator' }));
  await emu.call('qsys_connect');
  assert.equal((await emu.call('qsys_set_control', { name: 'MainGain', value: -9 })).isError, false);
  assert.match((await emu.call('qsys_connect', { port: live.port, allow_live_writes: true })).text, /may only write to emulators/);
  const refused = await emu.call('qsys_set_control', { name: 'MainGain', value: -9 });
  assert.ok(refused.isError && /limited to emulators/.test(refused.text));
  assert.ok(!/allow_live_writes: true/.test(refused.text), 'the refusal does not suggest a flag that cannot work');
  await emu.client.close();

  // The emulator goes away and a live Core answers at the same address. Each write
  // starts while the last known status still says "emulator", then auto-reconnects.
  const writes: Array<[string, Record<string, unknown>]> = [
    ['qsys_set_control', { name: 'MainGain', value: 3 }],
    ['qsys_set_component', { name: 'Gain1', controls: [{ name: 'gain', value: 3 }] }],
    ['qsys_load_snapshot', { bank: 'B', number: 1 }],
    ['qsys_save_snapshot', { bank: 'B', number: 1 }],
    ['qsys_mixer_set_crosspoint', { name: 'Mixer1', inputs: '1', outputs: '1', op: 'mute', value: true }],
    ['qsys_mixer_set_input', { name: 'Mixer1', inputs: '1', op: 'mute', value: true }],
    ['qsys_mixer_set_output', { name: 'Mixer1', outputs: '1', op: 'mute', value: true }],
    ['qsys_mixer_set_cue', { name: 'Mixer1', cues: '1', op: 'mute', value: true }],
    ['qsys_mixer_set_cue_input', { name: 'Mixer1', cues: '1', inputs: '1', op: 'enable', value: true }],
    ['qsys_loop_player_start', { name: 'P', files: [{ name: 'a.wav', output: 1 }] }],
    ['qsys_loop_player_stop_cancel', { name: 'P', op: 'stop', outputs: [1] }],
  ];
  const all = await open(env(configured.port));
  assert.deepEqual(writes.map(([n]) => n).sort(), all.names.filter((n) => !off.names.includes(n)).sort(), 'every write tool is covered');
  await all.client.close();
  await Promise.all(writes.map(async ([tool, args]) => {
    const emulator = await startMockQrc();
    const swap = await open(env(emulator.port));
    await swap.call('qsys_connect');
    await emulator.close();
    const core = await startMockQrc(emulator.port, { isEmulator: false });
    const res = await swap.call(tool, args);
    assert.ok(res.isError && /LIVE Q-SYS Core/.test(res.text), `${tool} must not reach a live Core it reconnected to: ${res.text}`);
    const seen = [core.lastMixerCall(), core.lastLoopPlayerCall(), core.lastSnapshotLoad(), core.lastSnapshotSave()];
    assert.deepEqual(seen, [null, null, null, null], `${tool} sent nothing`);
    assert.match((await swap.call('qsys_get_control', { names: ['MainGain'] })).text, /-10/);
    await swap.client.close();
    await core.close();
  }));

  await Promise.all([configured.close(), other.close(), live.close()]);
  console.log('PASS: operator config (parsing, login containment, QSYS_WRITES off/emulator)');
}

main().catch((e) => {
  console.error('FAIL:', e);
  process.exit(1);
});
