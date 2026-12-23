# The Godot player for test/godot-web.test.js: runs inside a real web export.
extends Node

var net := Playsync.new()
var tapped_at := 0
var tapped_x := 0.0
var rest_until := 0
var delays: Array[int] = []


func _ready() -> void:
	add_child(net)
	net.instant = not str(JavaScriptBridge.eval("location.search", true)).contains("instant=0")
	net.joined.connect(func(me: String) -> void: print("@joined ", me, " ", net.room, " ", net.share_url))
	net.failed.connect(func(message: String) -> void: print("@failed ", message))
	net.join("", "", "Web")


func _process(_delta: float) -> void:
	var state := net.render()
	if state.is_empty() or delays.size() >= 8:
		return
	var x: float = state.players[net.me].x
	var now := Time.get_ticks_msec()
	if tapped_at == 0 and now > rest_until:
		tapped_at = now
		tapped_x = x
		net.set_input({ x = 1.0 if x < 400 else -1.0 })
	elif tapped_at > 0 and absf(x - tapped_x) > 1.0:
		delays.append(now - tapped_at)
		tapped_at = 0
		rest_until = now + 800  # without instant controls it stops late too
		net.set_input({ x = 0 })
		if delays.size() == 8:
			delays.sort()
			print("@done ", JSON.stringify({ instant = net.is_instant, delay = delays[4], all = delays, fps = Engine.get_frames_per_second() }))
