import assert from 'node:assert/strict';
import { QrcClient } from 'qsys-qrc';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { startMockQrc } from './mock-qrc.js';
import { buildServer } from '../src/server.js';
import { readHealth } from '../src/health.js';
import { watchControls } from '../src/watch.js';

const status = (name: string, value: number, text: string) => ({
  name, type: 'amp', controls: [{ name: 'status', type: 'status', value, text }],
});

async function connect(port: number) {
  const server = buildServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'qsys-mcp-watchtest', version: '0.0.0' });
  await client.connect(clientTransport);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r: any = await client.callTool({ name, arguments: args });
    const text = String(r.content?.[0]?.text ?? '');
    return { isError: Boolean(r.isError), text, json: () => JSON.parse(text) };
  };
  assert.equal((await call('qsys_connect', { port })).isError, false);
  return { client, call };
}

async function main(): Promise<void> {
  const mock = await startMockQrc();
  const { client, call } = await connect(mock.port);
  const driver = new QrcClient({ host: '127.0.0.1', port: mock.port });
  await driver.connect();

  // Watch: movement during the window, on a component control and a Named Control
  const watching = call('qsys_watch', {
    seconds: 1,
    interval_ms: 100,
    controls: [{ component: 'Gain1', name: 'gain' }, { name: 'MainGain' }, { component: 'Gain1', name: 'mute' }],
  });
  for (const v of [-30, 5, -12]) {
    await new Promise((r) => setTimeout(r, 220));
    await driver.setComponent('Gain1', [{ Name: 'gain', Value: v }]);
  }
  const { polls, controls } = (await watching).json();
  assert.ok(polls >= 3, `polled repeatedly (${polls})`);
  assert.deepEqual(controls[0], {
    component: 'Gain1', name: 'gain', changes: 3,
    first: { Value: -6, String: '-6.0dB' }, last: { Value: -12, String: '-12.0dB' },
    min: { Value: -30, String: '-30.0dB' }, max: { Value: 5, String: '5.0dB' },
  });
  assert.deepEqual(controls[1], { name: 'MainGain', changes: 0, value: { Value: -10, String: '-10.0dB' } }, 'a still control reports its value');
  assert.equal(controls[2].changes, 0);

  // Every watch frees its change group: more watches than the Core's limit of four,
  // including ones that fail after the group exists.
  for (let i = 0; i < 5; i++) {
    const bad = await call('qsys_watch', { controls: [{ component: 'Gain1', name: 'gian' }, { name: 'Nope' }] });
    assert.ok(bad.isError && /Unknown controls: Nope, Gain1\/gian/.test(bad.text), bad.text);
  }
  for (const id of ['1', '2', '3', '4']) assert.equal((await call('qsys_create_change_group', { id, controls: ['MainGain'] })).isError, false);
  assert.match((await call('qsys_watch', { controls: [{ name: 'MainGain' }] })).text, /Change groups exhausted/);

  // Cancelling stops early and still cleans up
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 150);
  await call('qsys_destroy_change_group', { id: '1' });
  const t0 = Date.now();
  await watchControls(driver, [{ name: 'MainGain' }], { seconds: 30, intervalMs: 5000, signal: abort.signal });
  assert.ok(Date.now() - t0 < 2000, 'cancel ends the watch');
  assert.equal((await call('qsys_create_change_group', { id: 'again', controls: ['MainGain'] })).isError, false, 'the cancelled watch freed its group');

  // Health with nothing to see: says so instead of implying all is well
  const blind = (await call('qsys_health')).json();
  assert.deepEqual(blind.problems, []);
  assert.match(blind.note, /No component that was read has a status control.*not an all-clear/);

  // Health: worst first, the Core's own reason, OK left out, unknown codes kept
  const sick = await startMockQrc(0, {
    extraComponents: [
      status('AmpOk', 0, 'OK'), status('AmpInit', 5, 'Initializing'), status('AmpWarn', 1, 'Compromised - fan'),
      status('AmpGone', 4, 'Missing'), status('AmpFault', 2, 'Fault - over temperature'), status('AmpOdd', 9, 'Something new'),
    ],
  });
  await call('qsys_connect', { port: sick.port });
  const report = (await call('qsys_health')).json();
  assert.deepEqual(report.problems.map((p: any) => [p.component, p.state]), [
    ['AmpFault', 'Fault'], ['AmpGone', 'Missing'], ['AmpWarn', 'Compromised'], ['AmpOdd', 'Unknown'], ['AmpInit', 'Initializing'],
  ]);
  assert.equal(report.problems[0].message, 'Fault - over temperature');
  assert.deepEqual(report.coverage, { components_read: 9, components_with_status: 6, status_controls: 6 });
  assert.equal(report.engine.Status.String, 'OK');
  assert.match(report.note, /^Components are visible only/);
  const one = (await call('qsys_health', { filter: 'fault', type: 'AMP' })).json();
  assert.equal(one.coverage.components_read, 1, 'filters narrow the check');

  // The Core goes away mid-watch for longer than the client keeps retrying. When it
  // is back, the client replays its change groups: the watch's must not be among them.
  const gone = await startMockQrc();
  const flaky = new QrcClient({ host: '127.0.0.1', port: gone.port, reconnectInitialMs: 10, reconnectMaxMs: 10, reconnectMaxAttempts: 2 });
  flaky.on('error', () => {});
  await flaky.connect();
  const cut = watchControls(flaky, [{ name: 'MainGain' }], { seconds: 5, intervalMs: 100 });
  setTimeout(() => void gone.close(), 150);
  await assert.rejects(cut);
  const back = await startMockQrc(gone.port);
  await flaky.statusGet(); // any request reconnects
  for (const id of ['a', 'b', 'c', 'd']) await flaky.changeGroupAddControl(id, ['MainGain']);
  await back.close();

  // The connection dies during a health check: an error, not a report full of gaps
  const dying = await startMockQrc();
  const doomed = new QrcClient({ host: '127.0.0.1', port: dying.port, reconnectInitialMs: 10, reconnectMaxMs: 10, reconnectMaxAttempts: 2 });
  doomed.on('error', () => {});
  await doomed.connect();
  const getComponents = doomed.getComponents.bind(doomed);
  doomed.getComponents = async () => {
    const list = await getComponents();
    await dying.close();
    return list;
  };
  await assert.rejects(readHealth(doomed));
  flaky.close();
  doomed.close();

  driver.close();
  await client.close();
  await Promise.all([mock.close(), sick.close()]);
  console.log('PASS: watch + health (min/max, group cleanup, cancel, lost connection, severity order, coverage)');
}

main().catch((e) => {
  console.error('FAIL:', e);
  process.exit(1);
});
