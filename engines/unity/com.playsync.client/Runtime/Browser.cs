#if UNITY_WEBGL && !UNITY_EDITOR
using System.Runtime.InteropServices;

namespace Playsync
{
    /// <summary>
    /// Web builds run in a browser, which has its own WebSocket and can run the
    /// rules itself. This is the JavaScript for that.
    /// </summary>
    internal static class Browser
    {
        [DllImport("__Internal")] private static extern void PlaysyncSetup(string code);
        [DllImport("__Internal")] private static extern string PlaysyncCall(string name, string text);

        private static bool _ready;

        public static string Call(string name, string text = "")
        {
            if (!_ready)
            {
                PlaysyncSetup(RunRules);
                PlaysyncSetup(Connect);
                _ready = true;
            }
            return PlaysyncCall(name, text);
        }

        // Turns the files the server sent into modules. The Godot connector has
        // the same code; a test checks that they stay equal.
        private const string RunRules = @"
window.playsyncRun ??= (() => {
	const IMPORT = /(\b(?:import|export)\s*(?:[\w*{}\s,$]*?\bfrom\s*)?)([""'])(\.{1,2}\/[^""']+)\2/g;
	let api = null, status = 'loading', turn = 0;
	function start(text) {
		const mine = ++turn, { main, files, core } = JSON.parse(text), all = { ...files }, urls = {}, open = new Set();
		api = null;
		status = 'loading';
		for (const name in core) all['playsync/' + name] = core[name];
		const link = name => {
			if (urls[name]) return urls[name];
			if (!Object.hasOwn(all, name)) throw new Error('the rules import ""' + name + '"", which the server did not send');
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
";

        private const string Connect = @"
window.playsyncWeb ??= (() => {
	const sockets = [];
	const key = room => 'playsync:unity:' + room;
	const own = {
		page: () => location.href,
		// Refreshing the page must bring you back to the same seat.
		seat: room => sessionStorage.getItem(key(room)) ?? '',
		joined(text) {
			const [room, token, link] = JSON.parse(text);
			sessionStorage.setItem(key(room), token);
			if (!link) return;
			const page = new URL(location.href);
			page.searchParams.set('room', room);
			history.replaceState(null, '', page);
		},
		left: room => sessionStorage.removeItem(key(room)),
		copy(text) {
			const old = () => {
				// Pages without https, such as on your own Wi-Fi, only have this way.
				const box = document.createElement('textarea');
				box.value = text;
				box.style.cssText = 'position:fixed;opacity:0';
				document.body.append(box);
				box.select();
				document.execCommand('copy');
				box.remove();
				document.querySelector('canvas')?.focus();
			};
			if (navigator.clipboard) navigator.clipboard.writeText(text).catch(old); else old();
		},
		open(text) {
			const [address, hello] = JSON.parse(text), ws = new WebSocket(address);
			const s = { ws, got: [], waiting: [hello], over: null };
			ws.onopen = () => { for (const m of s.waiting.splice(0)) ws.send(m); if (s.closing) ws.close(); };
			ws.onmessage = e => s.got.push(e.data);
			ws.onclose = e => { s.over = [e.code, e.reason]; };
			return sockets.push(s) - 1;
		},
		// Everything that arrived since the last call.
		read(id) {
			const s = sockets[id];
			return JSON.stringify([s.got.splice(0), s.over]);
		},
		send(text) {
			const [id, message] = JSON.parse(text), s = sockets[id];
			if (s.ws.readyState === 0) s.waiting.push(message);
			else if (s.ws.readyState === 1) s.ws.send(message);
		},
		close(id) {
			const s = sockets[id];
			s.closing = true;
			if (s.ws.readyState === 1) s.ws.close();
		},
	};
	return (name, text) => String((Object.hasOwn(own, name) ? own[name](text) : window.playsyncRun(name, text)) ?? '');
})();
";
    }
}
#endif
