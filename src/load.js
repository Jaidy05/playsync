// Loads a game file as an ES module whatever the project's package.json says.
// `npm init -y` writes "type": "commonjs", which would otherwise break it.
import * as nodeModule from 'node:module';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

let hooked = false;

export async function loadGame(file) {
  if (nodeModule.registerHooks && !hooked) {
    hooked = true;
    const root = `${pathToFileURL(dirname(file)).href}/`;
    nodeModule.registerHooks({
      load(url, context, next) {
        const ours = url.startsWith(root) && !url.includes('/node_modules/') && /\.js(\?|$)/.test(url);
        return next(url, ours ? { ...context, format: 'module' } : context);
      },
    });
  }
  try {
    return (await import(pathToFileURL(file).href)).default;
  } catch (e) {
    if (e instanceof SyntaxError && /Unexpected token 'export'|import statement outside/.test(e.message)) {
      e.fix = 'Add "type": "module" to package.json (npm pkg set type=module).';
    } else if (e instanceof SyntaxError) {
      e.fix = `Fix the syntax error${String(e.stack).match(/:(\d+)\n/) ? ` on line ${String(e.stack).match(/:(\d+)\n/)[1]}` : ''}.`;
    } else if (/(document|window|Image|Audio|localStorage|navigator) is not defined/.test(e.message)) {
      e.fix = 'The rules also run on the server, where there is no page. Move this to index.html.';
    } else e.fix = 'The game file must run on its own, without a web page.';
    throw e;
  }
}
