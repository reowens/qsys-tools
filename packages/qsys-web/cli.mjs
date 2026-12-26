#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const imageTag = 'qsys-web:local';
const ownerLabel = 'io.qsys.web.launcher';
const containerPort = '6080/tcp';
const secretMount = '/run/qsys-web-secret';
const installedRecord = '/work/qsys-designer/prefix/.qsys-linux-prefix';
const defaultPort = 16080;
const usage = `Usage
  qsys-web [start [INSTALLER.zip|INSTALLER.exe]] [--port PORT] [--no-open]
  qsys-web status
  qsys-web stop

Start uses the qsys-web:local image. For a new installation, pass
an installer path or place one Q-SYS Designer installer in ~/Downloads.
Stop preserves the Docker volume containing Designer and your designs.`;

function docker(args, { allowFailure = false, timeout = 30_000 } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout });
  if (result.error) {
    if (result.error.code === 'ENOENT') throw new Error('Install Docker and make its CLI available on PATH.');
    throw result.error;
  }
  if (result.status !== 0 && !allowFailure) {
    throw new Error(result.stderr.trim() || `Docker ${args[0]} exited with status ${result.status}.`);
  }
  return { ...result, stdout: result.stdout.trim() };
}

function requireLocalDocker() {
  const host = !process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST
    || docker(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).stdout;
  if (!host.startsWith('unix://')) throw new Error('Select a local Docker context using a Unix socket.');
}

async function workspace(create = false) {
  const root = join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'qsys-web');
  if (create) await mkdir(root, { recursive: true, mode: 0o700 });
  const info = await lstat(root).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (!info) return null;
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw new Error('The qsys-web state directory must be a private directory owned by you.');
  }
  const path = await realpath(root);
  const owner = createHash('sha256').update(path).digest('hex').slice(0, 16);
  const name = `qsys-web-${owner}`;
  return { path, owner, name, volume: `${name}-work` };
}

function inspect(state) {
  const ids = docker(['container', 'ls', '--all', '--quiet', '--no-trunc', '--filter',
    `label=${ownerLabel}=${state.owner}`, '--filter', `name=^${state.name}$`]).stdout;
  if (!ids) return null;
  const [container] = JSON.parse(docker(['container', 'inspect', ids]).stdout);
  if (container.Name !== `/${state.name}` || container.Config.Labels?.[ownerLabel] !== state.owner) {
    throw new Error('The container belongs to another session.');
  }
  return container;
}

function secretPath(state, container) {
  const mount = container.Mounts.find(entry => entry.Destination === secretMount);
  if (!mount || mount.Type !== 'bind' || mount.RW !== false) {
    throw new Error('The viewer session has no valid key mount.');
  }
  const directory = dirname(mount.Source);
  if (dirname(directory) !== state.path || !/^session-[\w]+$/.test(basename(directory))
      || basename(mount.Source) !== 'key') {
    throw new Error('The viewer key lives outside its expected session directory.');
  }
  return mount.Source;
}

async function removeKey(key) {
  await unlink(key).catch(error => { if (error.code !== 'ENOENT') throw error; });
  await rmdir(dirname(key)).catch(error => { if (error.code !== 'ENOENT') throw error; });
}

async function removeContainer(state, container) {
  const key = secretPath(state, container);
  if (container.State.Running) docker(['stop', '--time', '20', container.Id], { timeout: 35_000 });
  docker(['container', 'rm', container.Id]);
  await removeKey(key);
}

