// Puts the Unity connector into a project as a package.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PLUGINS = [
  { from: 'windows.x86_64.dll', to: 'windows-x64/playsync_core.dll', os: 'Windows', target: 'Win64', cpu: 'x86_64' },
  { from: 'linux.x86_64.so', to: 'linux-x64/libplaysync_core.so', os: 'Linux', target: 'Linux64', cpu: 'x86_64' },
  { from: 'macos.x86_64.dylib', to: 'macos-x64/libplaysync_core.dylib', os: 'OSX', target: 'OSXUniversal', cpu: 'x86_64' },
  { from: 'macos.arm64.dylib', to: 'macos-arm64/libplaysync_core.dylib', os: 'OSX', target: 'OSXUniversal', cpu: 'ARM64' },
];

// Unity keeps a .meta file next to every file. The id must never change, or
// scenes lose their link to our component.
const id = path => createHash('md5').update(`com.playsync.client/${path}`).digest('hex');
const meta = (path, rest = '') => `fileFormatVersion: 2\nguid: ${id(path)}\n${rest}`;
const pluginMeta = (path, p) => meta(path, `PluginImporter:
  externalObjects: {}
  serializedVersion: 2
  iconMap: {}
  executionOrder: {}
  defineConstraints: []
  isPreloaded: 0
  isOverridable: 0
  isExplicitlyReferenced: 0
  validateReferences: 1
  platformData:
  - first:
      Any: 
    second:
      enabled: 0
      settings: {}
  - first:
      Editor: Editor
    second:
      enabled: 1
      settings:
        CPU: ${p.cpu}
        DefaultValueInitialized: true
        OS: ${p.os}
  - first:
      Standalone: ${p.target}
    second:
      enabled: 1
      settings:
        CPU: ${p.cpu}
  userData: 
  assetBundleName: 
  assetBundleVariant: 
`);

const webMeta = path => meta(path, `PluginImporter:
  externalObjects: {}
  serializedVersion: 2
  iconMap: {}
  executionOrder: {}
  defineConstraints: []
  isPreloaded: 0
  isOverridable: 0
  isExplicitlyReferenced: 0
  validateReferences: 1
  platformData:
  - first:
      Any: 
    second:
      enabled: 0
      settings: {}
  - first:
      WebGL: WebGL
    second:
      enabled: 1
      settings: {}
  userData: 
  assetBundleName: 
  assetBundleVariant: 
`);

export function addUnityPackage(engines, project) {
  const to = join(project, 'Packages', 'com.playsync.client');
  cpSync(join(engines, 'unity', 'com.playsync.client'), to, { recursive: true });
  cpSync(join(engines, 'godot', 'addons', 'playsync', 'LICENSES.txt'), join(to, 'LICENSES.txt'));
  const plugins = new Map();
  for (const p of PLUGINS) {
    const path = `Runtime/Plugins/${p.to}`;
    mkdirSync(join(to, path, '..'), { recursive: true });
    cpSync(join(engines, 'godot', 'addons', 'playsync', 'bin', p.from), join(to, path));
    plugins.set(path, p);
  }
  const web = 'Runtime/Plugins/web/playsync.jslib';
  for (const f of readdirSync(to, { recursive: true })) {
    const path = f.replaceAll('\\', '/');
    if (path.endsWith('.meta')) continue;
    const plugin = plugins.get(path);
    writeFileSync(join(to, `${path}.meta`), plugin ? pluginMeta(path, plugin) : path === web ? webMeta(path) : meta(path, statSync(join(to, path)).isDirectory() ? 'folderAsset: yes\n' : ''));
  }
}
