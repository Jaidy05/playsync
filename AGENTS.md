# Making a multiplayer game with playsync

Instructions for any AI coding assistant. Read all of this before writing code.

**The idea.** You write the game's rules in one plain JavaScript file. playsync runs that file on the server (which has the final say) and on each player's device (so controls feel instant). It handles rooms, invite links, syncing, lag, reconnecting and cheating clients. **Do not write any networking code yourself**: no sockets, no sending positions, no "host" player.

**The loop.** Write `game.js`, run `playsync check`, fix what it reports, repeat until it prints `PASSED`. The check plays your game with bots on bad connections and finds bugs you cannot see by reading code. Never say the multiplayer works until it passes.

## Setup

```
npm install github:Jaidy05/playsync   # or the path to a folder or .tgz file you were given
npx playsync new my-game     # new game, in a new folder. For an existing game, just add public/game.js
npx playsync check           # test the rules (add --json for structured output)
npx playsync dev             # run it. /playtest shows several players side by side, with adjustable lag
npx playsync start           # for real players. Uses the PORT variable
```

Files: `public/game.js` (rules) and `public/index.html` (screen and controls). Everything in `public/` is visible to players.

**Making a Godot game?** Run `npx playsync godot` in the project's folder, or `npx playsync godot my-game` for a new one, then read `addons/playsync/README.md`. The rules below are the same; the part about the page is replaced by that guide.

**Making a Unity game?** Run `npx playsync unity` in the project's folder, then read `Packages/com.playsync.client/README.md`.

## The rules file

```js
export default {
  name: 'My Game',
  maxPlayers: 8,
  input: {                                   // controls that are HELD
    left: false,
    aim: { default: 0, min: -3.15, max: 3.15 },  // always give numbers min and max
  },

  setup(ctx) { return { players: {}, bullets: {} }; },              // starting state
  join(state, player, ctx) { state.players[player.id] = { name: player.name, x: 0, y: 0 }; },
  leave(state, playerId, ctx) { delete state.players[playerId]; },

  update(state, inputs, ctx) {               // real-time games: runs every tick
    for (const [id, p] of Object.entries(state.players)) if (inputs[id].left) p.x -= 200 * ctx.dt;
  },

  actions: {                                 // moves that happen ONCE
    shoot(state, playerId, payload, ctx) {
      const p = state.players[playerId];
      if (p.reloadAt > ctx.time) ctx.reject('still reloading');
      state.bullets[ctx.id()] = { x: p.x, y: p.y, owner: playerId };
    },
  },

  bot(state, me, ctx) {                      // plays automatically during testing
    return { input: { left: ctx.random() < 0.5 }, actions: [['shoot', null]] };
  },
};
```

Required: `setup`, `join`, `leave`, plus `update` or `actions` (or both). Keep `state.players` as an object keyed by player id.

| Optional | Meaning |
|---|---|
| `secret` | List of paths to hide, such as `['deck', 'players.*.hand']`. **Needed for any secret** (cards, roles, answers). |
| `view(state, playerId)` | Advanced: build what a player may see yourself, e.g. fog of war. Prefer `secret`. |
| `invariants: { name: state => true }` | Facts that must always hold. Return `false` or a message when broken. |
| `tickRate` | Updates per second, 1 to 60. Default 30, or 10 without `update`. |
| `predict` | Run ahead on the player's device. On for real-time games, off when `secret` or `view` exists. |
| `smooth` | Number fields eased when drawing. Default `['x','y','z']`. Use `false` for grid games. |
| `smoothAngles` | Same for angles in radians. Default `['angle','rotation']`. |
| `reconnectSeconds` | How long a dropped player's seat is kept. Default 15. |
| `lagCompensation` | Set `true` for shooters and melee. Judges hits by what the attacker saw. See below. |
| `secretRandom` | Set `true` if players must not be able to predict dice rolls. Always on with `secret` or `view`. |
| `publicKeys` | Names like `deck` that the check should not treat as secret. |

`ctx` gives you: `dt`, `time` (seconds), `tick`, `random()`, `randomInt(min, max)`, `pick(list)`, `shuffle(list)`, `id()` (unique string), `players` (`[{ id, name, connected }]`), `emit(name, data, { to })`, `reject(reason)`. In `bot`, only `random`, `randomInt`, `pick`, `shuffle` and `time` exist.

### Rules for the rules file