export async function installerPath(input) {
  if (!input) {
    const downloads = join(homedir(), 'Downloads');
    const files = await readdir(downloads, { withFileTypes: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    const installers = files.filter(file => (file.isFile() || file.isSymbolicLink())
      && /^Q-SYS[ _]Designer[ _]Installer[ _].+\.(zip|exe)$/i.test(file.name));
    if (installers.length !== 1) {
      throw new Error(installers.length === 0
        ? 'Pass the path to a Q-SYS Designer ZIP or EXE installer.'
        : 'Multiple Designer installers in Downloads. Pass the path to the one you want.');
    }
    input = join(downloads, installers[0].name);
  }
  const extension = /\.(zip|exe)$/i.exec(input)?.[1].toLowerCase();
  if (!extension) throw new Error('Choose a Designer ZIP or EXE installer.');
  const source = await realpath(input);
  if (!(await stat(source)).isFile()) throw new Error('Choose a Designer installer file.');
  return { source, target: `/input/designer.${extension}` };
}

// Docker's --mount option is a CSV record. Quote the entire field when needed.
export function bind(source, target) {
  const field = `src=${source}`;
  const escaped = /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
  return `type=bind,${escaped},dst=${target},readonly`;
}

function ensureVolume(state) {
  const existing = docker(['volume', 'ls', '--quiet', '--filter', `name=^${state.volume}$`]).stdout;
  if (!existing) return false;
  const [volume] = JSON.parse(docker(['volume', 'inspect', state.volume]).stdout);
  if (volume.Labels?.[ownerLabel] !== state.owner) {
    throw new Error('The viewer data volume belongs to another session.');
  }
  return true;
}

function installed(state, image) {
  const result = docker(['run', '--rm', '--pull', 'never', '--network', 'none',
    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--mount', `type=volume,src=${state.volume},dst=/work,readonly`,
    '--entrypoint', '/usr/bin/test', image, '-s', installedRecord], { allowFailure: true });
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(result.stderr.trim() || 'Unable to read the saved Designer installation.');
  }
  return result.status === 0;
}

function endpoint(container) {
  const ports = container.NetworkSettings.Ports?.[containerPort];
  if (ports?.length !== 1 || ports[0].HostIp !== '127.0.0.1') {
    throw new Error('The viewer does not have a loopback-only port mapping.');
  }
  return `http://127.0.0.1:${ports[0].HostPort}`;
}

async function sessionKey(state, container) {
  const key = (await readFile(secretPath(state, container), 'utf8')).trim();
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('The viewer session key is invalid.');
  return key;
}

async function viewerStatus(url, key) {
  const cookie = `qsys_web_${new URL(url).port}=${key}`;
  const response = await fetch(`${url}/status`, {
    headers: { Cookie: cookie }, redirect: 'error', signal: AbortSignal.timeout(750),
  });
  if (!response.ok) throw new Error(`The viewer returned HTTP ${response.status}.`);
  return response.json();
}

async function waitForViewer(state, id) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const container = inspect(state);
    if (container?.Id !== id || !container.State.Running) {
      throw new Error('The viewer container exited before it opened the setup page.');
    }
    const url = endpoint(container);
    const key = await sessionKey(state, container);
    try {
      await viewerStatus(url, key);
      return `${url}/#key=${key}`;
    } catch {
      await delay(250);
    }
  }
  throw new Error('The viewer did not open the setup page within 20 seconds.');
}

function showLink(link, noOpen) {
  console.log(link);
  if (noOpen || process.env.SSH_CONNECTION
      || (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)) return;
  const child = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [link], {
    detached: true, stdio: 'ignore',
  });
  child.on('error', () => console.error('Open the private session link printed above.'));
  child.unref();
}

