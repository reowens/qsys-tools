// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens
import { execFile, spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import http from 'node:http';
import { createConnection } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { sessionGate } from './gate.mjs';

const execute = promisify(execFile);

const gate = sessionGate(
  (await readFile('/run/qsys-web-secret', 'utf8')).trim(),
  Number(process.env.QSYS_WEB_PORT || 16080),
);
const installer = process.env.QSYS_WEB_INSTALLER || '/input/designer.exe';
const designer = ['--data-dir', '/work/qsys-designer'];
const viewer = `
  import RFB from '/novnc/core/rfb.js';
  const status = document.getElementById('status');
  const desktop = document.getElementById('desktop');
  const setup = document.getElementById('setup');
  const detail = document.getElementById('setup-detail');
  const install = document.getElementById('install-designer');
  const clipboard = document.getElementById('clipboard');
  const warning = document.getElementById('version-warning');
  const sendClipboard = document.getElementById('send-clipboard');
  const receiveClipboard = document.getElementById('receive-clipboard');
  let rfb;
  let designerClipboard = '';
  install.addEventListener('click', async () => {
    install.disabled = true;
    try {
      const response = await fetch('/install', { method: 'POST' });
      if (!response.ok && response.status !== 409) throw new Error('Could not start the installation.');
      await connect();
    } catch (error) {
      detail.textContent = error.message;
      install.disabled = false;
    }
  });
  sendClipboard.addEventListener('click', async () => {
    try {
      rfb.clipboardPasteFrom(await navigator.clipboard.readText());
      rfb.focus();
      status.textContent = 'Clipboard sent';
    } catch {
      status.textContent = 'Browser clipboard access was refused';
    }
  });
  receiveClipboard.addEventListener('click', async () => {
    const text = designerClipboard;
    try {
      await navigator.clipboard.writeText(text);
      if (designerClipboard === text) {
        designerClipboard = '';
        receiveClipboard.disabled = true;
        status.textContent = 'Clipboard copied';
      }
    } catch {
      status.textContent = 'Browser clipboard access was refused';
    }
  });
  async function connect() {
    try {
      const response = await fetch('/status', { cache: 'no-store' });
      if (response.status === 401) {
        status.textContent = 'Session key required';
        detail.textContent = 'Open the private session link from your launcher.';
        return;
      }
      if (!response.ok) throw new Error('Session unavailable');
      const { phase, message, version, qualified } = await response.json();
      detail.textContent = message;
      status.textContent = phase === 'ready' ? message : 'Setup';
      install.hidden = phase !== 'waiting';
      install.disabled = phase !== 'waiting';
      if (phase !== 'ready') {
        if (phase === 'installing' || phase === 'starting') setTimeout(connect, 1000);
        return;
      }
      setup.hidden = true;
      desktop.hidden = false;
      clipboard.hidden = false;
      if (!qualified) {
        warning.textContent = 'Designer ' + version + ' is outside the tested versions.';
        warning.hidden = false;
      }
      rfb = new RFB(desktop, new URL('/desktop', location.href).href.replace(/^http/, 'ws'));
      rfb.scaleViewport = true;
      rfb.addEventListener('connect', () => {
        sendClipboard.disabled = !navigator.clipboard;
        status.textContent = 'Designer ' + version + ' connected';
      });
      rfb.addEventListener('clipboard', event => {
        designerClipboard = event.detail.text;
        receiveClipboard.disabled = !navigator.clipboard || !designerClipboard;
        if (!receiveClipboard.disabled) status.textContent = 'Designer text ready to copy';
      });
      rfb.addEventListener('disconnect', () => {
        designerClipboard = '';
        sendClipboard.disabled = true;
        receiveClipboard.disabled = true;
        status.textContent = 'Disconnected';
      });
    } catch (error) {
      status.textContent = error.message;
      detail.textContent = error.message;
    }
  }
  const key = new URLSearchParams(location.hash.slice(1)).get('key');
  if (key) {
    history.replaceState(null, '', '/');
    await fetch('/session', { method: 'POST', headers: { Authorization: 'Bearer ' + key } });
  }
  connect();
`;

const workers = new Set();
let phase = 'waiting';
let message = 'Your installer is ready. Installation may take a few minutes.';
let version = null;
const qualifiedVersions = new Set(['10.5.1', '10.5.2']);
let closing = false;

function reply(response, status, body, type = 'text/plain; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type });
  response.end(body);
}

const server = http.createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (!gate.accepts(request)) return reply(response, 403, 'Origin refused');
  response.setHeader('Content-Security-Policy',
    `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws://${request.headers.host}; frame-ancestors 'none'`);
  if (request.method === 'POST' && request.url === '/session') {
    if (!gate.opensSession(request)) {
      return reply(response, 403, 'Session key refused');
    }
    response.setHeader('Set-Cookie', gate.cookie);
    return reply(response, 200, 'OK');
  }
  if (request.method === 'POST' && request.url === '/install') {
    if (!gate.sameOrigin(request)) return reply(response, 403, 'Origin refused');
    if (!gate.authorized(request)) return reply(response, 401, 'Session key required');
    if (phase !== 'waiting' || closing) return reply(response, 409, 'Installation already requested');
    phase = 'installing';
    message = 'Starting installation…';
    void installDesigner();
    return reply(response, 202, 'Installation started');
  }
  if (request.method !== 'GET') return reply(response, 405, 'Method refused');
  if (request.url === '/') return reply(response, 200, await readFile('/opt/qsys-web/index.html'), 'text/html; charset=utf-8');
  if (request.url === '/viewer.mjs') return reply(response, 200, viewer, 'text/javascript; charset=utf-8');
  // The JavaScript modules are static. Session state and input are gated separately.
  if (/^\/novnc\/(?:[\w.-]+\/)*[\w.-]+\.js$/.test(request.url) && !request.url.split('/').includes('..')) {
    const source = createReadStream(path.join('/usr/share/novnc', request.url.slice('/novnc/'.length)));
    source.once('open', () => {
      response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      source.pipe(response);
    });
    source.once('error', () => reply(response, 404, 'Module unavailable'));
    response.once('close', () => source.destroy());
    return;
  }
  if (!gate.authorized(request)) return reply(response, 401, 'Session key required');
  if (request.url === '/status') {
    return reply(response, 200, JSON.stringify({
      phase, message, version, qualified: qualifiedVersions.has(version),
    }), 'application/json; charset=utf-8');
  }
  reply(response, 404, 'Not found');
});

