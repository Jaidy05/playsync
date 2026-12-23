// Newer Unity versions warn about static fields, which outlive a play session
// in the editor. Ours never change, so that is fine.
#pragma warning disable UAL0010, UAL0013
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Playsync
{
    /// <summary>
    /// The connection to a playsync server, without anything from Unity. In a
    /// scene, use the PlaysyncNet component, which wraps this.
    /// </summary>
    public sealed class Client : IDisposable
    {
        private const int MaxActions = 8;
        private const int Refused = 4000;
        private const string Letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
        private static readonly Random Dice = new Random();
        private static readonly Stopwatch Clock = Stopwatch.StartNew();

        private sealed class Snapshot { public double Tick; public JObject State; }

        /// <summary>You are in the room and the first state has arrived. Gives your player id.</summary>
        public event Action<string> Joined;
        /// <summary>Something in the state changed.</summary>
        public event Action<JObject> Changed;
        /// <summary>The rules called ctx.emit(name, data). Use it for sounds and effects.</summary>
        public event Action<string, JToken> Event;
        /// <summary>The rules refused one of your actions: its name, and why.</summary>
        public event Action<string, string> Rejected;
        /// <summary>You could not join (room full, game already started, ...), or were replaced.</summary>
        public event Action<string> Failed;
        public event Action Disconnected;
        public event Action Reconnected;
        /// <summary>Something worth telling the developer.</summary>
        public event Action<string> Warning;

        /// <summary>Run the rules on this device too, a moment ahead of the server, so controls answer at once.</summary>
        public bool Instant = true;
        /// <summary>Without instant controls: how far behind the server things are drawn, in seconds.</summary>
        public double SmoothDelay = 0.1;

        /// <summary>What the server last confirmed, or null. Use it for scores, menus and turns. Never change it.</summary>
        public JObject State => _doc?["s"] as JObject;
        /// <summary>Everyone in the room: [{ id, name, connected }].</summary>
        public JArray Players => _doc?["p"] as JArray ?? new JArray();
        public string Me { get; private set; } = "";
        /// <summary>The room code, to share with friends.</summary>
        public string Room { get; private set; } = "";
        public bool Connected { get; private set; }
        /// <summary>True when controls are answered at once, false when they wait for the server.</summary>
        public bool IsInstant => _core != null && _starting == 0;
        /// <summary>Facts about the game: name, tickRate, input, actions, maxPlayers.</summary>
        public JObject Info { get; private set; }
        /// <summary>An invite link. Join() accepts it, and it opens the browser version if there is one.</summary>
        public string ShareUrl => $"{_shareServer}{_path}?room={Room}";
        public double Tick => _tick;

        private Socket _socket;
        private Core _core;
        private string _server = "", _shareServer = "", _path = "/", _name = "", _token, _rulesText;
        private bool _active, _wasJoined;
        private double _retryAt, _tick, _tickAt, _viewTick = -1, _actedTick, _owed, _drawnAt;
        private int _tries;
        private double _starting; // when the core began to load, if it still is
        private List<string> _held = new List<string>(); // messages that arrived meanwhile
        private long _nextFrame = 1;
        private JObject _doc, _input = new JObject(), _sentInput;
        private double _rate = 30;
        private bool _lagCompensation, _realtime;
        private HashSet<string> _smooth = new HashSet<string>(), _angles = new HashSet<string>();
        private readonly List<Snapshot> _snapshots = new List<Snapshot>();
        private readonly List<JArray> _outbox = new List<JArray>();
        private readonly List<JObject> _pending = new List<JObject>();

        private static double Now => Clock.Elapsed.TotalSeconds;

        /// <summary>
        /// Join a room. The address is a server ("http://localhost:3000") or a
        /// whole invite link. Without a room code you get a new room; "quick"
        /// matches you with strangers.
        /// </summary>
        public void Join(string address, string room = "", string playerName = "")
        {
            Leave();
            var text = address.Trim();
#if UNITY_WEBGL && !UNITY_EDITOR
            var page = FromPage(ref text, ref room);
#endif
            if (text.StartsWith("ws")) text = "http" + text.Substring(2);
            else if (!text.StartsWith("http")) text = "http://" + text;
            if (!Uri.TryCreate(text, UriKind.Absolute, out var link)) { Failed?.Invoke($"\"{address}\" is not a valid address."); return; }
            if (string.IsNullOrEmpty(room))
                foreach (var pair in link.Query.TrimStart('?').Split('&'))
                    if (pair.StartsWith("room=")) room = Uri.UnescapeDataString(pair.Substring(5));
            _server = link.GetLeftPart(UriPartial.Authority);
            _shareServer = _server;
            _path = link.AbsolutePath;
            if (_path.EndsWith("/index.html")) _path = _path.Substring(0, _path.Length - 10);
            Room = string.IsNullOrEmpty(room) ? NewRoomCode() : room;
            _name = playerName ?? "";
            _active = true;
            _tries = 0;
#if UNITY_WEBGL && !UNITY_EDITOR
            _isPage = page;
            _token = Browser.Call("seat", Room.ToUpperInvariant());
            if (_token == "") _token = null;
#endif
            Open();
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        private bool _isPage; // the page's own address is the invite link

        // A web build that the playsync server hosts joins that server, and the
        // room in the page's own link. "localhost" is only the setting for testing
        // in the editor, unless Unity's Build And Run made the page, at "/".
        private static bool FromPage(ref string address, ref string room)
        {
            var page = new Uri(Browser.Call("page"));
            var hosted = !page.IsLoopback || page.AbsolutePath != "/";
            var use = address == "" || hosted && address.Contains("//localhost") || hosted && address.Contains("//127.");
            if (!use) return false;
            if (string.IsNullOrEmpty(room) && address.Contains("room=")) room = Uri.UnescapeDataString(address.Substring(address.IndexOf("room=") + 5).Split('&')[0]);
            address = page.AbsoluteUri;
            return true;
        }
#endif

        /// <summary>Leave for good. Losing the connection by accident keeps your seat instead.</summary>
        public void Leave()
        {
            if (_socket != null)
            {
#if UNITY_WEBGL && !UNITY_EDITOR
                Browser.Call("left", Room);
#endif
                _socket.Send("{\"t\":\"leave\"}");
                _socket.Close();
            }
            _socket = null;
            _active = Connected = _wasJoined = false;
            _token = _rulesText = null;
            StopCore();
            Me = "";
            _doc = null;
            _pending.Clear();
            _outbox.Clear();
            _snapshots.Clear();
            _input = new JObject();
            _sentInput = null;
            _nextFrame = 1;
            _viewTick = -1;
        }

        /// <summary>Leaves, and waits a moment so the server hears it. For when the game quits.</summary>
        public void Dispose()
        {
            var socket = _socket;
            Leave();
            socket?.WaitUntilClosed(300);
        }

        /// <summary>Controls that are held, e.g. SetInput(new { x = 1f, y = 0f }). Call it as often as you like.</summary>
        public void SetInput(object controls)
        {
            foreach (var p in ToJson(controls).Children<JProperty>())
            {
                if (Info != null && Info["input"][p.Name] == null) { Warning?.Invoke($"no input \"{p.Name}\". Your game has: {string.Join(", ", ((JObject)Info["input"]).Properties().Select(x => x.Name))}"); continue; }
                _input[p.Name] = p.Value;
            }
            if (IsInstant) Run("input", Write(_input));
        }

        /// <summary>A move that happens once, e.g. Act("shoot", new { angle = 1.5f }). Delivered exactly once.</summary>
        public void Act(string action, object payload = null)
        {
            if (Info != null && !Info["actions"].Any(a => (string)a == action)) { Warning?.Invoke($"no action \"{action}\". Your game has: {string.Join(", ", Info["actions"])}"); return; }
            var move = new JArray(action, payload == null ? JValue.CreateNull() : ToJson(payload));
            if (IsInstant) { Run("act", Write(move)); return; }
            if (_outbox.Count == 0) _actedTick = _viewTick;
            _outbox.Add(move);
        }

        /// <summary>
        /// The state with smooth movement, or null before you joined. Call it once
        /// per frame: first Update, then SetInput and Act, then this. In that
        /// order, controls already count in the same frame.
        /// </summary>
        public JObject Render()
        {
            Steps();
            if (_snapshots.Count == 0) return null;
            if (IsInstant)
            {
                var now = Now;
                var text = Run("render", Write(new JArray(Math.Min(1, _owed), Math.Min(0.1, now - _drawnAt))));
                _drawnAt = now;
                if (!string.IsNullOrEmpty(text) && Read(text) is JObject drawn) return drawn;
            }
            var last = _snapshots.Count - 1;
            if (!_realtime || (_smooth.Count == 0 && _angles.Count == 0)) return (JObject)_snapshots[last].State.DeepClone();
            var i = last;
            while (i > 0 && _snapshots[i].Tick > _viewTick) i--;
            if (i == last) return (JObject)_snapshots[last].State.DeepClone();
            Snapshot a = _snapshots[i], b = _snapshots[i + 1];
            return (JObject)Mix(a.State, b.State, Math.Max(0, Math.Min(1, (_viewTick - a.Tick) / (b.Tick - a.Tick))));
        }

        public static string NewRoomCode() => new string(Enumerable.Range(0, 5).Select(_ => Letters[Dice.Next(Letters.Length)]).ToArray());

        // ---- connection ----

        private void Open()
        {
            var hello = new JObject { ["t"] = "join", ["room"] = Room, ["name"] = _name, ["info"] = true };
            if (_token != null) hello["token"] = _token;
            if (Instant)
            {
                var core = _core ?? Core.TryCreate(); // only ask for the rules if they can run here
                if (core != null) hello["rules"] = Core.Wants;
                if (core != _core) core?.Dispose();
            }
            _socket = new Socket(new Uri("ws" + _server.Substring(4) + "/playsync/socket"), Write(hello));
        }

        /// <summary>Call once per frame with the seconds since the last one.</summary>
        public void Update(double delta)
        {
            if (!_active) return;
            Steps(); // what the last frame left, if it did not draw
            if (_socket == null)
            {
                if (Now >= _retryAt) Open();
                return;
            }
            if (_starting > 0) CheckCore();
            while (_active && _socket != null && _socket.TryRead(out var text))
            {
                if (_starting > 0) _held.Add(text); else Receive(text);
            }
            if (!_active || _socket == null) return;
            if (_socket.IsOver)
            {
                if (_socket.CloseCode == Refused) Stop(_socket.CloseReason); else Lost();
                return;
            }
            if (!Connected) return;
            AdvanceView(delta);
            _owed = Math.Min(_owed + delta * _rate, 5);
        }

        private void Steps()
        {
            while (_owed >= 1 && Connected && _socket != null) { _owed -= 1; Step(); }
        }

        private void Lost()
        {
            _socket = null;
            if (_starting > 0) StopCore(); // dropped while loading: begin again next time
            _retryAt = Now + Math.Min(5, 0.25 * Math.Pow(2, _tries++)) * (0.7 + Dice.NextDouble() * 0.6);
            if (!Connected) return;
            Connected = false;
            Disconnected?.Invoke();
        }

        private void Stop(string why)
        {
            _active = Connected = false;
            _socket?.Close();
            _socket = null;
            Failed?.Invoke(why);
        }

        private void Receive(string text)
        {
            if (!(Read(text) is JObject m)) return;
            switch ((string)m["t"])
            {
                case "no": Stop((string)m["message"]); break;
                case "bye": Stop("You joined from somewhere else."); break;
                case "hi": Welcome(m, text); break;
                case "s":
                    if (IsInstant) RunAndSend("receive", text);
                    Apply(m);
                    break;
            }
        }

        private void Welcome(JObject m, string text)
        {
            if (!(m["game"] is JObject game)) { Stop("This server runs an older playsync. Update it to use Unity."); return; }
            if (!(bool)m["resumed"]) { _pending.Clear(); _nextFrame = 1; }
            Me = (string)m["you"];
            Room = (string)m["room"];
            _token = (string)m["token"];
            Info = game;
#if UNITY_WEBGL && !UNITY_EDITOR
            Browser.Call("joined", Write(new JArray(Room, _token, _isPage)));
#endif
            // "localhost" means something else on a friend's device.
            if (m["share"] != null && new Uri(_server).IsLoopback) _shareServer = (string)m["share"];
            _rate = (double)game["tickRate"];
            _realtime = (bool)game["realtime"];
            _lagCompensation = (bool)game["lagCompensation"];
            _smooth = new HashSet<string>(game["smooth"].Select(x => (string)x));
            _angles = new HashSet<string>(game["smoothAngles"].Select(x => (string)x));
            _doc = null;
            _snapshots.Clear();
            _viewTick = -1;
            _sentInput = null;
            foreach (var p in _input.Properties().ToList()) if (game["input"][p.Name] == null) p.Remove();
            // Anything the old connection lost is sent again; the server drops repeats.
            foreach (var frame in _pending) if ((long)frame["n"] > (long)m["received"]) _socket.Send(Write(frame));
            StartCore(m["rules"] as JObject, text);
        }

        private void Apply(JObject m)
        {
            var d = m["d"];
            if (_doc == null && (d == null || (int)d[0] != 0)) return;
            if (d != null) _doc = (JObject)Patch(_doc, d);
            var acked = (long)m["a"];
            while (_pending.Count > 0 && (long)_pending[0]["n"] <= acked) _pending.RemoveAt(0);
            // Silence means nothing changed, so hold still until just before this one.
            var tick = (double)m["k"];
            var every = Math.Max(1, Math.Round(_rate / 30));
            if (_snapshots.Count > 0 && tick - _tick > every)
            {
                _snapshots.Add(new Snapshot { Tick = tick - every, State = _snapshots[_snapshots.Count - 1].State });
                // Skip the quiet time, or controls would feel slow until we caught up.
                if (_viewTick >= _tick) _viewTick = Math.Max(_viewTick, tick - Math.Max(every, SmoothDelay * _rate));
            }
            if (_snapshots.Count > 0 && _snapshots[_snapshots.Count - 1].Tick >= tick) _snapshots.RemoveAt(_snapshots.Count - 1);
            _snapshots.Add(new Snapshot { Tick = tick, State = (JObject)State.DeepClone() });
            if (_snapshots.Count > 40) _snapshots.RemoveRange(0, _snapshots.Count - 40);
            _tick = tick;
            _tickAt = Now;
            if (_viewTick < 0) _viewTick = tick;
            if (!Connected)
            {
                Connected = true;
                _tries = 0;
                if (_wasJoined) Reconnected?.Invoke();
                else { _wasJoined = true; Joined?.Invoke(Me); }
            }
            Changed?.Invoke(State);
            if (!(m["e"] is JArray events)) return;
            foreach (var e in events)
            {
                if ((string)e[0] == "$reject") Rejected?.Invoke((string)e[1]["action"], (string)e[1]["reason"]);
                else Event?.Invoke((string)e[0], e[1]);
            }
        }

        // ---- sending ----

        private void Step()
        {
            if (IsInstant) { _nextFrame++; RunAndSend("step", ""); return; }
            var count = Math.Min(MaxActions, _outbox.Count);
            var inputChanged = _sentInput == null || !JToken.DeepEquals(_input, _sentInput);
            // Silence means "still holding the same controls". Shooters also need to
            // tell the server which moment is on screen, so it can judge hits by it.
            if (count == 0 && !inputChanged && !_lagCompensation) return;
            var frame = new JObject { ["t"] = "f", ["n"] = _nextFrame++ };
            if (inputChanged || _pending.Count > 0) frame["i"] = _input.DeepClone();
            if (count > 0) frame["a"] = new JArray(_outbox.Take(count));
            if (_lagCompensation) frame["v"] = Math.Round(count == 0 ? _viewTick : _actedTick, 2);
            _outbox.RemoveRange(0, count);
            _sentInput = (JObject)_input.DeepClone();
            _pending.Add(frame);
            _socket.Send(Write(frame));
        }

        // ---- instant controls ----

        private void StartCore(JObject rules, string hello)
        {
            if (rules == null) { StopCore(); return; }
            var text = Write(rules);
            if (_core != null && text == _rulesText) { RunAndSend("receive", hello); return; } // it still knows which moves were not confirmed
            StopCore();
            _rulesText = text;
            _core = Core.TryCreate();
            if (_core == null) return;
            _core.Call("start", text);
            _starting = Now;
            _held = new List<string> { hello };
            CheckCore();
        }

        // The plugin is ready at once. A browser takes a moment to load the rules,
        // and what the server says until then has to wait.
        private void CheckCore()
        {
            var status = _core.Call("status", "");
            if (status == "loading" && Now - _starting < 10) return;
            _starting = 0;
            var waiting = _held;
            _held = new List<string>();
            if (status == "ready") CoreReady(waiting[0]); else CoreFailed(status);
            foreach (var text in waiting.Skip(1)) if (_active) Receive(text);
        }

        private void CoreReady(string hello)
        {
            RunAndSend("receive", hello);
            // Moves made before now, and controls already held.
            Run("input", Write(_input));
            foreach (var move in _outbox) Run("act", Write(move));
            _outbox.Clear();
            _pending.Clear();
        }

        private string Run(string function, string argument)
        {
            if (_core == null) return "";
            var result = _core.Call(function, argument);
            if (!result.StartsWith("!", StringComparison.Ordinal)) return result;
            CoreFailed(result.Substring(1));
            return "";
        }

        private void RunAndSend(string function, string argument)
        {
            var result = Run(function, argument);
            if (result.Length > 2) foreach (var message in (JArray)Read(result)) _socket.Send((string)message);
        }

        // The game goes on, only with a small delay on the controls.
        private void CoreFailed(string why)
        {
            StopCore();
            _sentInput = null;
            Warning?.Invoke("instant controls are off, because the rules failed on this device: " + why);
        }

        private void StopCore()
        {
            _core?.Dispose();
            _core = null;
            _starting = 0;
        }

        // ---- smoothing ----

        private void AdvanceView(double delta)
        {
            var target = _tick + (Now - _tickAt) * _rate - SmoothDelay * _rate;
            _viewTick += delta * _rate;
            var off = target - _viewTick;
            if (Math.Abs(off) > _rate * 0.5) _viewTick = target; else _viewTick += off * Math.Min(1, delta * 3);
            _viewTick = Math.Min(_viewTick, _tick);
        }

        private static bool IsNumber(JToken t) => t != null && (t.Type == JTokenType.Float || t.Type == JTokenType.Integer);

        private JToken Mix(JToken was, JToken now, double t)
        {
            if (now is JObject o)
            {
                var result = new JObject();
                var before = was as JObject;
                foreach (var p in o.Properties())
                {
                    var w = before?[p.Name];
                    if (p.Value is JContainer) result[p.Name] = Mix(w, p.Value, t);
                    else if (IsNumber(p.Value) && IsNumber(w) && (_angles.Contains(p.Name) || _smooth.Contains(p.Name)))
                    {
                        double a = (double)w, d = (double)p.Value - a;
                        if (_angles.Contains(p.Name)) d -= Math.PI * 2 * Math.Round(d / (Math.PI * 2));
                        result[p.Name] = a + d * t;
                    }
                    else result[p.Name] = p.Value.DeepClone();
                }
                return result;
            }
            if (now is JArray list)
            {
                var before = was as JArray;
                var result = new JArray();
                for (var i = 0; i < list.Count; i++)
                {
                    var id = (list[i] as JObject)?["id"];
                    var w = id != null ? before?.FirstOrDefault(x => x is JObject && JToken.DeepEquals(x["id"], id)) : before != null && i < before.Count ? before[i] : null;
                    result.Add(Mix(w, list[i], t));
                }
                return result;
            }
            return now.DeepClone();
        }

        // ---- data ----

        // Patch format: [0, value] = replace, [1, {key: patch}, [removed]] = object,
        // [2, length, {index: patch}] = list.
        private static JToken Patch(JToken a, JToken p)
        {
            if (p == null || p.Type == JTokenType.Null) return a;
            switch ((int)p[0])
            {
                case 0: return p[1].DeepClone();
                case 2:
                    var list = (JArray)a;
                    var length = (int)p[1];
                    while (list.Count > length) list.RemoveAt(list.Count - 1);
                    while (list.Count < length) list.Add(JValue.CreateNull());
                    foreach (var change in ((JObject)p[2]).Properties())
                    {
                        var i = int.Parse(change.Name);
                        var changed = Patch(list[i], change.Value);
                        if (!ReferenceEquals(changed, list[i])) list[i] = changed;
                    }
                    return list;
                default:
                    var o = (JObject)a;
                    foreach (var change in ((JObject)p[1]).Properties())
                    {
                        var old = o[change.Name];
                        var changed = Patch(old, change.Value);
                        if (!ReferenceEquals(changed, old)) o[change.Name] = changed;
                    }
                    if (((JArray)p).Count > 2) foreach (var key in p[2]) o.Remove((string)key);
                    return o;
            }
        }

        /// <summary>How to send types that are not plain data. Unity's vectors are already covered.</summary>
        public static IList<JsonConverter> Converters => Serializer.Converters;

        private static readonly JsonSerializer Serializer = JsonSerializer.Create(new JsonSerializerSettings { ReferenceLoopHandling = ReferenceLoopHandling.Ignore });

        private static JToken ToJson(object value) => value as JToken ?? JToken.FromObject(value, Serializer);

        // Text that looks like a date must stay text.
        internal static JToken Read(string text)
        {
            using (var reader = new JsonTextReader(new StringReader(text)) { DateParseHandling = DateParseHandling.None, MaxDepth = null })
                return JToken.ReadFrom(reader);
        }

        private static string Write(JToken value) => value.ToString(Formatting.None);
    }
}