async function start(state, input, port, noOpen) {
  const previous = inspect(state);
  if (previous?.State.Running) {
    if (input || (port !== null && Number(new URL(endpoint(previous)).port) !== port)) {
      throw new Error('A viewer session is already running. Stop it before changing its installer or port.');
    }
    showLink(await waitForViewer(state, previous.Id), noOpen);
    return;
  }
  port ??= defaultPort;

  const inspection = docker(['image', 'inspect', imageTag, '--format', '{{.Id}}'], { allowFailure: true });
  if (inspection.status !== 0 || !/^sha256:[a-f0-9]{64}$/.test(inspection.stdout)) {
    throw new Error(`Build the local ${imageTag} image first. See the qsys-web README.`);
  }
  const image = inspection.stdout;
  const volumeExists = ensureVolume(state);
  const installer = input || !volumeExists || !installed(state, image) ? await installerPath(input) : null;
  if (previous) await removeContainer(state, previous);
  if (!volumeExists) {
    docker(['volume', 'create', '--label', `${ownerLabel}=${state.owner}`, state.volume]);
    ensureVolume(state);
  }

  const dir = await mkdtemp(join(state.path, 'session-'));
  const keyPath = join(dir, 'key');
  let id;
  try {
    // The private parent directory protects the key on the host. The file
    // itself must be readable by the image user, including under rootless Docker.
    await writeFile(keyPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
    await chmod(keyPath, 0o444);
    const args = ['container', 'create', '--init', '--pull', 'never', '--platform', 'linux/amd64',
      '--name', state.name, '--label', `${ownerLabel}=${state.owner}`,
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--memory', '8g', '--cpus', '4',
      '--shm-size', '1g', '--publish', `127.0.0.1:${port}:${containerPort}`,
      '--env', 'QSYS_SCREEN=1200x800x24', '--env', `QSYS_WEB_PORT=${port}`,
      '--mount', bind(keyPath, secretMount),
      '--mount', `type=volume,src=${state.volume},dst=/work`];
    if (installer) args.push('--env', `QSYS_WEB_INSTALLER=${installer.target}`,
      '--mount', bind(installer.source, installer.target));
    id = docker([...args, image]).stdout;
    docker(['container', 'start', id]);
    showLink(await waitForViewer(state, id), noOpen);
  } catch (error) {
    // Remove only the container this invocation created. Keep its volume so
    // an existing Designer installation or user designs survive a failed start.
    if (id) {
      const removal = docker(['container', 'rm', '--force', id], { allowFailure: true });
      if (removal.status !== 0) {
        throw new Error(`${error.message} Use qsys-web stop to clear the failed container.`);
      }
    }
    await removeKey(keyPath);
    throw error;
  }
}

export function parseCommand(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { help: { type: 'boolean', short: 'h' }, port: { type: 'string' }, 'no-open': { type: 'boolean' } },
  });
  if (values.help) return { command: 'help' };
  const [command = 'start', installer, ...extra] = positionals;
  if (extra.length || !['start', 'status', 'stop'].includes(command)
      || (command !== 'start' && (installer || values.port !== undefined || values['no-open']))) {
    throw new Error(usage);
  }
  const port = values.port === undefined ? null : Number(values.port);
  if (port !== null && (!/^\d+$/.test(values.port) || port < 1024 || port > 65535)) {
    throw new Error('Choose a port from 1024 to 65535.');
  }
  return { command, installer, port, noOpen: values['no-open'] ?? false };
}

async function main() {
  const { command, installer, port, noOpen } = parseCommand(process.argv.slice(2));
  if (command === 'help') {
    console.log(usage);
    return;
  }
  if (process.platform !== 'linux' && process.platform !== 'darwin') {
    throw new Error('qsys-web runs on Linux or macOS with Docker.');
  }

  requireLocalDocker();
  const state = await workspace(command === 'start');
  if (command === 'start') return start(state, installer, port, noOpen);
  const container = state && inspect(state);
  if (command === 'stop') {
    if (container) {
      await removeContainer(state, container);
      console.log('Stopped. The Designer data volume is preserved.');
    } else console.log('No viewer session is running.');
    return;
  }
  if (!container) {
    console.log('No viewer session is running.');
    return;
  }
  console.log(`Container: ${state.name} (${container.State.Status})`);
  if (container.State.Running) {
    const url = endpoint(container);
    console.log(`Viewer: ${url}/`);
    const live = await viewerStatus(url, await sessionKey(state, container));
    console.log(`Designer: ${live.phase}${live.version ? ` (${live.version})` : ''}`);
    if (live.phase === 'failed') console.log(live.message);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`qsys-web: ${error.message}`);
    process.exitCode = 1;
  });
}
