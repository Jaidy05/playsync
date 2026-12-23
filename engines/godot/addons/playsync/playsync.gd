class_name Playsync
extends Node
## Connects a Godot game to a playsync server.
##
## The rules run on the server. This node sends the player's controls and gives
## you the state to draw. Add it to your scene, call join(), then draw render()
## every frame. See AGENTS.md for how to write the rules.

## You are in the room and the first state has arrived.
signal joined(my_id: String)
## Something in the state changed.
signal changed(state: Dictionary)
## The rules called ctx.emit(name, data). Use it for sounds and effects.
signal event(event_name: String, data: Variant)
## The rules refused one of your actions.
signal rejected(action: String, reason: String)
## You could not join (room full, game already started, ...), or were replaced.
signal failed(message: String)
signal disconnected
signal reconnected

const MAX_ACTIONS := 8
const REFUSED := 4000

# A web export runs in a browser, which can run the rules itself. This turns
# the files the server sent into modules, and offers the same calls as the
# plugin in bin/.
const WEB_CORE := """
window.playsyncRun ??= (() => {
	const IMPORT = /(\\b(?:import|export)\\s*(?:[\\w*{}\\s,$]*?\\bfrom\\s*)?)(["'])(\\.{1,2}\\/[^"']+)\\2/g;
	let api = null, status = 'loading', turn = 0;
	function start(text) {
		const mine = ++turn, { main, files, core } = JSON.parse(text), all = { ...files }, urls = {}, open = new Set();
		api = null;
		status = 'loading';
		for (const name in core) all['playsync/' + name] = core[name];
		const link = name => {
			if (urls[name]) return urls[name];
			if (!Object.hasOwn(all, name)) throw new Error('the rules import "' + name + '", which the server did not send');
			if (open.has(name)) throw new Error('two rules files import each other');
			open.add(name);
			const source = all[name].replace(IMPORT, (_, before, quote, to) => before + quote + link(decodeURIComponent(new URL(to, 'http://x/' + name).pathname.slice(1))) + quote);
			return urls[name] = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
		};
		(async () => {
			const rules = link(main);
			await import(link('playsync/glue.js'));
			if (mine !== turn) return;
			window.playsync.start(JSON.stringify({ main: rules, files: {} }));
			api = window.playsync;
		})().catch(e => { if (mine === turn) status = String(e?.message ?? e); });
		return '';
	}
	return (name, text) => {
		if (name === 'start') return start(text);
		if (!api) return status;
		try { return String(api[name](text) ?? ''); } catch (e) { return '!' + (e?.message ?? e); }
	};
})();
"""
const LETTERS := "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

## Run the rules on this device too, a moment ahead of the server, so controls
## answer at once. Needs the plugin in bin/ and a game that allows prediction.
var instant := true
## Without instant controls: how far behind the server things are drawn, in
## seconds. Higher is smoother on bad connections, lower reacts faster.
@export_range(0.03, 0.5) var smooth_delay := 0.1

## What the server last confirmed. Use it for scores, menus and turns. Never
## change it.
var state: Dictionary:
	get: return _doc.get("s", {}) if _doc is Dictionary else {}
## Everyone in the room: [{ id, name, connected }].
var players: Array:
	get: return _doc.get("p", []) if _doc is Dictionary else []
## Your player id.
var me := ""
## The room code, to share with friends.
var room := ""
## True while connected and in the room.
var connected: bool:
	get: return _ready_to_play
## An invite link. It opens the browser version if there is one, and join()
## accepts it too.
var share_url: String:
	get: return "%s%s?room=%s" % [_share_server, _share_path, room]
## True when controls are answered at once, false when they wait for the server.
var is_instant: bool:
	get: return _core != null
## Facts about the game: name, tickRate, input, actions, maxPlayers.
var info := {}

var _ws: WebSocketPeer
var _leaving: WebSocketPeer  # still saying goodbye
var _server := ""
var _share_server := ""
var _share_path := "/"
var _player_name := ""
var _token := ""
var _active := false
var _opened := false
var _ready_to_play := false
var _was_joined := false
var _retry_at := 0.0
var _tries := 0
var _doc: Variant = null
var _tick := 0.0
var _tick_at := 0.0
var _snapshots: Array[Dictionary] = []
var _view_tick := -1.0
var _acted_tick := 0.0  # what was on screen when the player acted
var _input := {}
var _sent_input: Variant = null
var _outbox: Array = []
var _pending: Array = []
var _next_frame := 1
var _owed := 0.0
var _core: RefCounted = null  # runs the rules here, see core/ in playsync
var _starting := 0.0  # when the core began to load, if it still is
var _held: Array[String] = []  # messages that arrived meanwhile
var _rules_text := ""
var _drawn := {}
var _drawn_frame := -1
var _drawn_at := 0.0