1. **Change `state` in place.** Returned values are ignored.
2. **Everything the game remembers goes in `state`.** No `let` at the top of the file: all rooms would share it. Constants are fine.
3. **State is plain data.** Objects, arrays, strings, numbers, booleans, null. No Map, Set, Date, class instances or functions. To refer to another thing, store its id, not the object.
4. **No `Math.random`, `Date`, `setTimeout`, `fetch` or `async`.** Use `ctx.random()`, and for delays store a time: `state.roundEndsAt = ctx.time + 60`.
5. **No `document`, `window`, images, sound or three.js in the rules.** They belong on the page.
6. **Key things by id** (`state.bullets[ctx.id()]`), not in arrays you splice. It uses less data and moves more smoothly.
7. **Never trust a payload.** Any player can send anything. Check it exists, has the right type and is allowed, and otherwise `ctx.reject()`. Send intentions ("shoot"), never results ("I hit p2 for 50").
8. **Handle people leaving at any moment**: their turn, their flag, the only opponent. Handle joining mid-game too. `join` may call `ctx.reject('Game already started')`.
9. **Give every game a way to start again** when it ends.
10. **Hiding a secret on the page is not hiding it.** Use `secret`.
11. **Do not let one idle person freeze the game.** In turn-based games store `state.turnEndsAt` and move on in `update()`.

### Held input or action?

- Held (move, aim, accelerate, block): `input`. The latest value is used every tick.
- Once (jump, shoot, buy, play a card, pick a name, restart): `actions`. Delivered exactly once, even if the connection drops.

### Shooters: hit what you aimed at

With delay, a player always sees others slightly in the past. Set `lagCompensation: true` and test instant hits against `ctx.seenBy(attackerId)`, which returns every player at the position the attacker saw:

```js
shoot(state, me, angle, ctx) {
  const p = state.players[me];
  if (!Number.isFinite(angle) || p.reloadAt > ctx.time) ctx.reject();
  p.reloadAt = ctx.time + 0.25;
  for (const [id, seen] of Object.entries(ctx.seenBy(me))) {
    if (id !== me && rayHits(p, angle, seen)) state.players[id].hp -= 20;   // damage goes on state, not on seen
  }
}
```

- `seenBy` returns read-only copies. Only the `smooth` fields are moved back in time; health and the rest are current.
- Use it for hitscan guns and melee. Slow projectiles should be things in `state` that hit people where they are now.
- Aim using what `net.render()` shows.
- It looks back 0.4 seconds at most, so nobody is hit long after reaching cover.
- The same `ctx.random()` seed is on every device, so set `secretRandom: true` if recoil or spread must not be predictable.

### Secrets

```js
secret: ['deck', 'players.*.hand'],
```

That is all. Nobody receives `deck`, and each player receives only their own `hand`. A hidden list arrives as its length (`players.p2.hand` is `5`), and anything else hidden arrives as `null`. The page and `bot` get this reduced state too.

To reveal things later, use a function of the state:

```js
secret: state => (state.over ? ['deck'] : ['deck', 'players.*.role']),
```

`ctx.emit` goes to everyone. For private news use `ctx.emit('peek', card, { to: playerId })`.

## The page

```js
import { connect } from '/playsync/client.js';
import game from './game.js';

const net = await connect(game, { name: 'Ada' });   // joins ?room=CODE, or makes a room

net.setInput({ left: true });      // whenever a held control changes
net.act('shoot', { power: 3 });    // once per press. A payload is optional
net.me                             // your player id
net.render()                       // smoothed state. Call once per frame, and draw only this
net.state                          // exact state. Use for menus, turns and board games. Never change it
await net.invite()                 // share sheet on phones, else copies the link. Returns 'copied', 'shared', ...
net.players, net.room, net.shareUrl, net.connected, net.leave()
net.on('change', state => {})      // after every server update. Handy for DOM-based games
net.on('hit', data => {})          // anything sent with ctx.emit('hit', data). Use for sound and effects
net.on('reject', ({ action, reason }) => {})
net.on('disconnected', () => {}); net.on('reconnected', () => {})
```

`connect` throws if the room is full or `join` refused; show `error.message`. Use `connect(game, { room: 'quick' })` to match strangers.

- The page only draws state and reports controls. It decides nothing.
- Always show an invite button that calls `net.invite()`, and who is in the room.
- Do not build your own start menu before `connect` unless you need a name. Reloading must put the player back in their seat.
- Do not use `prompt()`, `alert()` or `confirm()`. Some browsers block them. If you want a name, use a text box.
- Player names come from strangers. Use `textContent`, never `innerHTML`.
- With a bundler (Vite and so on), use `import { connect } from 'playsync'`, run `playsync dev` separately and pass `connect(game, { server: 'http://localhost:3000' })`.

