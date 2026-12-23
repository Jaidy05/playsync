// Puts a game running on this computer on a temporary public link, using
// Cloudflare's free Quick Tunnel. Nothing is hosted: closing it ends the link.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Resolver } from 'node:dns/promises';
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const RELEASE = 'https://api.github.com/repos/cloudflare/cloudflared/releases/latest';
const FOLDER = join(homedir(), '.playsync');
const OWN_COPY = join(FOLDER, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function findTunnel() {
  if (existsSync(OWN_COPY)) return OWN_COPY;
  return spawnSync('cloudflared', ['--version']).status === 0 ? 'cloudflared' : null;
}

/** Download cloudflared from Cloudflare's GitHub page and check its fingerprint. */
export async function installTunnel(log = console.log) {
  const cpu = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  const name = { win32: 'cloudflared-windows-amd64.exe', linux: cpu && `cloudflared-linux-${cpu}` }[process.platform];
  if (!name) throw new Error('Please install it yourself: brew install cloudflared, or see https://github.com/cloudflare/cloudflared');
  const release = await (await fetch(RELEASE, { headers: { 'user-agent': 'playsync' } })).json();
  const asset = release.assets?.find(a => a.name === name);
  if (!asset?.digest?.startsWith('sha256:')) throw new Error('Could not find a download with a fingerprint to check it against.');
  log(`Downloading ${name} ${release.tag_name} (${Math.round(asset.size / 1e6)} MB) from github.com/cloudflare/cloudflared`);
  const res = await fetch(asset.browser_download_url);
  if (!res.ok) throw new Error(`The download failed (${res.status}).`);
  const data = Buffer.from(await res.arrayBuffer());
  if (`sha256:${createHash('sha256').update(data).digest('hex')}` !== asset.digest) throw new Error('The download does not match its fingerprint, so it was thrown away.');
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(`${OWN_COPY}.part`, data);
  renameSync(`${OWN_COPY}.part`, OWN_COPY);
  if (process.platform !== 'win32') chmodSync(OWN_COPY, 0o755);
  log(`Checked, and saved to ${OWN_COPY}`);
  return OWN_COPY;
}

// A new link takes a few seconds to exist. Looking it up too early makes this
// computer remember "not found", so ask public name servers first.
async function untilReachable(url, isOver) {
  const direct = new Resolver({ timeout: 2000, tries: 1 });
  direct.setServers(['1.1.1.1', '8.8.8.8']);
  const { hostname } = new URL(url);
  for (let i = 0; i < 60 && !isOver(); i++) {
    // Some networks block other name servers. After 15s, just try it.
    if (i < 30 && !(await direct.resolve4(hostname).catch(() => null))) { await sleep(500); continue; }
    if ((await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(5000) }).catch(() => null))?.ok) return true;
    await sleep(1000);
  }
  return false;
}

/** Open a public link to a local port. Resolves to { url, close }. */
export async function openTunnel(port, { command, args = [], reachable = untilReachable, onLost = () => {} }) {
  const child = spawn(command, [...args, 'tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let output = '', over = false, closing = false, open = false;
  const close = () => { closing = true; child.kill(); };
  process.on('exit', close);
  child.on('error', () => { over = true; });
  child.on('exit', () => { over = true; process.off('exit', close); if (open && !closing) onLost(); });
  child.stderr.on('data', d => { if (!open) output += d; });
  let url;
  for (let i = 0; i < 300 && !url && !over; i++) {
    url = output.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    if (!url) await sleep(100);
  }
  if (!url || !(await reachable(url, () => over))) {
    close();
    const why = output.split('\n').filter(l => / ERR /.test(l)).at(-1);
    throw new Error(`Could not open a public link.${why ? ` Cloudflare said: ${why.replace(/^\S+ ERR /, '')}` : url ? ' Cloudflare made one, but it did not start working. That is usually a problem on their side: wait a few minutes and try again. Friends on your Wi-Fi can still join with "playsync dev".' : ' Check your internet connection and try again.'}`);
  }
  open = true;
  return { url, close, pid: child.pid };
}
