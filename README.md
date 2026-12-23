# playsync

**Multiplayer for AI-built games.** Your AI writes the game's rules in one file. playsync handles rooms, syncing, lag, reconnecting and cheating clients, then *plays the game with bots on bad internet* and tells the AI what is broken.

![Stickmen, a tank and a helicopter fighting over a flag](https://raw.githubusercontent.com/Jaidy05/playsync/main/.github/stickfront.gif)

*Stickfront, a Unity game built with playsync, running in a browser. Four players share this room; for the recording, the computer plays all of them.*

**Early version (0.1).** It works and is tested, but expect some rough edges, and commands may still change.

AI is good at single-player games because it can reason about one screen. Multiplayer bugs only appear with several people, real delay and someone's wifi dropping, which an AI cannot see. `playsync check` shows it.

```
$ npx playsync check

  ok    one player alone
  FAIL  normal internet
  FAIL  joining, dropping and leaving

ERROR [secret-leak] Every player's device receives state.players.<player>.hand
  what:  Player 1 was sent ["K","7","7"]. Hiding it on screen is not enough...
  fix:   Add secret: ['players.*.hand'] to the game, and playsync will hide it from everyone but its owner.

ERROR [waiting-for-ghost] state.turn still points to a player who left
  what:  Everyone else would wait for them forever.
  fix:   In leave(), pass it to the next player.
```

## Start here

playsync works with **browser games, Unity and Godot 4**. You need [Node.js](https://nodejs.org) 20 or later and [Git](https://git-scm.com). Run the commands in a terminal; the first one asks if it may download playsync.

### Browser game

A new game, with a small working one to start from:

```
npx github:Jaidy05/playsync new my-game
cd my-game
npm install github:Jaidy05/playsync
npx playsync dev
```

A game you already have, in its folder:

```
npm install github:Jaidy05/playsync
npx playsync init
```

### Unity

In your Unity project's folder, the one with `Assets` in it:

```
npx github:Jaidy05/playsync unity
cd Server
npm install github:Jaidy05/playsync
npx playsync dev
```

Open the project in Unity, create an empty GameObject, drag `Assets/CoinDash.cs` onto it and press Play. More in the [Unity guide](engines/unity/com.playsync.client/README.md).

### Godot 4

In your Godot project's folder. For a new project, add a folder name: `godot my-game`, then `cd my-game/server`.

```
npx github:Jaidy05/playsync godot
cd server
npm install github:Jaidy05/playsync
npx playsync dev
```

Open the project in Godot and press Play. A new project comes with a small working game; for your own, the [Godot guide](engines/godot/addons/playsync/README.md) shows how to connect it.

### Then tell your AI

> Read AGENTS.md, then make this game multiplayer.

[AGENTS.md](AGENTS.md) is the full guide, for people as well as AIs. playsync also adds small pointer files for tools that look for their own file name. Nothing in it depends on which AI you use.

### Play with friends

`npx playsync dev` prints a link for people on your Wi-Fi. For friends anywhere, run `npx playsync share` in the same folder. The game runs on your own computer, so you can find out if it is fun before you pay for hosting.

## Commands

| | |
|---|---|
| `playsync new my-game` | A small working game to start from |
| `playsync unity` | Add multiplayer to a Unity project ([guide](engines/unity/com.playsync.client/README.md)) |
| `playsync godot` | Add multiplayer to a Godot 4 project, or make a new one ([guide](engines/godot/addons/playsync/README.md)) |
| `playsync check` | Find multiplayer bugs. Takes seconds, exits 1 on errors, `--json` for tools |
| `playsync dev` | Run it. `/playtest` shows up to 4 players side by side with adjustable lag and bots |
| `playsync share` | A free temporary link, so friends anywhere can playtest it before you pay for hosting. It uses a free Cloudflare service that can take up to half an hour on busy days |
| `playsync start` | Run it for real players |

## How it works

The server runs the rules and has the final say. Each player's device runs the same rules a moment ahead, so controls feel instant, and quietly corrects itself when the server disagrees. Secrets and their random seed stay on the server.

## Examples

Four small browser games in [examples](examples): a shooter, a platformer, a bluffing card game and co-op wave survival.

## Limits

- The rules are always JavaScript. Browser and Godot 4 games are supported (instant controls in Godot need Windows, Mac, Linux or a web export). Unity works in the editor, Windows builds and web builds; Mac and phones are untested. Not Unreal or Roblox so far.
- Rooms of up to roughly 16 players. It is not for MMOs.
- One server process. Rooms live in memory and end if it restarts. No accounts or saved progress.
- `check` tests the rules, not the page. A pass does not mean the game looks right or is fun.

## Working on playsync

`npm test`. Every bug `check` claims to find has a deliberately broken game in `test/broken`.