## Turning a single-player game into multiplayer

1. **List everything that changes** during play: positions, scores, timers, enemies, whose turn it is. That becomes `setup()`.
2. **Split it.** One per person goes in `state.players[id]`. One per world stays at the top level. Old code with a single `player` becomes a loop over all players.
3. **Move the logic** from the game loop into `update()`. Replace frame counts and `Date.now()` with `ctx.dt` and `ctx.time`, and `Math.random()` with `ctx.random()`.
4. **Move the controls.** Key handlers stop changing the game. They call `net.setInput()` or `net.act()`.
5. **Keep the drawing**, but read from `net.render()`. For three.js or Phaser, keep a map from id to sprite or mesh: create new ones, move existing ones, remove missing ones.
6. **Decide what several players means**: co-op or versus, where they appear, what happens when one dies while others play, when a round ends. Everyone must not have to wait for one person's pause menu, so remove pausing.
7. **Write `bot()`** that plays reasonably and uses every action, including "play again" once the game is over. It does not need to lose on purpose: if a move is still unproven, the check also plays with careless players who mostly stand still, for up to 4 minutes of game time.
8. **Run `playsync check`** until it passes. Then open `/playtest`, use the 180 ms setting, and play.

Keep the original look, feel and tuning numbers. Do not simplify the game to make it multiplayer.

## Reading the check

Each finding has an id, usually a file and line, and a fix. Fix the cause. Do not silence it: do not delete the bot, loosen an invariant or add `publicKeys` for something that is really secret.

| id | Usual cause |
|---|---|
| `not-shared` | `Math.random`, `Date` or a timer in the rules |
| `outside-state` | A variable outside `state` remembers something |
| `bad-state`, `shared-object` | NaN, Map, class, or the same object stored in two places |
| `secret-leak` | Not listed in `secret` |
| `secret-not-found`, `view-hides-nothing` | A misspelled path, or a `view` that returns everything |
| `ghost-player`, `waiting-for-ghost` | `leave` did not clean up or pass the turn |
| `crash` | Something assumed a player or item exists |
| `untested-action` | `bot` never managed to use it, so it is unproven |
| `crash-on-bad-move`, `broken-rule`, `cheater-breaks-server` | Payload not checked |
| `jittery` | Movement depends on other players or chance |

**Read the NOTE lines too.** One lists code that never ran during testing. If winning, dying or a power-up is on it, that part is unproven: improve `bot()` until it gets there. Another is about secrets: the check recognises common names like `hand` and `deck`, but cannot know that your `held` or `card2` is private. The note lists what players can read about each other: make sure nothing private is on it.

The check covers the rules file only. It cannot see the page, so also open the game in a browser and look for console errors.

## Playing it yourself

You can join a running game as a real player over the network, and other agents can join the same room:

```
npx playsync join "<invite link>" --name Ada --control 4001     # leave this running
curl "http://127.0.0.1:4001/"                                   # what you see now, and events since last time
curl "http://127.0.0.1:4001/?wait=20"                           # the same, but waits up to 20s for a change
curl -X POST http://127.0.0.1:4001/ -d '{"actions":[["play",{"card":2}]]}'
curl -X POST http://127.0.0.1:4001/ -d '{"input":{"left":true},"for":0.5}'   # hold for half a second
```

`npx playsync join "<invite link>" --count 3` adds three players that use the game's `bot()`. Add `--brain file.js` (`export default (state, me, ctx) => ({ input, actions })`) to give them a different one.

## Putting it online

**Playtest first, for free.** Invite links from `playsync dev` work only on the same Wi-Fi. `npx playsync share` gives a temporary public link that friends anywhere can open, while the game still runs on the user's own computer. It needs Cloudflare's free tunnel program: ask the user before running `npx playsync share --install`, which downloads it, and before putting their game on the internet. Tell the user about both when you hand the game over: inviting a friend is the first thing they will try. Pay for a server only once people want to keep playing. The link usually works within seconds, but on busy days Cloudflare can take up to half an hour to switch it on: leave the command running and it prints the link when it works. These links are for playtests and can be down at times, so a finished game needs a host.

**For good:**

It is one Node program that keeps rooms in memory. Use any host that runs a long-lived Node process with WebSockets, with `playsync start` as the start command. Serverless hosts such as Vercel functions will not work for the server. Restarting it ends the games in progress. Run one copy: rooms are not shared between copies.
