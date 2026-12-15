import { execFileSync } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

/** @typedef {'Steam'|'Epic'|'WeGame'|'Local'} SavePlatform Local means the store could not be determined. */
/** @typedef {{path:string, buildId:string|null, platform:SavePlatform}} SaveCandidate Local-only identity; never included in the public report. */
/** @typedef {{steamRoots?:string[],gameDirectories?:string[],epicManifestDirectory?:string|null,localSaveDirectory?:string|null}} DiscoveryOptions Explicit options replace system discovery, including in tests. */
/** @typedef {{candidates:SaveCandidate[],steamRoots:string[],libraries:string[],warnings?:string[]}} DiscoveryResult */

/** Windows paths are case-insensitive, including registry paths using forward slashes. */
export function dedupeSteamPaths(paths) {
  const seen = new Set();
  return paths.filter(value => {
    const key = path.win32.normalize(value).replace(/[\\/]+$/, '').toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function systemLocations() {
  if (process.platform !== 'win32') return { steamRoots: [], gameDirectories: [] };
  // An explicit UTF-8 channel preserves Chinese paths regardless of the console code page.
  // GetValue returns null for a missing value; only a missing key is ignored.
  const script = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$roots = @(); $games = @()
foreach ($spec in @(
  @{ Path = 'Registry::HKEY_CURRENT_USER\\Software\\Valve\\Steam'; Name = 'SteamPath' },
  @{ Path = 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Valve\\Steam'; Name = 'InstallPath' }
)) {
  try { $steamKey = Get-Item -LiteralPath $spec.Path -ErrorAction Stop }
  catch [System.Management.Automation.ItemNotFoundException] { continue }
  $steamRoot = $steamKey.GetValue($spec.Name, $null)
  if ($null -ne $steamRoot -and $steamRoot -ne '') { $roots += [string]$steamRoot }
}
foreach ($root in @(
 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
 'Registry::HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
 'Registry::HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
)) {
 try { $keys = Get-ChildItem -LiteralPath $root -ErrorAction Stop }
 catch [System.Management.Automation.ItemNotFoundException] { continue }
 foreach ($key in $keys) {
  if ($key.GetValue('DisplayName', '') -match '^(影之刃零|Phantom Blade Zero)(\\s|$)') {
   $location = $key.GetValue('InstallLocation', '')
   if ($location) { $games += [string]$location }
  }
 }
}
# WeGame installations without an uninstall entry can be located while the game
# runs. Read only executable paths of this game's processes, never command lines.
foreach ($game in @(Get-Process -Name 'ProjectPBZ','ProjectPBZ-Win64-Shipping' -ErrorAction SilentlyContinue)) {
 if ($game.Path) {
  $folder = Split-Path -Parent $game.Path
  if ((Split-Path -Leaf $folder) -eq 'Win64') { $folder = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $folder)) }
  $games += $folder
 }
}
ConvertTo-Json -InputObject @{steamRoots=@($roots);gameDirectories=@($games)} -Compress
`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const text = execFileSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded,
  ], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const locations = JSON.parse(text);
  if (!locations || ![locations.steamRoots, locations.gameDirectories].every(values =>
    Array.isArray(values) && values.every(value => typeof value === 'string' && path.isAbsolute(value)))) {
    throw new Error('Unexpected game installation registry result');
  }
  return {
    ...locations,
    epicManifestDirectory: process.env.ProgramData ? path.join(process.env.ProgramData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests') : null,
    localSaveDirectory: process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ProjectPBZ', 'Saved', 'SaveGames') : null,
  };
}

function vdfString(value) {
  return value.replace(/\\([\\"])/g, '$1');
}

async function readOptional(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
}

async function directories(folder) {
  try { return (await readdir(folder, { withFileTypes: true })).filter(item => item.isDirectory()); }
  catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return []; throw error; }
}

/** Inspect only the game's SaveGames root and two account/channel levels.
 * Store-specific folder layouts are not assumed to be verified PBZS formats.
 * Backups, dated copies and directory links are never traversed automatically.
 */
async function saveCandidates(saveRoot, buildId = null, platform = 'Local', depth = 0) {
  const candidates = [];
  const savePath = path.join(saveRoot, 'PBZSaveGame.sav');
  try {
    if ((await stat(savePath)).isFile()) candidates.push({ path: savePath, buildId, platform });
  } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
  if (depth >= 2) return candidates;
  for (const folder of await directories(saveRoot)) {
    if (/^(?:[123](?:RealTime|Hourly|Daily)|backups?|bak|\d{8}[-_]\d{6}.*)$/i.test(folder.name)) continue;
    const channel = /^(steam|epic|epicgames|wegame)$/i.exec(folder.name)?.[1].toLowerCase();
    const source = platform !== 'Local' ? platform : channel === 'steam' ? 'Steam' : channel === 'wegame' ? 'WeGame' : channel ? 'Epic' : 'Local';
    candidates.push(...await saveCandidates(path.join(saveRoot, folder.name), buildId, source, depth + 1));
  }
  return candidates;
}

async function gameCandidates(gameDirectory, buildId = null, platform = 'Local') {
  return saveCandidates(path.join(gameDirectory, 'ProjectPBZ', 'Saved', 'SaveGames'), buildId, platform);
}

/**
 * Resolve a game installation or an explicitly selected folder containing the main save.
 * An installed game without a save is valid; the watcher waits for its first save.
 * @param {string} value absolute game directory, optionally wrapped in copy-as-path quotes
 * @returns {Promise<{gameDirectory:string,candidates:SaveCandidate[]}>}
 */
export async function discoverGameDirectory(value) {
  const input = value.trim().replace(/^"(.*)"$/, '$1');
  if (!path.isAbsolute(input)) throw new Error('PBZ_GAME_DIRECTORY_INVALID: an absolute game folder is required');
  const gameDirectory = path.normalize(input);
  // Explicit save-folder selection supports stores whose layout is not documented.
  // Authentication and schema validation still run before any report is accepted.
  try {
    if ((await stat(path.join(gameDirectory, 'PBZSaveGame.sav'))).isFile()) {
      const parents = gameDirectory.split(/[\\/]/);
      const channel = parents.findLast(part => /^(steam|epic|epicgames|wegame)$/i.test(part))?.toLowerCase();
      const platform = channel === 'steam' ? 'Steam' : channel === 'wegame' ? 'WeGame' : channel ? 'Epic' : 'Local';
      return { gameDirectory, candidates: [{ path: path.join(gameDirectory, 'PBZSaveGame.sav'), buildId: null, platform }] };
    }
  } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
  let game;
  try { game = await stat(path.join(gameDirectory, 'ProjectPBZ')); }
  catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new Error('PBZ_GAME_DIRECTORY_INVALID: game folder not found');
    throw error;
  }
  if (!game.isDirectory()) throw new Error('PBZ_GAME_DIRECTORY_INVALID: expected the game folder');
  return { gameDirectory, candidates: await gameCandidates(gameDirectory, null) };
}

/**
 * Find only the active main save; backups are never enumerated.
 * System discovery uses Steam libraries, Epic manifests, registered installs,
 * the running game and the game's own AppData folder. No drive-wide scan.
 * Every account is returned. A caller must resolve multiple accounts before selecting one.
 * @param {DiscoveryOptions} [options]
 * @returns {Promise<DiscoveryResult>}
 */
export async function discoverSaves(options) {
  const { steamRoots = [], gameDirectories = [], epicManifestDirectory = null, localSaveDirectory = null } = options ?? systemLocations();
  const roots = dedupeSteamPaths(steamRoots);
  const warnings = [];
  const candidates = [];
  let firstFailure;
  async function collect(source, action) {
    try { await action(); }
    catch (error) { warnings.push(source); firstFailure ??= error; }
  }
  const libraryPaths = [...roots];
  for (const root of roots) {
    await collect('Steam', async () => {
      const folders = await readOptional(path.join(root, 'steamapps', 'libraryfolders.vdf'));
      if (folders === null) return;
      // Only the documented modern library "path" field is needed for discovery.
      for (const match of folders.matchAll(/"path"\s*"((?:\\.|[^"\\])*)"/g)) {
        libraryPaths.push(vdfString(match[1]));
      }
    });
  }
  const libraries = dedupeSteamPaths(libraryPaths);
  for (const library of libraries) {
    await collect('Steam', async () => {
      const manifest = await readOptional(path.join(library, 'steamapps', 'appmanifest_4115450.acf'));
      if (manifest === null) return;
      const installDir = manifest.match(/"installdir"\s*"((?:\\.|[^"\\])*)"/)?.[1];
      if (installDir === undefined) throw new Error('Steam manifest is missing installdir');
      const name = vdfString(installDir);
      // Steam installdir is a single child directory, never an arbitrary path.
      if (!name || name === '.' || name === '..' || /[\\/:]/.test(name)) {
        throw new Error('Steam manifest has an invalid installdir');
      }
      const buildId = manifest.match(/"buildid"\s*"(\d+)"/)?.[1] ?? null;
      candidates.push(...await gameCandidates(path.join(library, 'steamapps', 'common', name), buildId, 'Steam'));
    });
  }
  if (epicManifestDirectory) {
    await collect('Epic', async () => {
      let entries;
      try { entries = await readdir(epicManifestDirectory, { withFileTypes: true }); }
      catch (error) { if (error.code === 'ENOENT') return; throw error; }
      for (const entry of entries.filter(item => item.isFile() && item.name.endsWith('.item'))) {
        await collect('Epic', async () => {
          const item = JSON.parse(await readFile(path.join(epicManifestDirectory, entry.name), 'utf8'));
          if (!item || !/^(影之刃零|Phantom Blade Zero)(\s|$)/i.test(item.DisplayName ?? '')) return;
          if (typeof item.InstallLocation !== 'string' || !path.isAbsolute(item.InstallLocation)) throw new Error('Invalid Epic game installation');
          candidates.push(...await gameCandidates(item.InstallLocation, null, 'Epic'));
        });
      }
    });
  }
  for (const directory of dedupeSteamPaths(gameDirectories)) {
    await collect('Local', async () => { candidates.push(...await gameCandidates(directory)); });
  }
  if (localSaveDirectory) {
    await collect('Local', async () => { candidates.push(...await saveCandidates(localSaveDirectory)); });
  }
  if (warnings.length && !candidates.length) throw new Error('PBZ_DISCOVERY_FAILED: ' + firstFailure.message, { cause: firstFailure });
  const unique = new Set();
  return {
    candidates: candidates.filter(candidate => {
      const key = path.win32.normalize(candidate.path).toLowerCase();
      if (unique.has(key)) return false;
      unique.add(key);
      return true;
    }),
    steamRoots: roots,
    libraries,
    ...(warnings.length ? { warnings: [...new Set(warnings)] } : {}),
  };
}
