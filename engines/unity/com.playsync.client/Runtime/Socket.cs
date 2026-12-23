#if !UNITY_WEBGL || UNITY_EDITOR
using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace Playsync
{
    /// <summary>
    /// A WebSocket that works in the background. The game's own thread picks up
    /// what arrived by calling TryRead.
    /// </summary>
    internal sealed class Socket
    {
        private readonly ClientWebSocket _ws = new ClientWebSocket();
        private readonly ConcurrentQueue<string> _in = new ConcurrentQueue<string>();
        private readonly ConcurrentQueue<string> _out = new ConcurrentQueue<string>();
        private readonly SemaphoreSlim _more = new SemaphoreSlim(0);
        private readonly CancellationTokenSource _stop = new CancellationTokenSource();
        private readonly Task _work;
        private volatile bool _closed, _closing;

        /// <summary>True once the connection is over and everything was read.</summary>
        public bool IsOver => _closed && _in.IsEmpty;
        public int CloseCode { get; private set; }
        public string CloseReason { get; private set; } = "";

        public Socket(Uri address, string hello)
        {
            _ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(5);
            Send(hello);
            _work = Task.Run(() => Work(address));
        }

        public bool TryRead(out string text) => _in.TryDequeue(out text);

        public void Send(string text)
        {
            _out.Enqueue(text);
            _more.Release();
        }

        /// <summary>Sends what is waiting, then closes.</summary>
        public void Close()
        {
            _closing = true;
            _more.Release();
            _stop.CancelAfter(2000);
        }

        /// <summary>When the game quits: give the goodbye a moment to leave.</summary>
        public void WaitUntilClosed(int milliseconds)
        {
            try { _work.Wait(milliseconds); } catch (AggregateException) { }
        }

        private async Task Work(Uri address)
        {
            try
            {
                await _ws.ConnectAsync(address, _stop.Token).ConfigureAwait(false);
                Task send = SendLoop(), read = ReadLoop();
                var first = await Task.WhenAny(send, read).ConfigureAwait(false);
                await first.ConfigureAwait(false);
                // Hanging up before the server answers could lose the goodbye.
                if (first == send) await Task.WhenAny(read, Task.Delay(1000)).ConfigureAwait(false);
            }
            catch (Exception) { /* a lost connection is normal: the client tries again */ }
            finally
            {
                if (_ws.CloseStatus != null) CloseCode = (int)_ws.CloseStatus.Value;
                CloseReason = _ws.CloseStatusDescription ?? "";
                _closed = true;
                _stop.Cancel();
                _ws.Dispose();
            }
        }

        private async Task SendLoop()
        {
            while (true)
            {
                await _more.WaitAsync(_stop.Token).ConfigureAwait(false);
                while (_out.TryDequeue(out var text))
                    await _ws.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(text)), WebSocketMessageType.Text, true, _stop.Token).ConfigureAwait(false);
                if (!_closing) continue;
                await _ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "", _stop.Token).ConfigureAwait(false);
                return;
            }
        }

        private async Task ReadLoop()
        {
            var buffer = new byte[64 * 1024];
            var message = new MemoryStream();
            while (true)
            {
                var part = await _ws.ReceiveAsync(new ArraySegment<byte>(buffer), _stop.Token).ConfigureAwait(false);
                if (part.MessageType == WebSocketMessageType.Close) return;
                message.Write(buffer, 0, part.Count);
                if (!part.EndOfMessage) continue;
                _in.Enqueue(Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length));
                message.SetLength(0);
            }
        }
    }
}
#endif
