extends Node2D
## Draws one player. It decides nothing: main.gd tells it what to show.

var _color := Color.WHITE
var _is_me := false
var _label := Label.new()


func _ready() -> void:
	_label.position = Vector2(-80, -44)
	_label.size = Vector2(160, 24)
	_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	add_child(_label)


func show_player(p: Dictionary, is_me: bool) -> void:
	position = Vector2(p.x, p.y)
	_label.text = "%s: %d" % [p.name, p.score]
	var color := Color.from_hsv(p.hue / 360.0, 0.65, 0.85)
	if color != _color or is_me != _is_me:
		_color = color
		_is_me = is_me
		queue_redraw()


func _draw() -> void:
	draw_circle(Vector2.ZERO, 16, _color)
	if _is_me:
		draw_arc(Vector2.ZERO, 16, 0, TAU, 40, Color.WHITE, 3, true)
