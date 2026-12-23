// Reports which lines of the rules never ran during a check.
import { readFileSync } from 'node:fs';
import { Session } from 'node:inspector';
import { pathToFileURL } from 'node:url';

const TRIVIAL = /^[\s{}()[\];,]*$|^\s*(\/\/|\/?\*|else\s*\{?\s*$|break;|continue;|return( \{\})?;)/;
// `|| 1` in case of zero is a safety net, not a rule that needs testing.
const FALLBACK = /^\s*(\|\||\?\?)\s*(-?[\d.]+|null|''|""|\[\]|\{\})[\s;,)]*$/;

export function startCoverage(file) {
  const session = new Session();
  session.connect();
  const post = (method, params) => {
    let out;
    session.post(method, params, (err, r) => { if (!err) out = r; }); // answers immediately on the same thread
    return out;
  };
  post('Profiler.enable');
  post('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  return () => {
    const url = pathToFileURL(file).href;
    const script = post('Profiler.takePreciseCoverage')?.result.find(s => s.url === url);
    session.disconnect();
    if (!script) return [];
    const source = readFileSync(file, 'utf8');
    const ran = new Uint8Array(source.length).fill(1);
    // Inner ranges come after the ones that contain them.
    const ranges = script.functions.flatMap(f => f.ranges).sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
    for (const r of ranges) ran.fill(r.count ? 1 : 0, r.startOffset, r.endOffset);
    const missed = [];
    let at = 0;
    source.split('\n').forEach((text, i) => {
      const first = at + text.search(/\S|$/);
      // Judge by how much of the line was skipped, so `if (x) rareThing()` counts.
      let skipped = '';
      for (let c = first; c < at + text.length; c++) if (!ran[c]) skipped += source[c];
      at += text.length + 1;
      if (skipped.trim().length < 4 || TRIVIAL.test(skipped) || FALLBACK.test(skipped) || TRIVIAL.test(text) || /^\W*ctx\.reject\(/.test(skipped)) return;
      const last = missed.at(-1);
      if (last && i + 1 - last.to <= 2) last.to = i + 1;
      else missed.push({ from: i + 1, to: i + 1, code: text.trim().slice(0, 70) });
    });
    return missed;
  };
}