server.on('upgrade', (request, browser, head) => {
  if (!gate.opensDesktop(request) || request.url !== '/desktop' || phase !== 'ready') {
    browser.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  const headers = {
    Connection: 'Upgrade',
    Upgrade: 'websocket',
    'Sec-WebSocket-Key': request.headers['sec-websocket-key'],
    'Sec-WebSocket-Version': request.headers['sec-websocket-version'],
  };
  if (request.headers['sec-websocket-protocol']) {
    headers['Sec-WebSocket-Protocol'] = request.headers['sec-websocket-protocol'];
  }
  const upstream = http.request({ host: '127.0.0.1', port: 6081, path: '/', headers });
  browser.once('error', () => upstream.destroy());
  upstream.once('error', () => browser.destroy());
  upstream.once('response', () => browser.destroy());
  upstream.once('upgrade', (response, socket, remaining) => {
    browser.write(`HTTP/1.1 101 Switching Protocols\r\n${response.rawHeaders.map((value, index) =>
      index % 2 === 0 ? `${value}: ` : `${value}\r\n`).join('')}\r\n`);
    if (remaining.length) browser.write(remaining);
    if (head.length) socket.write(head);
    socket.once('error', () => browser.destroy());
    browser.once('close', () => socket.destroy());
    socket.once('close', () => browser.destroy());
    browser.pipe(socket).pipe(browser);
  });
  upstream.end();
});

function run(command, args, progress) {
  const child = spawn(command, args, { stdio: progress ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
  workers.add(child);
  if (progress) {
    for (const output of [child.stdout, child.stderr]) {
      createInterface({ input: output }).on('line', line => {
        console.error(line);
        progress(line);
      });
    }
  }
  return new Promise((resolve, reject) => {
    child.once('error', error => {
      workers.delete(child);
      reject(error);
    });
    child.once('exit', (code, signal) => {
      workers.delete(child);
      if (code === 0) resolve();
      else reject(new Error(`${command} stopped (${code ?? signal})`));
    });
  });
}

function report(error) {
  if (!closing) {
    console.error(error.message);
    const installing = phase === 'installing';
    phase = 'failed';
    message = installing
      ? 'Installation failed. Check the installer file and the container log.'
      : 'Designer could not start. Check the container log.';
  }
}

const installSteps = new Map([
  ['Preparing verified Wine and Ubuntu extraction tools', 'Preparing Windows support…'],
  ['Extracting the supplied Designer installer', 'Checking and extracting your installer…'],
  ['Initializing the private Windows prefix', 'Setting up Designer’s workspace…'],
  ['Installing Windows .NET 10 Desktop and ASP.NET runtimes', 'Installing Designer’s runtime…'],
  ['Assembling the full MSI layout', 'Installing Designer files…'],
]);

async function installDesigner() {
  try {
    await run('qsys-linux', [...designer, 'install', installer, '--no-integrate', '--downloads', '/cache'], line => {
      const step = installSteps.get(line.replace(/^\[qsys-linux\]\s*/, ''));
      if (step) message = step;
    });
    if (closing) return;
    await startDesigner(await installedVersion());
  } catch (error) {
    report(error);
  }
}

async function installedVersion() {
  let record;
  try {
    record = await readFile('/work/qsys-designer/prefix/.qsys-linux-prefix', 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const { designer: version } = JSON.parse(record);
  if (typeof version !== 'string' || !version) throw new Error('Installed Designer version is missing');
  return version;
}

function loopbackReady(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.setTimeout(300, () => { socket.destroy(); resolve(false); });
  });
}

async function startDesigner(installed) {
  if (closing) return;
  if (!installed) throw new Error('Installation did not leave a version record');
  version = installed;
  phase = 'starting';
  message = 'Starting Designer…';
  // Blend Designer's separate transparent shadow windows on the private display.
  run('xcompmgr', ['-n']).catch(report);
  await execute('xdotool', ['search', '--sync', '--name', '^xcompmgr$'], { timeout: 5000 });
  if (closing || phase !== 'starting') return;
  run('x11vnc', ['-localhost', '-forever', '-shared', '-nopw', '-noxdamage', '-rfbport', '5900']).catch(report);
  run('websockify', ['127.0.0.1:6081', '127.0.0.1:5900']).catch(report);
  run('python3', ['/opt/qsys-web/refresh-wine-theme.py']).catch(error => {
    if (!closing) console.error(`Designer theme refresh failed: ${error.message}`);
  });
  run('qsys-linux', [...designer, 'launch']).catch(report);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (closing || phase !== 'starting') return;
    if (await loopbackReady(5900) && await loopbackReady(6081) && !closing && phase === 'starting') {
      phase = 'ready';
      message = 'Connecting to Designer…';
      return;
    }
    await delay(200);
  }
  throw new Error('Designer window did not become ready');
}

function stop() {
  closing = true;
  for (const child of workers) child.kill();
  server.close();
}
process.once('SIGTERM', stop);
process.once('SIGINT', stop);

await mkdir('/work/designs', { recursive: true });
try {
  const installed = await installedVersion();
  if (installed) void startDesigner(installed).catch(report);
} catch (error) {
  report(error);
}
server.listen(6080, '0.0.0.0');
