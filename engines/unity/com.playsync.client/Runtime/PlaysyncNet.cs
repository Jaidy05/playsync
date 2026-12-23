using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace Playsync
{
    /// <summary>
    /// Connects a Unity game to a playsync server. The rules run on the server.
    /// This component sends the player's controls and gives you the state to
    /// draw. Add it to a GameObject and call Join(), or tick Join On Start.
    /// </summary>
    [DefaultExecutionOrder(-1000)] // go first, so what you draw is never a frame old
    [AddComponentMenu("Playsync/Playsync Net")]
    public class PlaysyncNet : MonoBehaviour
    {
        [Tooltip("Where the playsync server runs. Change it when you put the game online.")]
        public string server = "http://localhost:3000";
        [Tooltip("Leave empty for a new room.")]
        public string room = "";
        public string playerName = "";
        public bool joinOnStart = true;
        [Tooltip("Run the rules on this device too, so controls answer at once.")]
        public bool instant = true;

        /// <summary>The connection itself, with its events: Joined, Changed, Event, Rejected, Failed, Disconnected, Reconnected.</summary>
        public Client Client { get; } = new Client();

        /// <summary>
        /// The state to draw this frame, with smooth movement. Null until you have
        /// joined. Call SetInput and Act first, so they already count in this frame.
        /// </summary>
        public JObject View
        {
            get
            {
                if (_newFrame) { _newFrame = false; _view = Client.Render(); }
                return _view;
            }
        }
        /// <summary>What the server last confirmed. Use it for scores, menus and turns.</summary>
        public JObject State => Client.State;
        public string Me => Client.Me;
        public string ShareUrl => Client.ShareUrl;

        private bool _newFrame;
        private JObject _view;
        private readonly Dictionary<Transform, Dictionary<string, GameObject>> _made = new Dictionary<Transform, Dictionary<string, GameObject>>();

        static PlaysyncNet() => Client.Converters.Add(new Vectors());

        protected virtual void Awake()
        {
            Client.Warning += message => Debug.LogWarning("playsync: " + message, this);
            Client.Failed += message => Debug.LogWarning("playsync: could not join: " + message, this);
        }

        protected virtual void Start()
        {
            if (joinOnStart) Join(server, room);
        }

        /// <summary>Join a room. The address is a server or a whole invite link.</summary>
        public void Join(string address, string roomCode = "")
        {
            Client.Instant = instant;
            Client.Join(address, roomCode, playerName);
        }

        /// <summary>Puts the invite link on the clipboard, also in a browser.</summary>
        public void CopyInvite()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            Browser.Call("copy", ShareUrl);
#else
            GUIUtility.systemCopyBuffer = ShareUrl;
#endif
        }

        /// <summary>Controls that are held, e.g. SetInput(new { x = Input.GetAxisRaw("Horizontal") }).</summary>
        public void SetInput(object controls) => Client.SetInput(controls);

        /// <summary>A move that happens once, e.g. Act("shoot", new { angle = 1.5f }).</summary>
        public void Act(string action, object payload = null) => Client.Act(action, payload);

        /// <summary>
        /// Keep one copy of a prefab for each entry in `things`, such as
        /// View["players"]: creates new ones, updates existing ones, removes missing ones.
        /// </summary>
        public void MatchObjects(Transform parent, JToken things, GameObject prefab, Action<GameObject, JObject, string> draw)
        {
            if (!_made.TryGetValue(parent, out var made)) _made[parent] = made = new Dictionary<string, GameObject>();
            var entries = things as JObject;
            foreach (var id in new List<string>(made.Keys))
            {
                if (entries != null && entries[id] is JObject) continue;
                Destroy(made[id]);
                made.Remove(id);
            }
            if (entries == null) return;
            foreach (var entry in entries.Properties())
            {
                if (!(entry.Value is JObject thing)) continue;
                if (!made.TryGetValue(entry.Name, out var copy) || copy == null) made[entry.Name] = copy = Instantiate(prefab, parent);
                draw(copy, thing, entry.Name);
            }
        }

        protected virtual void Update()
        {
            Client.Update(Time.unscaledDeltaTime); // pausing must not drop the connection
            _newFrame = true;
        }

        // Also when nobody looked at View, the controls must leave this frame.
        protected virtual void LateUpdate() => _ = View;

        protected virtual void OnDestroy() => Client.Dispose();

        // Unity's vectors carry extra properties that would confuse the rules.
        private sealed class Vectors : JsonConverter
        {
            public override bool CanRead => false;
            public override bool CanConvert(Type type) => type == typeof(Vector2) || type == typeof(Vector3);
            public override object ReadJson(JsonReader reader, Type type, object was, JsonSerializer serializer) => throw new NotSupportedException();
            public override void WriteJson(JsonWriter writer, object value, JsonSerializer serializer)
            {
                var o = value is Vector2 v ? new JObject { ["x"] = v.x, ["y"] = v.y } : null;
                if (value is Vector3 w) o = new JObject { ["x"] = w.x, ["y"] = w.y, ["z"] = w.z };
                o.WriteTo(writer);
            }
        }
    }
}
