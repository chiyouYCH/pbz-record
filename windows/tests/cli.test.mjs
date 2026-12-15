import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const cliPath = fileURLToPath(new URL('../cli.mjs', import.meta.url));
const sampleDirectory = process.env.PBZ_SAMPLE_DIR;

test('public watch updates fixture copies, retains good reports and keeps errors private', {
  skip: !sampleDirectory && 'Set PBZ_SAMPLE_DIR to private main/early.sav samples',
  timeout: 20_000,
}, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'steam-toy-cli-'));
  let child, closed = false, childError, closeResult;
  const events = [], malformedLines = [];
  let rawLog = '';
  try {
    const privateDirectory = 'private-source-76561198000000000';
    const source = path.join(root, privateDirectory);
    await mkdir(source);
    const copyPath = path.join(source, 'PBZSaveGame.sav');
    const ownOut = path.join(root, 'our-data', 'report.json');
    await copyFile(path.join(sampleDirectory, 'early.sav'), copyPath);
    child = spawn(process.execPath, [cliPath, 'watch', '--save', copyPath, '--out', ownOut], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    closeResult = new Promise(resolve => {
      child.once('error', error => { childError = error; });
      child.once('close', (code, signal) => { closed = true; resolve({ code, signal }); });
    });
    for (const stream of [child.stdout, child.stderr]) {
      let pending = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        rawLog += chunk;
        pending += chunk;
        for (;;) {
          const end = pending.indexOf('\n');
          if (end < 0) break;
          const line = pending.slice(0, end).trim();
          pending = pending.slice(end + 1);
          if (!line) continue;
          try { events.push(JSON.parse(line)); }
          catch { malformedLines.push(line); }
        }
      });
      stream.on('end', () => { if (pending.trim()) malformedLines.push(pending); });
    }
    async function waitForEvent(predicate, from = 0) {
      const deadline = Date.now() + 5_000;
      while (Date.now() < deadline) {
        if (childError) throw childError;
        assert.equal(malformedLines.length, 0, 'CLI must emit JSON lines');
        const event = events.slice(from).find(predicate);
        if (event) return event;
        assert.equal(closed, false, 'CLI watch exited before the expected event');
        await delay(20);
      }
      assert.fail('Timed out waiting for a CLI event');
    }

    await waitForEvent(event => event.event === 'report-updated');
    const afterFirst = events.length;
    const replacement = copyPath + '.new';
    await copyFile(path.join(sampleDirectory, 'main.sav'), replacement);
    await rename(replacement, copyPath);
    const updated = await waitForEvent(event => event.event === 'report-updated', afterFirst);
    assert.equal(updated.totalDeaths, 73);
    assert.equal(updated.defeatedRecords, 7);
    const good = await readFile(ownOut);
    const report = JSON.parse(good);
    assert.equal(report.totalDeaths, 73);
    assert.equal(report.bosses.filter(boss => boss.kills > 0).length, 7);

    const afterSecond = events.length;
    const badContent = 'PBZS partial save PRIVATE_TEST_CONTENT_DO_NOT_LOG';
    await writeFile(copyPath, badContent);
    const error = await waitForEvent(event => event.event === 'sync-error', afterSecond);
    assert.equal(error.code, 'PBZ_INVALID_CONTAINER');
    assert.deepEqual(await readFile(ownOut), good);

    await copyFile(path.join(sampleDirectory, 'main.sav'), replacement);
    await rename(replacement, copyPath);
    // One full 1 s poll plus the 200 ms stability read must not repeat an update.
    await delay(1_600);
    assert.equal(closed, false);
    assert.equal(events.filter(event => event.event === 'report-updated').length, 2);
    assert.deepEqual(await readFile(ownOut), good);
    assert.equal(malformedLines.length, 0);
    const messages = events.flatMap(event => Object.values(event))
      .filter(value => typeof value === 'string').join('\n');
    for (const privateValue of [sampleDirectory, copyPath, privateDirectory, badContent, 'PRIVATE_TEST_CONTENT_DO_NOT_LOG']) {
      assert.equal(messages.includes(privateValue), false, 'CLI fields must not disclose private source details');
    }
    assert.equal(rawLog.includes(privateDirectory), false);
    assert.equal(rawLog.includes('PRIVATE_TEST_CONTENT_DO_NOT_LOG'), false);
  } finally {
    if (child && !closed) {
      child.kill('SIGTERM');
      const result = await Promise.race([closeResult, delay(2_500, null, { ref: false })]);
      if (!result) {
        child.kill('SIGKILL');
        const forced = await Promise.race([closeResult, delay(2_000, null, { ref: false })]);
        assert.ok(forced, 'The test child must exit before fixture cleanup');
      }
    }
    if (closeResult) await closeResult;
    await rm(root, { recursive: true, force: true });
  }
});