func _init() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS  # pausing must not drop the connection
	process_priority = -1000  # go first, so what you draw is never a frame old


## Join a room. `address` is a server ("http://localhost:3000") or a whole
## invite link. In a web export that the playsync server hosts, leave it empty:
## the page's own address is used. Leave `room_code` empty for a new room, or use "quick" to be
## matched with strangers.
func join(address: String, room_code := "", player_name := "") -> void:
	leave()
	var text := address.strip_edges()
	if text.is_empty() and OS.has_feature("web"):
		text = JavaScriptBridge.eval("location.href", true)
	var parts := text.split("?", true, 1)
	if room_code.is_empty() and parts.size() > 1:
		for pair in parts[1].split("#")[0].split("&"):
			if pair.begins_with("room="):
				room_code = pair.substr(5).uri_decode()
	var host := parts[0].trim_suffix("/")
	if host.begins_with("ws"):
		host = "http" + host.substr(2)
	elif not host.begins_with("http"):
		host = "http://" + host
	var slash := host.find("/", host.find("//") + 2)
	_share_path = host.substr(slash).trim_suffix("/index.html") + "/" if slash > 0 else "/"
	_server = host.substr(0, slash) if slash > 0 else host
	_share_server = _server
	room = room_code if not room_code.is_empty() else new_room_code()
	_player_name = player_name
	_active = true
	_tries = 0
	_open()
	_find_share_address()


## Leave for good. Losing the connection by accident keeps your seat instead.
func leave() -> void:
	if _ws and _ws.get_ready_state() == WebSocketPeer.STATE_OPEN:
		_ws.send_text('{"t":"leave"}')
		_ws.close()
		_leaving = _ws
	_ws = null
	_active = false
	_ready_to_play = false
	_was_joined = false
	_token = ""
	_core = null
	_starting = 0.0
	_held.clear()
	_rules_text = ""
	me = ""
	_doc = null
	_reset_moves()


## Controls that are held down, e.g. set_input({ x = 1, y = 0 }). Call it as
## often as you like; only changes are sent.
func set_input(controls: Dictionary) -> void:
	for key in controls:
		if not info.is_empty() and not info.input.has(key):
			push_error("playsync: no input \"%s\". Your game has: %s" % [key, ", ".join(info.input.keys())])
			continue
		_input[key] = _plain(controls[key])
	if _core:
		_run("input", JSON.stringify(_input, "", false, true))


## A move that happens once, e.g. act("shoot", { angle = 1.5 }). It is
## delivered exactly once, even if the connection drops.
func act(action: String, payload: Variant = null) -> void:
	if not info.is_empty() and not info.actions.has(action):
		push_error("playsync: no action \"%s\". Your game has: %s" % [action, ", ".join(info.actions)])
		return
	if _core and _starting == 0.0:
		_run("act", JSON.stringify([action, _plain(payload)], "", false, true))
	else:
		if _outbox.is_empty():
			_acted_tick = _view_tick
		_outbox.append([action, _plain(payload)])


## The state, with movement smoothed for drawing. Call it every frame and draw
## only this. Empty until you have joined.
func render() -> Dictionary:
	if _snapshots.is_empty():
		return {}
	if _core:
		var drawn := _render_core()
		if not drawn.is_empty():
			return drawn
	var last := _snapshots.size() - 1
	if not info.realtime or (info.smooth.is_empty() and info.smoothAngles.is_empty()):
		return _snapshots[last].state.duplicate(true)
	var i := last
	while i > 0 and _snapshots[i].tick > _view_tick:
		i -= 1
	if i == last:
		return _snapshots[last].state.duplicate(true)
	var a := _snapshots[i]
	var b := _snapshots[i + 1]
	return _mix(a.state, b.state, clampf((_view_tick - a.tick) / (b.tick - a.tick), 0.0, 1.0))


## Keep one child of `parent` for each entry in `things` (such as
## state.players): create new ones, update existing ones, remove missing ones.
## make: func(id) -> Node      draw: func(node, thing, id)
func match_nodes(parent: Node, things: Dictionary, make: Callable, draw: Callable) -> void:
	for child in parent.get_children():
		if child.has_meta("playsync_id") and not things.has(child.get_meta("playsync_id")):
			parent.remove_child(child)
			child.queue_free()
	var by_id := {}
	for child in parent.get_children():
		if child.has_meta("playsync_id"):
			by_id[child.get_meta("playsync_id")] = child
	for id in things:
		var node: Node = by_id.get(id)
		if node == null:
			node = make.call(id)
			node.set_meta("playsync_id", id)
			parent.add_child(node)
		draw.call(node, things[id], id)


