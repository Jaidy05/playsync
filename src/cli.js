#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, watch, writeFileSync, copyFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const PKG = join(dirname(SELF), '..');
const HELP = `playsync: multiplayer for AI-built games

  playsync new <folder>        make a small working multiplayer game
  playsync init                add AI instructions (AGENTS.md) to this project
  playsync godot [folder]      add multiplayer to a Godot project, or make a new one
  playsync unity [folder]      add multiplayer to a Unity project
  playsync check [game.js]     play it with bots on bad internet and list the bugs
  playsync dev [game.js]       run it, with a /playtest page and live reload
  playsync share [game.js]     get a free temporary link so friends anywhere can test it
  playsync start [game.js]     run it for real players
  playsync join <invite link>  send computer players into a room

Options
  --game <file>   join: the rules file (default: public/game.js)
  --brain <file>  join: a file that exports a bot(state, me, ctx) function to play with
  --count <n>     join: how many (default 1)
  --name <name>   join: what to call them
  --control <n>   join: play by hand through http://127.0.0.1:<n> (for AI agents)
  --install       share: download Cloudflare's free tunnel program if it is missing
  --port <n>      default 3000, or the PORT variable
  --root <dir>    folder of web files to serve (default: the game file's folder)
  --json          check: machine-readable report
  --strict        check: warnings also fail
  --seed <n>      check: try different random play
`;

const args = process.argv.slice(2);
const flags = {}, rest = [];
for (let i = 0; i < args.length; i++) {
  if (!args[i].startsWith('--')) { rest.push(args[i]); continue; }
  const k = args[i].slice(2);
  if (['json', 'strict', 'dev', 'child', 'help', 'install'].includes(k)) flags[k] = true;
  else if (['port', 'root', 'seed', 'game', 'brain', 'count', 'name', 'control'].includes(k) && args[i + 1] !== undefined) flags[k] = args[++i];
  else quit(`Unknown option ${args[i]}\n\n${HELP}`);
}
const [command, target] = rest;

function quit(message) { console.error(message); process.exit(2); }

// Most AI tools read AGENTS.md by themselves. These two look for their own file.
function pointers(dir, file) {
  for (const f of ['CLAUDE.md', 'GEMINI.md']) {
    if (existsSync(join(dir, f))) console.log(`${f} is already here, so I left it alone. Add this line to it: @${file}`);
    else writeFileSync(join(dir, f), `@${file}\n`);
  }
}

function findGame() {
  for (const f of target ? [target] : ['public/game.js', 'game.js', 'src/game.js']) if (existsSync(f)) return resolve(f);
  quit(target ? `There is no file at ${target}` : 'No game file found. Expected public/game.js, or name one: playsync check path/to/game.js');
}

/** Web exports of Unity and Godot games live in play/, next to the page. */
const hasExport = file => existsSync(join(resolve(flags.root || dirname(file)), 'play', 'index.html'));

function makeGame(dir) {
  if (existsSync(dir) && readdirSync(dir).length) quit(`${dir} already has files in it.`);
  mkdirSync(dir, { recursive: true });
  cpSync(join(PKG, 'template'), dir, { recursive: true });
  copyFileSync(join(PKG, 'AGENTS.md'), join(dir, 'AGENTS.md'));
  pointers(dir, 'AGENTS.md');
  const name = basename(dir).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'my-game';
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({
    name, private: true, type: 'module',
    scripts: { dev: 'playsync dev', check: 'playsync check', start: 'playsync start' },
    dependencies: {},
  }, null, 2)}\n`);
}

/** The part every engine shares: a server folder with the rules, and a note for AI assistants. */
function engineProject(dir, folder, engine, guide, done) {
  const server = join(dir, folder), had = existsSync(server);
  if (!had) { makeGame(server); if (engine === 'Godot') writeFileSync(join(server, '.gdignore'), ''); } // Godot should not look in there
  if (!existsSync(join(dir, 'AGENTS.md'))) {
    writeFileSync(join(dir, 'AGENTS.md'), `This is a multiplayer ${engine} game. Before changing it, read \`${folder}/AGENTS.md\` (the rules) and \`${guide}\` (the ${engine} side).\n`);
    pointers(dir, 'AGENTS.md');
  } else console.log(`AGENTS.md is already here, so I left it alone. Tell your AI to read ${guide}.`);
  console.log(`${done}${had ? `. Your ${folder} folder was left as it is` : ''}. Next, in ${relative('.', server) || server}:\n  npm install github:Jaidy05/playsync\n  npm run check\n  npm run dev\nThen open the project in ${engine} and press Play. The guide is ${guide}.`);
}

if (!command || command === 'help' || flags.help) { console.log(HELP); process.exit(command || flags.help ? 0 : 2); }

