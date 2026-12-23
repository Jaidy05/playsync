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

// A new link usually exists within seconds, but on busy days Cloudflare can take
// half an hour to list it (github.com/cloudflare/cloudflared/issues/1835). Looking it
// up too early makes this computer, and the public name servers friends use,
// remember "not found". So ask only Cloudflare's own name servers until it exists.
const PATIENCE = 30 * 60_000;
export async function untilReachable(url, isOver, onSlow = () => {}, { listed = askCloudflare, works = answers, slow = 20_000, patience = PATIENCE, pause = 2000 } = {}) {
  const began = Date.now();
  let told = false, exists = false;
  while (!isOver() && Date.now() - began < patience) {
    // null: this network blocks other name servers. Wait a little, then just try it.
    exists ||= (await listed(url)) ?? Date.now() - began > slow;
    if (exists && await works(url)) return true;
    if (!told && Date.now() - began >= slow) { told = true; onSlow(); }
    await sleep(pause);
  }
  return false;
}
const answers = async url => !!(await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(5000) }).catch(() => null))?.ok;

let cloudflare;
async function askCloudflare(url) {
  const { hostname } = new URL(url);
  try {
    if (!cloudflare) {
      const names = await new Resolver().resolveNs('trycloudflare.com');
      const found = new Resolver({ timeout: 2000, tries: 1 });
      found.setServers((await Promise.all(names.map(n => new Resolver().resolve4(n)))).flat());
      cloudflare = found;
    }
    return (await cloudflare.resolve4(hostname)).length > 0;
  } catch (e) { return ['ENOTFOUND', 'ENODATA'].includes(e.code) && cloudflare ? false : null; }
}

/** Open a public link to a local port. Resolves to { url, pid, close }. */
export async function openTunnel(port, options) {
  const { patience = PATIENCE, onSlow = () => {} } = options, began = Date.now();
  let told = false;
  const slow = () => { if (!told) { told = true; onSlow(); } };
  for (;;) {
    const tunnel = await tryTunnel(port, { ...options, onSlow: slow, patience: patience - (Date.now() - began) });
    if (tunnel) return tunnel;
    // Cloudflare forgot this link before it ever worked. Only a new one can help.
    await sleep(options.pause ?? 5000);
  }
}

const FORGOTTEN = /Tunnel not found/;
/** One link. Resolves to null if Cloudflare drops it before it works. */
async function tryTunnel(port, { command, args = [], reachable = untilReachable, patience, onLost = () => {}, onSlow }) {
  const child = spawn(command, [...args, 'tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  let output = '', over = false, closing = false, open = false, forgotten = false;
  const close = () => { closing = true; process.off('exit', close); child.kill(); };
  const lost = () => { if (open && !closing) { close(); onLost(); } };
  process.on('exit', close);
  child.on('error', () => { over = true; });
  child.on('exit', () => { over = true; process.off('exit', close); lost(); });
  // cloudflared keeps running, and says so, when Cloudflare has dropped its link.
  child.stderr.on('data', d => {
    if (!open) output += d;
    if (FORGOTTEN.test(open ? d : output)) { forgotten = true; lost(); }
  });
  let url;
  for (let i = 0; i < 300 && !url && !over; i++) {
    url = output.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/)?.[0];
    if (!url) await sleep(100);
  }
  if (!url || !(await reachable(url, () => over || forgotten, onSlow, { patience }))) {
    close();
    if (forgotten && patience > 0) return null;
    const why = output.split('\n').filter(l => / ERR /.test(l)).at(-1);
    throw new Error(`Could not open a public link.${url ? ' Cloudflare made one, but it never started working. That is a problem on their side: try again later. Friends on your Wi-Fi can still join with "playsync dev".' : why ? ` Cloudflare said: ${why.replace(/^\S+ ERR /, '')}` : ' Check your internet connection and try again.'}`);
  }
  open = true;
  return { url, close, pid: child.pid };
}