static func new_room_code() -> String:
	var code := ""
	for i in 5:
		code += LETTERS[randi() % LETTERS.length()]
	return code


# ---- connection ----

func _exit_tree() -> void:
	leave()
	# Quitting at once would lose the goodbye, and leave a ghost in the room.
	var give_up := Time.get_ticks_msec() + 300
	while _leaving and Time.get_ticks_msec() < give_up:
		_poll_leaving()
		OS.delay_msec(2)


func _poll_leaving() -> void:
	_leaving.poll()
	if _leaving.get_ready_state() == WebSocketPeer.STATE_CLOSED:
		_leaving = null


func _open() -> void:
	_ws = WebSocketPeer.new()
	_ws.inbound_buffer_size = 4 * 1024 * 1024  # the first copy of a big game
	_ws.max_queued_packets = 4096
	if "heartbeat_interval" in _ws:
		_ws.heartbeat_interval = 5.0
	_opened = false
	if _ws.connect_to_url("ws" + _server.substr(4) + "/playsync/socket") != OK:
		_ws = null
		_active = false
		failed.emit("\"%s\" is not a valid address." % _server)


func _process(delta: float) -> void:
	if _leaving:
		_poll_leaving()
	if not _active:
		return
	if _ws == null:
		if _now() >= _retry_at:
			_open()
		return
	_ws.poll()
	match _ws.get_ready_state():
		WebSocketPeer.STATE_OPEN:
			if not _opened:
				_opened = true
				var hello := { t = "join", room = room, name = _player_name, info = true }
				if instant and OS.has_feature("web"):
					hello.rules = "web"
				elif instant and ClassDB.class_exists("PlaysyncCore"):
					hello.rules = true
				if not _token.is_empty():
					hello.token = _token
				_send(hello)
			_read()
		WebSocketPeer.STATE_CLOSED:
			if _ws.get_close_code() == REFUSED:
				_stop(_ws.get_close_reason())
			else:
				_lost()
			return
	if not _ready_to_play:
		return
	_advance_view(delta)
	_owed = minf(_owed + delta * info.tickRate, 5.0)
	while _owed >= 1.0:
		_owed -= 1.0
		_step()


func _read() -> void:
	if _starting > 0.0:
		_check_core()
	while _active and _ws and _ws.get_available_packet_count() > 0:
		var text := _ws.get_packet().get_string_from_utf8()
		if _starting > 0.0:
			_held.append(text)
		else:
			_receive(text)


func _lost() -> void:
	_ws = null
	if _starting > 0.0:  # dropped while loading: begin again next time
		_starting = 0.0
		_core = null
		_held.clear()
	_retry_at = _now() + minf(5.0, 0.25 * pow(2, _tries)) * randf_range(0.7, 1.3)
	_tries += 1
	if _ready_to_play:
		_ready_to_play = false
		disconnected.emit()


func _stop(message: String) -> void:
	_active = false
	_ready_to_play = false
	_ws.close()
	failed.emit(message)


func _receive(text: String) -> void:
	var m: Variant = JSON.parse_string(text)
	if not m is Dictionary:
		return
	match m.t:
		"no": _stop(m.message)
		"bye": _stop("You joined from somewhere else.")
		"hi":
			if not m.has("game"):
				_stop("This server runs an older playsync. Update it to use Godot.")
				return
			if not m.resumed:
				_pending.clear()
				_next_frame = 1
			me = m.you
			room = m.room
			_token = m.token
			info = m.game
			_doc = null
			_snapshots.clear()
			_view_tick = -1.0
			_sent_input = null
			for key in _input.keys():
				if not info.input.has(key):
					_input.erase(key)
			# Anything the old connection lost is sent again; the server drops repeats.
			for frame in _pending:
				if frame.n > m.received:
					_send(frame)
			_start_core(m, text)
		"s":
			if _core:
				_run_and_send("receive", text)
			_update(m)


