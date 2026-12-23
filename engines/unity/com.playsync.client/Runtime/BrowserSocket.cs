#if UNITY_WEBGL && !UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.Globalization;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace Playsync
{
    /// <summary>The same as Socket.cs, with the browser's own WebSocket.</summary>
    internal sealed class Socket
    {
        private readonly string _id;
        private readonly Queue<string> _in = new Queue<string>();
        private bool _closed;

        public bool IsOver => _closed && _in.Count == 0;
        public int CloseCode { get; private set; }
        public string CloseReason { get; private set; } = "";

        public Socket(Uri address, string hello)
        {
            _id = Browser.Call("open", new JArray(address.AbsoluteUri, hello).ToString(Formatting.None));
        }

        public bool TryRead(out string text)
        {
            if (_in.Count == 0 && !_closed)
            {
                var news = (JArray)Client.Read(Browser.Call("read", _id));
                foreach (var message in news[0]) _in.Enqueue((string)message);
                if (news[1] is JArray over)
                {
                    _closed = true;
                    CloseCode = (int)over[0];
                    CloseReason = (string)over[1];
                }
            }
            if (_in.Count == 0) { text = null; return false; }
            text = _in.Dequeue();
            return true;
        }

        public void Send(string text) => Browser.Call("send", new JArray(int.Parse(_id, CultureInfo.InvariantCulture), text).ToString(Formatting.None));
        public void Close() => Browser.Call("close", _id);
        public void WaitUntilClosed(int milliseconds) { } // a browser cannot wait
    }
}
#endif
