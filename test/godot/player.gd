# A Godot player used by test/godot.test.js. Prints one JSON line per fact.
extends SceneTree

const PlaysyncScript := preload("res://addons/playsync/playsync.gd")
var net := PlaysyncScript.new()
var opts := {}
var jumps: Array[float] = []
var last_x := {}
var started := 0
var last_delta := 0.0


func say(kind: String, data: Variant = null) -> void:
	print("@" + JSON.stringify({ kind = kind, data = data }, "", false, true))


func _initialize() -> void:
	for arg in OS.get_cmdline_user_args():
		var parts := arg.trim_prefix("--").split("=", true, 1)
		opts[parts[0]] = parts[1]
	root.add_child(net)
	net.instant = opts.get("instant", "1") == "1"
	net.joined.connect(func(me: String) -> void: say("joined", { url = net.share_url, me = me, room = net.room, info = net.info, instant = net.is_instant }))
	net.changed.connect(func(state: Dictionary) -> void: say("state", { tick = net._tick, state = state, players = net.players }))
	net.event.connect(func(n: String, d: Variant) -> void: say("event", [n, d]))
	net.rejected.connect(func(a: String, r: String) -> void: say("rejected", [a, r]))
	net.failed.connect(func(m: String) -> void: say("failed", m))
	net.disconnected.connect(func() -> void: say("disconnected"))
	net.reconnected.connect(func() -> void: say("reconnected"))
	net.join.call_deferred(opts.link, opts.get("room", ""), opts.get("name", ""))
	started = Time.get_ticks_msec()


func _process(delta: float) -> bool:
	if Time.get_ticks_msec() - started > float(opts.get("seconds", "6")) * 1000.0:
		say("url", net.share_url)
		say("end", net.is_instant)
		return true
	if not net.connected:
		return false
	match opts.get("play", ""):
		"coins":
			var p: Dictionary = net.state.players[net.me]
			var c: Dictionary = net.state.coin
			net.set_input({ x = _toward(c.x - p.x), y = _toward(c.y - p.y) })
		"circle":  # changes direction often, like a real player
			var a := floorf(Time.get_ticks_msec() / 400.0)
			net.set_input({ x = signf(sin(a * 1.3)), y = signf(cos(a * 1.7)) })
		"walk":
			net.set_input({ x = 1 })
		"odd":
			if not get_meta("sent", false):
				set_meta("sent", true)
				for i in 20:
					net.act("add", i)
				net.act("refuse")
				net.act("place", { at = Vector2(1.5, 2) })
	var drawn := net.render()
	if opts.get("play", "") == "duel":
		_shoot(drawn.players)
	if opts.get("play", "") == "taps":
		_tap(drawn.players[net.me].x)
	for id in drawn.get("players", {}):
		if drawn.players[id].has("x"):
			if last_x.has(id):
				# This runs before the connector does, so it sees the previous frame.
				say("drawn", [id, drawn.players[id].x - last_x[id], last_delta, delta])
			last_x[id] = drawn.players[id].x
	last_delta = delta
	if opts.get("stutter", "0") == "1":
		OS.delay_msec(randi_range(0, 30))
	return false


var shot_at := 0


# Aims exactly at what is on screen, five times a second.
func _shoot(people: Dictionary) -> void:
	var now := Time.get_ticks_msec()
	if now - started < 2000 or now - shot_at < 200:
		return
	for id in people:
		if id != net.me:
			shot_at = now
			net.act("shoot", { at = id, x = people[id].x })


var tapped_at := 0
var tapped_x := 0.0
var rest_until := 0


# Press a direction, time how long until it shows, let go, rest, repeat.
func _tap(x: float) -> void:
	var now := Time.get_ticks_msec()
	if tapped_at == 0 and now > rest_until:
		tapped_at = now
		tapped_x = x
		net.set_input({ x = 1.0 if x < 400 else -1.0 })
	elif tapped_at > 0 and absf(x - tapped_x) > 1.0:
		say("delay", now - tapped_at)
		tapped_at = 0
		rest_until = now + 400
		net.set_input({ x = 0 })


func _toward(d: float) -> float:
	return 0.0 if absf(d) < 6 else signf(d)
