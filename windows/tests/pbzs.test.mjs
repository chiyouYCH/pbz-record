import assert from 'node:assert/strict';
import { createCipheriv } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { decodePbzs, slotJson } from '../lib/pbzs.mjs';

// Test-only container construction follows SaveSmith's MIT synthetic fixtures.
// This fixed build-format key is public upstream metadata, not a user credential.
const KEY = Buffer.from('15a1fe0f55e0eb298e7c9461548351696a2a0700ed2d17ba1f871457e8f93e2d', 'hex');
const MAX_SLOT = 16 * 1024 * 1024;

function block(payload, sealed, nonceIndex) {
  const header = Buffer.from([0x50, 0x42, 0x5a, 0x53, 1, sealed, 0, 0]);
  if (!sealed) return Buffer.concat([header, payload]);
  const nonce = Buffer.alloc(12);
  nonce.writeUInt32LE(nonceIndex);
  const cipher = createCipheriv('aes-256-gcm', KEY, nonce);
  const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
  return Buffer.concat([header, nonce, cipher.getAuthTag(), encrypted]);
}

// Sealing exists only here to exercise authenticated malformed directories.
// Small declared sizes/offsets can be overridden without allocating huge slots.
function fixture(slots, { directorySuffix = Buffer.alloc(0), headerCopy } = {}) {
  let offset = 0;
  const entries = slots.map((slot, index) => {
    const payload = Buffer.from(slot.payload ?? '{}');
    const compression = slot.compression ?? 0;
    const sealed = slot.sealed ?? 1;
    const encoded = slot.encoded ?? (compression === 1 ? deflateSync(payload) : payload);
    const data = slot.block ?? block(encoded, sealed, index + 1);
    const name = Buffer.from(slot.name);
    const nameLength = Buffer.alloc(2);
    nameLength.writeUInt16LE(name.length);
    const fields = Buffer.alloc(14);
    fields[0] = compression;
    fields[1] = sealed;
    fields.writeUInt32LE(slot.uncompressedSize ?? payload.length, 2);
    fields.writeUInt32LE(slot.relativeOffset ?? offset, 6);
    fields.writeUInt32LE(slot.declaredBlockLength ?? data.length, 10);
    offset += data.length;
    return { directory: Buffer.concat([nameLength, name, fields]), data };
  });
  const header = Buffer.alloc(12);
  header.write('PBZS');
  header.writeUInt16LE(0x0103, 4);
  header.writeUInt16LE(slots.length, 6);
  header.writeUInt32LE(36 + 12 + entries.reduce((n, e) => n + e.directory.length, 0) + directorySuffix.length, 8);
  const directory = Buffer.concat([headerCopy ?? header, ...entries.map(e => e.directory), directorySuffix]);
  return Buffer.concat([header, block(directory, 1, 0), ...entries.map(e => e.data)]);
}

test('raw slots decode sealed and plaintext bytes without modifying a sliced input', async () => {
  const json = { name: '小猫', deaths: null, attempts: 0 };
  const binary = Buffer.from([0, 255, 128, 42]);
  const raw = fixture([
    { name: 'player', payload: JSON.stringify(json) },
    { name: '特殊槽', payload: binary, sealed: 0 },
  ]);
  const padded = Buffer.concat([Buffer.alloc(7, 0xa5), raw, Buffer.alloc(5, 0x5a)]);
  const before = Buffer.from(padded);
  const view = new Uint8Array(padded.buffer, padded.byteOffset + 7, raw.length);
  const slots = await decodePbzs(view);
  assert.deepEqual(slots.map(slot => slot.name), ['player', '特殊槽']);
  assert.deepEqual(slotJson(slots[0]), json);
  assert.deepEqual(slots[1].payload, binary);
  assert.deepEqual(padded, before);
});

test('deflate slots decode using their declared uncompressed length', async () => {
  const value = { bosses: [{ name: '追命', attempts: 37 }], empty: '', unknown: null };
  const raw = fixture([{ name: 'game', payload: JSON.stringify(value), compression: 1 }]);
  const [slot] = await decodePbzs(raw);
  assert.equal(slot.compression, 1);
  assert.equal(slot.payload.length, slot.uncompressedSize);
  assert.deepEqual(slotJson(slot), value);
});

test('Oodle WASM decodes the upstream synthetic fixture', async () => {
  const plain = Buffer.from('abcbcbcb');
  const encoded = Buffer.from([0x8c, 0x02, 0x00, 0x05, 0x13, 0x61, 0x62, 0x63, 0x02, 0x00]);
  const [slot] = await decodePbzs(fixture([{ name: 'oodle', payload: plain, compression: 2, encoded }]));
  assert.deepEqual(slot.payload, plain);
});

test('modified directory and slot authentication tags are rejected', async t => {
  for (const target of ['directory', 'slot']) {
    await t.test(target, async () => {
      const raw = fixture([{ name: 'player' }]);
      const start = target === 'directory' ? 12 : 12 + raw.readUInt32LE(8);
      raw[start + 20] ^= 0x80;
      await assert.rejects(decodePbzs(raw), /PBZ_AUTH_FAILED/);
    });
  }
});