func _update(m: Dictionary) -> void:
	if _doc == null and (not m.has("d") or m.d[0] != 0):
		return
	if m.has("d"):
		_doc = _patch(_doc, m.d)
	while not _pending.is_empty() and _pending[0].n <= m.a:
		_pending.pop_front()
	# Silence means nothing changed, so hold still until just before this one.
	var every := maxf(1.0, roundf(info.tickRate / 30.0))
	if not _snapshots.is_empty() and m.k - _tick > every:
		_snapshots.append({ tick = m.k - every, state = _snapshots[-1].state })
		# Skip the quiet time, or controls would feel slow until we caught up.
		if _view_tick >= _tick:
			_view_tick = maxf(_view_tick, m.k - maxf(every, smooth_delay * info.tickRate))
	if not _snapshots.is_empty() and _snapshots[-1].tick >= m.k:
		_snapshots.pop_back()
	_snapshots.append({ tick = m.k, state = _doc.s.duplicate(true) })
	while _snapshots.size() > 40:
		_snapshots.pop_front()
	_tick = m.k
	_tick_at = _now()
	if _view_tick < 0:
		_view_tick = m.k
	if not _ready_to_play:
		_ready_to_play = true
		_tries = 0
		if _was_joined:
			reconnected.emit()
		else:
			_was_joined = true
			joined.emit(me)
	changed.emit(state)
	for e in m.get("e", []):
		if e[0] == "$reject":
			rejected.emit(e[1].action, e[1].reason)
		else:
			event.emit(e[0], e[1])


# ---- sending ----

func _step() -> void:
	if _core:
		_next_frame += 1
		_run_and_send("step", "")
		return
	var actions := _outbox.slice(0, MAX_ACTIONS)
	var input_changed: bool = _sent_input == null or _input != _sent_input
	# Silence means "still holding the same controls". Shooters also need to
	# tell the server which moment is on screen, so it can judge hits by it.
	if actions.is_empty() and not input_changed and not info.lagCompensation:
		return
	_outbox = _outbox.slice(MAX_ACTIONS)
	var frame := { t = "f", n = _next_frame }
	_next_frame += 1
	if input_changed or not _pending.is_empty():
		frame.i = _input.duplicate()
	if not actions.is_empty():
		frame.a = actions
	if info.lagCompensation:
		frame.v = snappedf(_view_tick if actions.is_empty() else _acted_tick, 0.01)
	_sent_input = _input.duplicate()
	_pending.append(frame)
	_send(frame)


func _send(message: Dictionary) -> void:
	_ws.send_text(JSON.stringify(message, "", false, true))


func _reset_moves() -> void:
	_pending.clear()
	_outbox.clear()
	_snapshots.clear()
	_input = {}
	_sent_input = null
	_next_frame = 1
	_view_tick = -1.0


# ---- instant controls ----

# Runs the same rules and the same prediction code as the browser version.
func _start_core(hello: Dictionary, text: String) -> void:
	if not hello.has("rules") or not hello.rules is Dictionary:
		_core = null
		return
	var rules := JSON.stringify(hello.rules)
	if _core and rules == _rules_text:
		_run_and_send("receive", text)  # it still knows which moves were not confirmed
		return
	_rules_text = rules
	_core = WebCore.new() if OS.has_feature("web") else ClassDB.instantiate("PlaysyncCore")
	_core.call("run", "start", rules)
	_starting = _now()
	_held = [text]
	_check_core()


# The plugin is ready at once. A browser takes a moment to load the rules, and
# what the server says until then has to wait.
func _check_core() -> void:
	var status: String = _core.call("run", "status", "")
	if status == "loading" and _now() - _starting < 10.0:
		return
	_starting = 0.0
	var waiting := _held
	_held = []
	if status == "ready":
		_core_ready(waiting[0])
	else:
		_stop_core(status)
	for text in waiting.slice(1):
		_receive(text)


func _core_ready(hello: String) -> void:
	_run_and_send("receive", hello)
	# Moves made before now, and controls already held.
	if not _input.is_empty():
		_run("input", JSON.stringify(_input, "", false, true))
	for move in _outbox:
		_run("act", JSON.stringify(move, "", false, true))
	_outbox.clear()
	_pending.clear()


func _run(function: String, argument: String) -> String:
	if _core == null or _starting > 0.0:
		return ""
	var result: String = _core.call("run", function, argument)
	if result.begins_with("!"):
		_stop_core(result.substr(1))
		return ""
	return result


func _run_and_send(function: String, argument: String) -> void:
	var result := _run(function, argument)
	if result.length() > 2:
		for message in JSON.parse_string(result):
			_ws.send_text(message)


class WebCore extends RefCounted:
	var _window: JavaScriptObject

	func _init() -> void:
		JavaScriptBridge.eval(WEB_CORE, true)
		_window = JavaScriptBridge.get_interface("window")

	func run(function: String, argument: String) -> String:
		return str(_window.playsyncRun(function, argument))


