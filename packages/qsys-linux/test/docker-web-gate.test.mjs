import assert from 'node:assert/strict';
import test from 'node:test';
import { sessionGate } from '../docker/web/gate.mjs';

const secret = 'a1'.repeat(32);
const gate = sessionGate(secret, 16080);
const host = '127.0.0.1:16080';
const origin = `http://${host}`;
const cookie = `other=1; qsys_web_16080=${secret}`;
const request = headers => ({ headers: { host, ...headers } });

test('requires a full-length key and an unprivileged port', () => {
  for (const value of ['', 'a1', 'A1'.repeat(32), `${secret}0`]) assert.throws(() => sessionGate(value, 16080), /secret/);
  for (const port of [80, 65536, NaN]) assert.throws(() => sessionGate(secret, port), /port/);
});

test('accepts only the loopback names and refuses a foreign Origin', () => {
  assert.equal(gate.accepts(request({})), true);
  assert.equal(gate.accepts(request({ host: 'localhost:16080', origin: 'http://localhost:16080' })), true);
  for (const headers of [{ host: 'attacker.example' }, { host: '127.0.0.1:16081' }, { host: undefined },
    { origin: 'http://attacker.example' }, { origin: 'null' }, { origin: 'http://localhost:16080' },
    { origin: `https://${host}` }]) {
    assert.equal(gate.accepts(request(headers)), false, JSON.stringify(headers));
  }
});

test('authorizes only the session cookie for this port', () => {
  assert.equal(gate.authorized(request({ cookie })), true);
  for (const value of [undefined, '', `qsys_web_16080=${'0'.repeat(64)}`, `qsys_web_16081=${secret}`,
    `qsys_web_16080=${secret}0`, `qsys_web_16080=${'é'.repeat(64)}`]) {
    assert.equal(gate.authorized(request({ cookie: value })), false, value);
  }
});

test('opening a session needs the key and a matching Origin', () => {
  const authorization = `Bearer ${secret}`;
  assert.equal(gate.opensSession(request({ origin, authorization })), true);
  for (const headers of [{ authorization }, { origin }, { origin: 'http://attacker.example', authorization },
    { origin, authorization: `Bearer ${'0'.repeat(64)}` }]) {
    assert.equal(gate.opensSession(request(headers)), false, JSON.stringify(headers));
  }
  assert.match(gate.cookie, /^qsys_web_16080=[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict$/);
});

test('the desktop needs the host, an Origin and the session cookie together', () => {
  assert.equal(gate.opensDesktop(request({ origin, cookie })), true);
  for (const headers of [{ cookie }, { origin }, { origin: 'http://attacker.example', cookie },
    { host: 'attacker.example', origin: 'http://attacker.example', cookie }]) {
    assert.equal(gate.opensDesktop(request(headers)), false, JSON.stringify(headers));
  }
});