test('truncated outer headers, directories and data blocks are rejected', async t => {
  const raw = fixture([{ name: 'player' }]);
  const cases = [
    ['outer', raw.subarray(0, 11)],
    ['directory', raw.subarray(0, 12 + raw.readUInt32LE(8) - 1)],
    ['slot extent', raw.subarray(0, raw.length - 1)],
    ['sealed slot', fixture([{ name: 'player', block: Buffer.from('50425a5301010000', 'hex') }])],
  ];
  for (const [name, input] of cases) {
    await t.test(name, () => assert.rejects(decodePbzs(input), /PBZ_INVALID_CONTAINER/));
  }
});

test('slot and total declared size limits are enforced before decompression', async t => {
  await t.test('one slot exceeds 16 MiB', () => assert.rejects(
    decodePbzs(fixture([{ name: 'huge', uncompressedSize: MAX_SLOT + 1 }])),
    /PBZ_INVALID_CONTAINER: slot extent\/size\/flag/,
  ));
  await t.test('total exceeds 64 MiB', () => assert.rejects(
    decodePbzs(fixture(Array.from({ length: 5 }, (_, index) => ({ name: `slot${index}`, uncompressedSize: MAX_SLOT })))),
    /PBZ_INVALID_CONTAINER: slot extent\/size\/flag/,
  ));
});

test('duplicate slot names are rejected', () => assert.rejects(
  decodePbzs(fixture([{ name: 'player' }, { name: 'player' }])),
  /PBZ_INVALID_CONTAINER: duplicate slot/,
));

test('noncontiguous and overlapping relative offsets are rejected', async t => {
  await t.test('gap before first slot', () => assert.rejects(
    decodePbzs(fixture([{ name: 'player', relativeOffset: 1 }])),
    /PBZ_INVALID_CONTAINER: slot extent\/size\/flag/,
  ));
  await t.test('second slot overlaps first', () => assert.rejects(
    decodePbzs(fixture([{ name: 'first' }, { name: 'second', relativeOffset: 0 }])),
    /PBZ_INVALID_CONTAINER: slot extent\/size\/flag/,
  ));
});

test('file and authenticated-directory trailing bytes are rejected', async t => {
  await t.test('file suffix', () => assert.rejects(
    decodePbzs(Buffer.concat([fixture([{ name: 'player' }]), Buffer.from([0])])),
    /PBZ_INVALID_CONTAINER: trailing bytes/,
  ));
  await t.test('directory suffix', () => assert.rejects(
    decodePbzs(fixture([{ name: 'player' }], { directorySuffix: Buffer.from([0]) })),
    /PBZ_INVALID_CONTAINER: trailing bytes/,
  ));
});

test('directory header copy must match the outer header', () => assert.rejects(
  decodePbzs(fixture([{ name: 'player' }], { headerCopy: Buffer.alloc(12) })),
  /PBZ_INVALID_CONTAINER: header copy/,
));

test('unsupported compression and decoded length mismatch are rejected', async t => {
  await t.test('compression', () => assert.rejects(
    decodePbzs(fixture([{ name: 'player', compression: 3 }])),
    /PBZ_UNSUPPORTED_COMPRESSION: 3/,
  ));
  for (const compression of [0, 1]) {
    await t.test(`length for compression ${compression}`, () => assert.rejects(
      decodePbzs(fixture([{ name: 'player', compression, uncompressedSize: 3 }])),
      /PBZ_INVALID_CONTAINER: uncompressed size mismatch/,
    ));
  }
});

test('slotJson rejects special non-JSON and invalid UTF-8 payloads', () => {
  assert.throws(() => slotJson({ payload: Buffer.from('not JSON') }), SyntaxError);
  assert.throws(() => slotJson({ payload: Buffer.from([0xff]) }), TypeError);
});

const sampleDirectory = process.env.PBZ_SAMPLE_DIR;
test('optional external real saves decode Oodle without changing source bytes', {
  skip: !sampleDirectory && 'Set PBZ_SAMPLE_DIR to a private directory containing .sav samples',
}, async () => {
  const files = (await readdir(sampleDirectory, { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.sav'));
  assert.ok(files.length > 0, 'PBZ_SAMPLE_DIR must contain at least one .sav sample');
  let oodleSlots = 0;
  for (const file of files) {
    const input = await readFile(path.join(sampleDirectory, file.name));
    const before = Buffer.from(input);
    const slots = await decodePbzs(input);
    assert.ok(slots.length > 0);
    for (const slot of slots) {
      assert.equal(slot.payload.length, slot.uncompressedSize);
      if (slot.compression === 2) oodleSlots++;
    }
    assert.deepEqual(input, before);
  }
  assert.ok(oodleSlots > 0, 'Real samples must exercise the Oodle codec');
});
