import { copyFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const staged = join(root, 'src-tauri', 'staged');
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('Use the x64 Windows build environment');

const version = async path => JSON.parse(await readFile(join(root, path), 'utf8')).version;
if (await version('package.json') !== await version('src-tauri/tauri.conf.json')) {
  throw new Error('The npm and desktop version numbers must match');
}
const runtime = join(root, 'node_modules', 'node-win-x64');
const runtimeVersion = await version('node_modules/node-win-x64/package.json');
if (runtimeVersion !== '24.22.3') throw new Error('Run npm ci to install the pinned Windows sidecar runtime');

async function copyModules(source, target, filter) {
  await mkdir(target, { recursive: true });
  const entries = await readdir(source, { withFileTypes: true });
  await Promise.all(entries.filter(entry => entry.isFile() && filter.test(entry.name))
    .map(entry => copyFile(join(source, entry.name), join(target, entry.name))));
}

const assets = join(staged, 'frontend');
const service = join(staged, 'service');
await Promise.all([
  copyModules(join(root, 'web'), join(assets, 'web'), /^[\w.-]+\.(mjs|css|html|svg)$/),
  copyModules(join(root, 'core'), join(assets, 'core'), /^[\w.-]+\.mjs$/),
  copyModules(join(root, 'core'), join(service, 'core'), /^[\w.-]+\.mjs$/),
  copyModules(join(root, 'tools'), join(service, 'tools'),
    /^(access|cli|mcp|node-workspace-worker|server)\.mjs$/)
]);
await Promise.all([
  copyFile(join(root, 'web', 'index.html'), join(assets, 'index.html')),
  copyFile(join(runtime, 'bin', 'node.exe'), join(service, 'node.exe')),
  copyFile(join(root, 'src-tauri', 'licenses', 'Node-24.22.3.txt'), join(service, 'Node-LICENSE.txt'))
]);
