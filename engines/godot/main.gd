extends Node2D
## Coin Dash, drawn by Godot. The rules are in server/public/game.js and run on the
## server. This script only sends controls and draws what comes back.

const PlayerScript := preload("res://player.gd")
const PlaysyncScript := preload("res://addons/playsync/playsync.gd")

## Where the playsync server runs. Change this when you put the game online.
@export var server := "http://localhost:3000"

var net := PlaysyncScript.new()

@onready var status: Label = $Bar/Status
@onready var code: LineEdit = $Bar/Code


func _ready() -> void:
	RenderingServer.set_default_clear_color(Color("27231c"))
	add_child(net)
	net.joined.connect(func(_me: String) -> void: status.text = "Room %s" % net.room)
	net.disconnected.connect(func() -> void: status.text = "Connection lost. Trying again...")
	net.reconnected.connect(func() -> void: status.text = "Room %s" % net.room)
	net.failed.connect(func(message: String) -> void: status.text = message)
	net.event.connect(_on_event)
	$Field/Coin.draw.connect(func() -> void: $Field/Coin.draw_circle(Vector2.ZERO, 12, Color("e0a100")))
	$Bar/Join.pressed.connect(func() -> void: _join(code.text))
	code.text_submitted.connect(_join)
	$Bar/Invite.pressed.connect(func() -> void:
		DisplayServer.clipboard_set(net.share_url)
		status.text = "Room %s: link copied" % net.room)

	# Run with: godot -- --server=http://... --room=ABCDE --name=Ada
	var options := {}
	for arg in OS.get_cmdline_user_args():
		var parts := arg.trim_prefix("--").split("=", true, 1)
		options[parts[0]] = parts[1] if parts.size() > 1 else ""
	server = options.get("server", server)
	if OS.has_feature("web"):
		server = ""  # the server that hosts this page
	net.join(server, options.get("room", ""), options.get("name", ""))


func _join(text: String) -> void:
	text = text.strip_edges()
	if text.is_empty():
		return
	code.text = ""
	code.release_focus()
	status.text = "Connecting..."
	if text.contains("/"):
		net.join(text)
	else:
		net.join(server, text)


func _process(_delta: float) -> void:
	var move := Vector2.ZERO
	if not code.has_focus():
		move.x = float(_down(KEY_D, KEY_RIGHT)) - float(_down(KEY_A, KEY_LEFT))
		move.y = float(_down(KEY_S, KEY_DOWN)) - float(_down(KEY_W, KEY_UP))
	net.set_input({ x = move.x, y = move.y })

	var state := net.render()
	$Field/Coin.visible = not state.is_empty()
	if state.is_empty():
		return
	$Field/Coin.position = Vector2(state.coin.x, state.coin.y)
	net.match_nodes($Field/Players, state.players,
		func(_id: String) -> Node: return PlayerScript.new(),
		func(node: Node, p: Dictionary, id: String) -> void: node.show_player(p, id == net.me))


func _down(key: Key, other: Key) -> bool:
	return Input.is_physical_key_pressed(key) or Input.is_physical_key_pressed(other)


func _on_event(event_name: String, data: Variant) -> void:
	if event_name == "coin" and data.by == net.me:
		var tween := create_tween()
		tween.tween_property($Field/Coin, "scale", Vector2(1.8, 1.8), 0.08)
		tween.tween_property($Field/Coin, "scale", Vector2.ONE, 0.15)
