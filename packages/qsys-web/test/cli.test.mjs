import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bind, installerPath, parseCommand } from '../cli.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));

test('start is the default command and accepts an installer, a port and --no-open', () => {
  assert.deepEqual(parseCommand([]), { command: 'start', installer: undefined, port: null, noOpen: false });
  assert.deepEqual(parseCommand(['start', 'Designer.zip', '--port', '17000', '--no-open']),
    { command: 'start', installer: 'Designer.zip', port: 17000, noOpen: true });
  assert.deepEqual(parseCommand(['start', '--help']), { command: 'help' });
});

test('status and stop refuse start options, and unknown commands print the usage', () => {
  for (const args of [['status', 'Designer.zip'], ['stop', '--port', '17000'], ['status', '--no-open'],
    ['restart'], ['start', 'one.zip', 'two.zip']]) {
    assert.throws(() => parseCommand(args), /^Error: Usage/, args.join(' '));
  }
  assert.throws(() => parseCommand(['start', '--listen', '0.0.0.0']), /Unknown option/);
});

test('ports outside 1024 to 65535 are refused', () => {
  for (const port of ['80', '65536', '1e4', '0x4000', '17000.5', '']) {
    assert.throws(() => parseCommand(['start', `--port=${port}`]), /Choose a port/, port);
  }
});

test('an installer must be an existing ZIP or EXE file', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'qsys-web-test-'));
  t.after(() => rm(directory, { recursive: true }));
  const file = path.join(directory, 'Designer.EXE');
  await writeFile(file, '');
  assert.deepEqual(await installerPath(file), { source: await realpath(file), target: '/input/designer.exe' });
  await assert.rejects(installerPath(path.join(directory, 'Designer.msi')), /ZIP or EXE/);
  await assert.rejects(installerPath(path.join(directory, 'missing.zip')), { code: 'ENOENT' });
});

test('installer paths with commas or quotes cannot add Docker mount options', () => {
  assert.equal(bind('/a/b.zip', '/input/designer.zip'), 'type=bind,src=/a/b.zip,dst=/input/designer.zip,readonly');
  assert.equal(bind('/a,dst=/etc/"b".zip', '/input/designer.zip'),
    'type=bind,"src=/a,dst=/etc/""b"".zip",dst=/input/designer.zip,readonly');
});

test('the command runs through a symlink, as npm installs it', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'qsys-web-test-'));
  t.after(() => rm(directory, { recursive: true }));
  const link = path.join(directory, 'qsys-web');
  await symlink(cli, link);
  const help = spawnSync(process.execPath, [link, '--help'], { encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage\n/);
  const invalid = spawnSync(process.execPath, [link, 'restart'], { encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /^qsys-web: Usage\n/);
});
