# playsync for Godot

For Godot 4, GDScript. Instructions for people and for AI coding assistants. Read `AGENTS.md` first: it explains how to write the rules.

## How it fits together

- **The rules** (movement, hits, scores, rounds) are in `server/public/game.js`. They run on the server, in JavaScript.
- **Godot draws** the result and sends the player's controls. Graphics, sound, animation, camera and menus are normal Godot.
- Do not decide anything in Godot, and do not use Godot's own multiplayer nodes, `@rpc`, or physics bodies to move things that other players see. The server does not run Godot, so walls and hits must be worked out in `game.js`.

## Run it

```
cd server
npm install github:Jaidy05/playsync
npx playsync check       # test the rules. Do this until it says PASSED
npx playsync dev         # start the server, then press Play in Godot
```

To see two players, use Debug > Customize Run Instances in Godot and set two instances, then paste the invite of one into the other. `npx playsync join "<invite link>"` adds a computer player.

`server/public/index.html` is an example browser version of the example rules. Friends who open an invite link see it, so when you change the rules, either redraw it to match (see `AGENTS.md`) or put a web export there, as below.

If you run Godot from the command line, run `godot --headless --path . --import` once first, or Godot will not know the name `Playsync`.

## Use it

```gdscript
extends Node2D

var net := Playsync.new()

func _ready() -> void:
	add_child(net)
	net.joined.connect(func(me): print("I am ", me, " in room ", net.room))
	net.failed.connect(func(message): print(message))      # room full, bad code, ...
	net.event.connect(func(event_name, data): pass)        # ctx.emit(): sounds, effects
	net.join("http://localhost:3000", "", "Ada")           # address or invite link, room code, name

func _process(_delta: float) -> void:
	net.set_input({ x = Input.get_axis("ui_left", "ui_right") })   # controls that are held
	if Input.is_action_just_pressed("ui_accept"):
		net.act("shoot", { angle = 1.5 })                          # moves that happen once

	var state := net.render()                                      # draw only this
	if state.is_empty():
		return                                                     # not joined yet
	net.match_nodes($Players, state.players,
		func(_id): return preload("res://player.tscn").instantiate(),
		func(node, p, id): node.position = Vector2(p.x, p.y))
```

| | |
|---|---|
| `join(address, room, name)` | An empty room makes a new one, `"quick"` matches strangers. An invite link includes its room |
| `render()` | The state with smooth movement. Call once per frame |
| `state` | What the server last confirmed, for scores, menus and turns. Never change it |
| `set_input({...})`, `act(name, payload)` | The names come from `input` and `actions` in `game.js` |
| `match_nodes(parent, things, make, draw)` | Keeps one node per player, bullet, enemy... |
| `me`, `room`, `players`, `share_url`, `connected`, `is_instant`, `leave()` | |
| `info` | Facts about the game: `name`, `tickRate`, `input`, `actions`, `maxPlayers` |
| `smooth_delay` | Without instant controls: seconds things are drawn behind the server. Default 0.1 |
| Signals | `joined(me)`, `changed(state)`, `event(name, data)`, `rejected(action, reason)`, `failed(message)`, `disconnected()`, `reconnected()` |

## Good to know

- Whole numbers arrive as decimals, as in JavaScript. Show a score with `"%d" % p.score`, not `str(p.score)`.
- For a countdown, keep the seconds left in the state.
- For 3D, keep `x`, `y`, `z` in the rules and copy them into a `Vector3`. Rotation is smoothed if the field is called `angle` or `rotation`, in radians.
- A `Vector2` in a payload arrives in the rules as `{ x, y }`.
- Always show the room code or a "Copy invite" button (`net.share_url`).
- **Controls answer at once**, because the plugin in `bin/` also runs the rules on the player's device, a moment ahead of the server. It covers Windows, Mac and Linux. Web exports have it too, without the plugin. On phones, and in games with `secret` or `view`, the game still works but your own character answers after about a tenth of a second plus the ping. `net.is_instant` tells you which.
- Shooters: set `lagCompensation: true` in the rules, use `ctx.seenBy()` as `AGENTS.md` explains, and aim using what `render()` shows.
- After adding playsync to a project, open it in the editor once (or run the `--import` command) so Godot finds the plugin.
- To update playsync, close Godot, then run `npx playsync godot` in the project again.
- Before you export the game, set the address in `join()` to where your server is online. `npx playsync share` gives a temporary one for playtests.
- **Web export:** make the folder `server/public/play`, then export to `server/public/play/index.html` with Thread Support off (a new project has this preset). The playsync server then hosts it at `/play/`, and `npx playsync share` prints the link to it. In a web export, pass `""` as the address: it joins the server and room in the page's own link.
- Android exports need the Internet permission.
