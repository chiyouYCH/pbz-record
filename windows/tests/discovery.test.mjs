import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverSaves, discoverGameDirectory, dedupeSteamPaths } from '../lib/discovery.mjs';

async function fixture(t) {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-discovery-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  return temp;
}

async function save(library, account) {
  const folder = path.join(library, 'steamapps', 'common', 'PBZ', 'ProjectPBZ', 'Saved', 'SaveGames', 'Steam', account);
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, 'PBZSaveGame.sav');
  await writeFile(file, 'test fixture');
  return file;
}

test('deduplicates Windows separators and casing', () => {
  assert.deepEqual(dedupeSteamPaths(['d:/Steam/', 'D:\\steam', 'E:\\Steam']), ['d:/Steam/', 'E:\\Steam']);
});

test('missing manifest returns no candidates without creating files', async t => {
  const root = await fixture(t);
  assert.deepEqual(await discoverSaves({ steamRoots: [root] }), { candidates: [], steamRoots: [root], libraries: [root] });
});

test('discovers game in a secondary library, returns both accounts, ignores backups', async t => {
  const temp = await fixture(t);
  const root = path.join(temp, 'Steam');
  const secondary = path.join(temp, '游戏库 Two');
  await mkdir(path.join(root, 'steamapps'), { recursive: true });
  await mkdir(path.join(secondary, 'steamapps'), { recursive: true });
  const encoded = secondary.replace(/\\/g, '\\\\');
  await writeFile(path.join(root, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders" { "0" { "path" "${encoded}" } "1" { "path" "${encoded}" } }`);
  await writeFile(path.join(secondary, 'steamapps', 'appmanifest_4115450.acf'), '"AppState" { "installdir" "PBZ" "buildid" "26266538" }');
  const first = await save(secondary, '76561190000000001');
  const second = await save(secondary, '76561190000000002');
  await mkdir(path.join(path.dirname(first), '2Hourly'), { recursive: true });
  await writeFile(path.join(path.dirname(first), '2Hourly', 'backup.sav'), 'backup');
  const result = await discoverSaves({ steamRoots: [root] });
  assert.deepEqual(result.libraries, [root, secondary]);
  assert.deepEqual(result.candidates.map(item => item.path).sort(), [first, second].sort());
  assert.ok(result.candidates.every(item => item.buildId === '26266538'));
});

test('invalid manifest installdir cannot escape the game library', async t => {
  const root = await fixture(t);
  await mkdir(path.join(root, 'steamapps'));
  await writeFile(path.join(root, 'steamapps', 'appmanifest_4115450.acf'), '"installdir" "..\\\\outside"');
  await assert.rejects(discoverSaves({ steamRoots: [root] }), /invalid installdir/);
});


test('a pasted game folder works without a Steam manifest and accepts copy-as-path quotes', async t => {
  const root = await fixture(t), library = path.join(root, '中文游戏库');
  const first = await save(library, '76561190000000001');
  const second = await save(library, '76561190000000002');
  await mkdir(path.join(path.dirname(first), '2Hourly'), { recursive: true });
  await writeFile(path.join(path.dirname(first), '2Hourly', 'PBZSaveGame.sav'), 'backup');
  const game = path.join(library, 'steamapps', 'common', 'PBZ');
  const result = await discoverGameDirectory('  "' + game + '"  ');
  assert.equal(result.gameDirectory, game);
  assert.deepEqual(result.candidates.map(item => item.path).sort(), [first, second].sort());
  assert.ok(result.candidates.every(item => item.buildId === null));
});

test('an installed game folder without its first save remains a valid manual location', async t => {
  const root = await fixture(t); await mkdir(path.join(root, 'ProjectPBZ'));
  assert.deepEqual(await discoverGameDirectory(root), { gameDirectory: root, candidates: [] });
});

test('a relative path, unrelated folder or file cannot replace the game directory', async t => {
  const root = await fixture(t);
  for (const value of ['relative/path', root, path.join(root, 'missing')]) await assert.rejects(discoverGameDirectory(value), /PBZ_GAME_DIRECTORY_INVALID/);
  await writeFile(path.join(root, 'ProjectPBZ'), 'not a directory');
  await assert.rejects(discoverGameDirectory(root), /PBZ_GAME_DIRECTORY_INVALID/);
});

async function channelSave(game, parts) {
  const folder = path.join(game, 'ProjectPBZ', 'Saved', 'SaveGames', ...parts);
  await mkdir(folder, { recursive: true });
  const file = path.join(folder, 'PBZSaveGame.sav');
  await writeFile(file, 'layout fixture, not a verified platform save');
  return file;
}

test('Epic manifest locates a custom install and does not manufacture a Steam build ID', async t => {
  const root = await fixture(t), game = path.join(root, '中文 Epic Library', 'PhantomBladeZero');
  const manifests = path.join(root, 'manifests'); await mkdir(manifests);
  const file = await channelSave(game, ['Epic', 'not-a-steam-id']);
  await writeFile(path.join(manifests, 'pbz.item'), JSON.stringify({ DisplayName: 'Phantom Blade Zero', InstallLocation: game }));
  const unrelated = path.join(root, 'other'); await channelSave(unrelated, ['Epic', 'other']);
  await writeFile(path.join(manifests, 'other.item'), JSON.stringify({ DisplayName: 'Other Game', InstallLocation: unrelated }));
  const found = await discoverSaves({ epicManifestDirectory: manifests });
  assert.deepEqual(found.candidates, [{ path: file, buildId: null, platform: 'Epic' }]);
});

test('registered WeGame layout and local AppData accounts are discovered without a Steam installation', async t => {
  const root = await fixture(t), game = path.join(root, 'WeGameLibrary', 'PBZ');
  const first = await channelSave(game, ['WeGame', '12345678']);
  const local = path.join(root, 'AppData', 'ProjectPBZ', 'Saved', 'SaveGames');
  await mkdir(path.join(local, 'Epic', 'abcd'), { recursive: true });
  const second = path.join(local, 'Epic', 'abcd', 'PBZSaveGame.sav'); await writeFile(second, 'layout fixture');
  const found = await discoverSaves({ gameDirectories: [game, game], localSaveDirectory: local });
  assert.deepEqual(found.candidates, [
    { path: first, buildId: null, platform: 'WeGame' },
    { path: second, buildId: null, platform: 'Epic' },
  ]);
});

test('unknown channel names stay local and direct saves work without invented store labels', async t => {
  const root = await fixture(t), game = path.join(root, 'game');
  const file = await channelSave(game, ['unverified-channel', 'opaque-account']);
  const found = await discoverGameDirectory(game);
  assert.deepEqual(found.candidates, [{ path: file, buildId: null, platform: 'Local' }]);
  const direct = await channelSave(path.join(root, 'direct'), []);
  assert.equal((await discoverSaves({ gameDirectories: [path.join(root, 'direct')] })).candidates[0].path, direct);
  const manual = await discoverGameDirectory('"' + path.dirname(file) + '"');
  assert.equal(manual.candidates[0].path, file);
  assert.equal(manual.candidates[0].platform, 'Local');
});

test('all channel scans ignore backups and stop after account/channel depth', async t => {
  const root = await fixture(t), game = path.join(root, 'game');
  const active = await channelSave(game, ['WeGame', '123']);
  for (const parts of [['backup'], ['2Hourly'], ['WeGame', 'backup'], ['WeGame', '123', '2Hourly'], ['unknown', 'account', 'nested']]) {
    await channelSave(game, parts);
  }
  const found = await discoverGameDirectory(game);
  assert.deepEqual(found.candidates.map(item => item.path), [active]);
});

test('one damaged store manifest does not hide valid saves from another store, and failure stays observable', async t => {
  const root = await fixture(t), game = path.join(root, 'game'), manifests = path.join(root, 'manifests');
  await mkdir(manifests); await writeFile(path.join(manifests, 'broken.item'), '{');
  const active = await channelSave(game, ['WeGame', '123']);
  const found = await discoverSaves({ gameDirectories: [game], epicManifestDirectory: manifests });
  assert.equal(found.candidates[0].path, active);
  assert.deepEqual(found.warnings, ['Epic']);
  await assert.rejects(discoverSaves({ epicManifestDirectory: manifests }), /PBZ_DISCOVERY_FAILED/);
});

test('Epic manifest identity takes priority over legacy channel folder names and duplicate install records', async t => {
  const root = await fixture(t), game = path.join(root, 'game'), manifests = path.join(root, 'manifests');
  await mkdir(manifests);
  const active = await channelSave(game, ['Steam', '76561190000000001']);
  await writeFile(path.join(manifests, 'pbz.item'), JSON.stringify({ DisplayName: '影之刃零', InstallLocation: game }));
  const found = await discoverSaves({ gameDirectories: [game], epicManifestDirectory: manifests });
  assert.deepEqual(found.candidates, [{ path: active, buildId: null, platform: 'Epic' }]);
});
