// A player for test/unity.test.js. Prints one JSON line per fact, like
// test/godot/player.gd does.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Threading;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Playsync;

internal static class Program
{
    private static void Say(string kind, object data = null) =>
        Console.Out.Write("@" + new JObject { ["kind"] = kind, ["data"] = data == null ? JValue.CreateNull() : JToken.FromObject(data) }.ToString(Formatting.None) + "\n");

    private static void Main(string[] args)
    {
        Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        var opts = args.Select(a => a.Substring(2).Split(new[] { '=' }, 2)).ToDictionary(p => p[0], p => p[1]);
        string Opt(string key, string otherwise) => opts.TryGetValue(key, out var v) ? v : otherwise;
        var net = new Client { Instant = Opt("instant", "1") == "1" };
        net.Joined += me => Say("joined", new { me, room = net.Room, info = net.Info, instant = net.IsInstant, url = net.ShareUrl });
        net.Changed += state => Say("state", new { tick = net.Tick, state, players = net.Players });
        net.Event += (name, data) => Say("event", new JArray(name, data));
        net.Rejected += (action, why) => Say("rejected", new[] { action, why });
        net.Failed += why => Say("failed", why);
        net.Disconnected += () => Say("disconnected");
        net.Reconnected += () => Say("reconnected");
        net.Warning += why => Console.Error.WriteLine(why);
        net.Join(opts["link"], Opt("room", ""), Opt("name", ""));

        var clock = Stopwatch.StartNew();
        var dice = new Random();
        var lastX = new Dictionary<string, double>();
        var play = Opt("play", "");
        double last = 0, lastDelta = 0, shotAt = 0, tappedAt = 0, tappedX = 0, restUntil = 0;
        var sent = false;
        while (clock.Elapsed.TotalSeconds < double.Parse(Opt("seconds", "6")))
        {
            Thread.Sleep(Opt("stutter", "0") == "1" ? dice.Next(8, 38) : 8);
            var now = clock.Elapsed.TotalSeconds;
            var delta = now - last;
            last = now;
            net.Update(delta);
            if (!net.Connected) continue;
            var drawn = net.Render();
            var players = drawn["players"] as JObject;
            var ms = now * 1000;
            if (play == "coins")
            {
                JToken p = net.State["players"][net.Me], c = net.State["coin"];
                double Toward(string k) { var d = (double)c[k] - (double)p[k]; return Math.Abs(d) < 6 ? 0 : Math.Sign(d); }
                net.SetInput(new { x = Toward("x"), y = Toward("y") });
            }
            else if (play == "circle")
            {
                var a = Math.Floor(ms / 400);
                net.SetInput(new { x = Math.Sign(Math.Sin(a * 1.3)), y = Math.Sign(Math.Cos(a * 1.7)) });
            }
            else if (play == "walk") net.SetInput(new { x = 1 });
            else if (play == "odd" && !sent)
            {
                sent = true;
                for (var i = 0; i < 20; i++) net.Act("add", i);
                net.Act("refuse");
                net.Act("place", new { at = new { x = 1.5, y = 2 } });
            }
            else if (play == "duel" && ms > 2000 && ms - shotAt > 200)
            {
                foreach (var p in players.Properties().Where(p => p.Name != net.Me))
                {
                    shotAt = ms;
                    net.Act("shoot", new { at = p.Name, x = (double)p.Value["x"] });
                }
            }
            else if (play == "taps")
            {
                var x = (double)players[net.Me]["x"];
                if (tappedAt == 0 && ms > restUntil) { tappedAt = ms; tappedX = x; net.SetInput(new { x = x < 400 ? 1 : -1 }); }
                else if (tappedAt > 0 && Math.Abs(x - tappedX) > 1)
                {
                    Say("delay", ms - tappedAt);
                    tappedAt = 0;
                    restUntil = ms + 400;
                    net.SetInput(new { x = 0 });
                }
            }
            foreach (var p in players.Properties().Where(p => p.Value["x"] != null))
            {
                var x = (double)p.Value["x"];
                if (lastX.TryGetValue(p.Name, out var was)) Say("drawn", new JArray(p.Name, x - was, delta, lastDelta));
                lastX[p.Name] = x;
            }
            lastDelta = delta;
        }
        Say("url", net.ShareUrl);
        Say("end", net.IsInstant);
        net.Dispose();
    }
}