if (command === 'check') {
  const file = findGame();
  if (!flags.child) {
    // A separate process, so an endless loop in the game can't hang the check.
    const r = spawnSync(process.execPath, [SELF, 'check', file, '--child', ...args.filter(a => a !== 'check' && a !== target)], { stdio: 'inherit', timeout: 120_000 });
    if (r.error?.code === 'ETIMEDOUT') {
      const f = { level: 'error', id: 'hang', title: 'The check did not finish within 2 minutes', fix: 'Look for a loop that never ends, or a state that grows every tick.' };
      console.log(flags.json ? JSON.stringify({ ok: false, errors: 1, warnings: 0, scenarios: [], findings: [f] }, null, 2) : `ERROR [hang] ${f.title}\n  fix:   ${f.fix}`);
      process.exit(1);
    }
    process.exit(r.status ?? 1);
  }
  const { check, formatReport } = await import('./check.js');
  let report;
  try {
    const { loadGame } = await import('./load.js');
    const { startCoverage } = await import('./coverage.js');
    const missed = startCoverage(file);
    const def = await loadGame(file);
    report = check(def, { seed: Number(flags.seed) || 1, gameFile: file });
    report.untestedLines = missed();
  } catch (e) {
    const f = { level: 'error', id: 'cannot-load', count: 1, title: `Could not load the game: ${e.message.replace(/^playsync: /, '')}`, where: relative('.', file), fix: e.fix || 'Correct the game object, following AGENTS.md.' };
    report = { game: basename(file), ok: false, errors: 1, warnings: 0, scenarios: [], findings: [f] };
  }
  console.log(flags.json ? JSON.stringify(report, null, 2) : formatReport(report));
  process.exitCode = report.ok && !(flags.strict && report.warnings) ? 0 : 1;
} else if (command === 'start' || (command === 'dev' && flags.child)) {
  const file = findGame();
  const { startServer } = await import('./server.js');
  const port = Number(flags.port ?? process.env.PORT ?? 3000);
  try {
    const s = await startServer({ gameFile: file, root: flags.root, port, dev: command === 'dev' });
    console.log(`${s.game.name} is running at http://localhost:${s.port}`);
    if (command === 'dev') {
      const { localAddress } = await import('./server.js');
      if (hasExport(file)) console.log(`Web export:      http://localhost:${s.port}/play/`);
      console.log(`Playtest alone:  http://localhost:${s.port}/playtest`);
      if (localAddress()) console.log(`On your Wi-Fi:   http://${localAddress()}:${s.port}`);
    }
    if (process.send) process.on('disconnect', () => process.exit(0)); // the dev command was closed
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => s.close().then(() => process.exit(0)));
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try --port ${port + 1}` : e.stack);
    process.exit(e.code === 'EADDRINUSE' ? 3 : 1);
  }
} else if (command === 'dev') {
  const file = findGame();
  let child, timer, restarting = false;
  const run = () => {
    child = spawn(process.execPath, [SELF, 'dev', file, '--child', ...args.filter(a => a !== 'dev' && a !== target)], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
    child.on('exit', code => {
      if (restarting) { restarting = false; run(); }
      else if (code === 3) process.exit(1);
      else if (code) { child = null; console.log('Stopped. Waiting for you to save a fix...'); }
    });
  };
  run();
  const changed = (_, name) => {
    if (name && /node_modules|(^|[\\/])\.|~$/.test(name)) return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (child) { restarting = true; child.kill(); } else run(); }, 150);
  };
  for (const dir of new Set([dirname(file), resolve(flags.root || dirname(file))])) watch(dir, { recursive: true }, changed);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { restarting = false; child?.kill(); process.exit(0); });
} else if (command === 'share') {
  const file = findGame();
  const { findTunnel, installTunnel, openTunnel } = await import('./share.js');
  const { startServer } = await import('./server.js');
  const { newRoomCode } = await import('./client.js');
  let server, tunnel;
  const stop = async code => { tunnel?.close(); await server?.close(); process.exit(code); };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => stop(0));
  try {
    let program = findTunnel();
    if (!program && flags.install) program = await installTunnel();
    if (!program) quit("Sharing uses Cloudflare's free tunnel program, cloudflared (about 60 MB, no account needed).\nTo download it from Cloudflare's official GitHub page and continue, run:\n\n  npx playsync share --install");
    // Only the tunnel can reach it, and the playtest page stays private.
    server = await startServer({ gameFile: file, root: flags.root, port: Number(flags.port) || 0, host: '127.0.0.1' });
    console.log('Opening a public link. This takes about 10 seconds...');
    tunnel = await openTunnel(server.port, {
      command: program,
      onSlow: () => console.log('Your link is made, but Cloudflare is slow to switch it on today. This often takes 5 to 25 minutes.\nLeave this open: the link appears here as soon as it works.'),
      onLost: () => { console.log('The link was lost. Run this again for a new one.'); stop(1); },
    });
    server.publicUrl = tunnel.url;
    console.log(`
${server.game.name} is online. Send this link to your friends, and open it yourself:

  ${tunnel.url}/${hasExport(file) ? 'play/' : ''}?room=${newRoomCode()}

Anyone with the link can join. It works until you close this (Ctrl+C) or your computer sleeps,
and the link is new each time. For playtests only: Cloudflare does not promise it stays up.`);
  } catch (e) { console.error(e.message); await stop(1); }
} else if (command === 'join') {
  if (!/^https?:/.test(target || '')) quit('Give the invite link: playsync join "http://localhost:3000/?room=ABCDE"');
  const link = new URL(target), room = link.searchParams.get('room');
  if (!room) quit('That link has no ?room= in it. Copy it with the invite button.');
  const file = ['public/game.js', 'game.js', flags.game].findLast(f => f && existsSync(f));
  if (!file) quit('Name the rules file: --game path/to/game.js');
  const { loadGame } = await import('./load.js');
  const { joinRoom } = await import('./join.js');
  const def = await loadGame(resolve(file));
  const brain = flags.brain ? await loadGame(resolve(flags.brain)) : null;
  if (flags.brain && typeof brain !== 'function') quit('The brain file must `export default function (state, me, ctx) { return { input, actions }; }`');
  if (flags.control) {
    const { controlRoom } = await import('./control.js');
    controlRoom(def, { server: link.origin, room, name: flags.name || 'AI', port: Number(flags.control), log: console.log });
  }
  const count = flags.control ? 0 : Math.max(1, Math.min(16, Number(flags.count) || 1));
  for (let i = 0; i < count; i++) {
    const name = flags.name ? flags.name + (count > 1 ? ` ${i + 1}` : '') : `Bot ${i + 1}`;
    joinRoom(def, { server: link.origin, room, name, brain, log: m => console.log(`${name}: ${m}`) });
  }
} else if (command === 'new') {
  if (!target) quit('Name a folder: playsync new my-game');
  makeGame(resolve(target));
  console.log(`Made ${target}. Next, inside that folder:\n  npm install github:Jaidy05/playsync\n  npm run check\n  npm run dev`);
} else if (command === 'godot') {
  const dir = resolve(target || '.'), from = join(PKG, 'engines', 'godot'), mine = existsSync(join(dir, 'project.godot'));
  if (!mine && existsSync(dir) && readdirSync(dir).length) quit(`There is no project.godot in ${dir}. Run this in your Godot project, or name a new folder: playsync godot my-game`);
  // In someone's project, only add our own folder. Otherwise start from the example.
  if (mine) {
    try { cpSync(join(from, 'addons', 'playsync'), join(dir, 'addons', 'playsync'), { recursive: true }); }
    catch (e) { if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) quit('Could not replace the plugin. Close Godot, then run this again.'); throw e; }
  }
  else { cpSync(from, dir, { recursive: true, filter: f => !/[\\/](\.godot|\.gitignore)$/.test(f) }); writeFileSync(join(dir, '.gitignore'), '.godot/\nnode_modules/\n'); }
  engineProject(dir, 'server', 'Godot', 'addons/playsync/README.md', mine ? 'Added playsync to your project' : `Made ${target}`);
} else if (command === 'unity') {
  const dir = resolve(target || '.');
  if (!existsSync(join(dir, 'Assets')) || !existsSync(join(dir, 'Packages'))) quit(`${dir} is not a Unity project. Make one in Unity Hub first, then run this in its folder.`);
  const { addUnityPackage } = await import('./unity.js');
  try { addUnityPackage(join(PKG, 'engines'), dir); }
  catch (e) { if (['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) quit('Could not replace the plugin. Close Unity, then run this again.'); throw e; }
  if (!existsSync(join(dir, 'Server'))) cpSync(join(PKG, 'engines', 'unity', 'example', 'CoinDash.cs'), join(dir, 'Assets', 'CoinDash.cs'), { force: false });
  engineProject(dir, 'Server', 'Unity', 'Packages/com.playsync.client/README.md', 'Added playsync to your project');
} else if (command === 'init') {
  const text = readFileSync(join(PKG, 'AGENTS.md'), 'utf8');
  const file = existsSync('AGENTS.md') ? 'PLAYSYNC.md' : 'AGENTS.md';
  if (existsSync(file)) quit(`${file} is already here.`);
  writeFileSync(file, text);
  pointers('.', file);
  console.log(`Wrote ${file}. Ask your AI: "Read ${file}, then make this game multiplayer."`);
} else quit(`Unknown command "${command}"\n\n${HELP}`);