# The game goes on, only with a small delay on the controls.
func _stop_core(why: String) -> void:
	_core = null
	_starting = 0.0
	_sent_input = null
	push_warning("playsync: instant controls are off, because the rules failed on this device: " + why)


func _render_core() -> Dictionary:
	var frame := Engine.get_process_frames()
	if frame != _drawn_frame:
		var now := _now()
		var text := _run("render", "[%f,%f]" % [clampf(_owed, 0.0, 1.0), minf(0.1, now - _drawn_at)])
		var drawn: Variant = JSON.parse_string(text) if not text.is_empty() else null
		_drawn = drawn if drawn is Dictionary else {}
		_drawn_frame = frame
		_drawn_at = now
	return _drawn


# ---- smoothing ----

func _advance_view(delta: float) -> void:
	var rate: float = info.tickRate
	var target: float = _tick + (_now() - _tick_at) * rate - smooth_delay * rate
	_view_tick += delta * rate
	var off := target - _view_tick
	if absf(off) > rate * 0.5:
		_view_tick = target
	else:
		_view_tick += off * minf(1.0, delta * 3.0)
	_view_tick = minf(_view_tick, _tick)


func _mix(was: Variant, now: Variant, t: float) -> Variant:
	if now is Dictionary:
		var out := {}
		for key in now:
			var v: Variant = now[key]
			var w: Variant = was.get(key) if was is Dictionary else null
			if v is Dictionary or v is Array:
				out[key] = _mix(w, v, t)
			elif _is_number(v) and _is_number(w) and info.smoothAngles.has(key):
				out[key] = lerp_angle(w, v, t)
			elif _is_number(v) and _is_number(w) and info.smooth.has(key):
				out[key] = lerpf(w, v, t)
			else:
				out[key] = v
		return out
	if now is Array:
		var by_id := {}
		if was is Array:
			for w in was:
				if w is Dictionary and w.has("id"):
					by_id[w.id] = w
		var out := []
		for i in now.size():
			var v: Variant = now[i]
			if v is Dictionary and v.has("id"):
				out.append(_mix(by_id.get(v.id), v, t))
			else:
				out.append(_mix(was[i] if was is Array and i < was.size() else null, v, t))
		return out
	return now


static func _is_number(v: Variant) -> bool:
	return v is float or v is int


# ---- data ----

# Patch format: [0, value] = replace, [1, {key: patch}, [removed]] = object,
# [2, length, {index: patch}] = list.
static func _patch(a: Variant, p: Variant) -> Variant:
	if p == null:
		return a
	match int(p[0]):
		0:
			return p[1]
		2:
			a.resize(int(p[1]))
			for i in p[2]:
				a[int(i)] = _patch(a[int(i)], p[2][i])
		_:
			for key in p[1]:
				a[key] = _patch(a.get(key), p[1][key])
			if p.size() > 2:
				for key in p[2]:
					a.erase(key)
	return a


# Godot's own types do not survive the trip to the server, so make them plain.
static func _plain(v: Variant) -> Variant:
	if v is Vector2 or v is Vector2i:
		return { x = v.x, y = v.y }
	if v is Vector3 or v is Vector3i:
		return { x = v.x, y = v.y, z = v.z }
	if v is StringName or v is NodePath:
		return str(v)
	if v is Dictionary:
		var out := {}
		for key in v:
			out[str(key)] = _plain(v[key])
		return out
	if v is Array:
		return v.map(func(x: Variant) -> Variant: return _plain(x))
	return v


static func _now() -> float:
	return Time.get_ticks_usec() / 1e6


# While testing, "localhost" means something else on a friend's device, so ask
# the server for this computer's address on the network, or its public link.
func _find_share_address() -> void:
	if not is_inside_tree() or not (_server.contains("//localhost") or _server.contains("//127.")):
		return
	var asked := _server
	var request := HTTPRequest.new()
	request.timeout = 5.0
	add_child(request)
	request.request_completed.connect(func(result: int, code: int, _headers: PackedStringArray, body: PackedByteArray) -> void:
		request.queue_free()
		if result != HTTPRequest.RESULT_SUCCESS or code != 200 or asked != _server:
			return
		var answer: Variant = JSON.parse_string(body.get_string_from_utf8())
		if not answer is Dictionary:
			return
		if answer.get("url"):
			_share_server = answer.url
		elif answer.get("address"):
			_share_server = "http://%s:%s" % [answer.address, asked.get_slice(":", 2)])
	if request.request(_server + "/playsync/local") != OK:
		request.queue_free()
