// Read-only PBZS decoder adapted from SaveSmith (MIT), commit bc08b547.
// See ../vendor/THIRD_PARTY.md. No save serialization or writeback is included.
import { createDecipheriv } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import initOozextract, { Extractor } from '../vendor/oozextract/oozextract.js';

const KEY = Buffer.from('15a1fe0f55e0eb298e7c9461548351696a2a0700ed2d17ba1f871457e8f93e2d', 'hex');
const MAX_SLOT = 16 * 1024 * 1024;
const MAX_TOTAL = 64 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });
let wasmReady;

function invalid(reason) { return new Error(`PBZ_INVALID_CONTAINER: ${reason}`); }
function unseal(block, sealed) {
  if (block.length < 8 || block.toString('ascii', 0, 4) !== 'PBZS' ||
      block[4] !== 1 || block[5] !== sealed || block[6] !== 0 || block[7] !== 0) {
    throw invalid('block header');
  }
  if (sealed === 0) return block.subarray(8);
  if (block.length < 36) throw invalid('sealed block truncated');
  try {
    const decipher = createDecipheriv('aes-256-gcm', KEY, block.subarray(8, 20));
    decipher.setAuthTag(block.subarray(20, 36));
    return Buffer.concat([decipher.update(block.subarray(36)), decipher.final()]);
  } catch (cause) {
    throw new Error('PBZ_AUTH_FAILED: save authentication failed', { cause });
  }
}

/** @typedef {{name:string, compression:number, sealed:number, uncompressedSize:number,
 * relativeOffset:number, sealedBlockLength:number, payload:Buffer}} PbzSlot */

/** Validate and decode every authenticated slot; input bytes are never modified.
 * @param {Uint8Array} input
 * @returns {Promise<PbzSlot[]>} */
export async function decodePbzs(input) {
  const raw = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (raw.length < 12 || raw.toString('ascii', 0, 4) !== 'PBZS' || raw.readUInt16LE(4) !== 0x0103) {
    throw invalid('outer header/version');
  }
  const count = raw.readUInt16LE(6);
  const directoryLength = raw.readUInt32LE(8);
  const start = 12 + directoryLength;
  if (count < 1 || count > 1024 || directoryLength < 36 || start > raw.length) {
    throw invalid('directory extent/count');
  }
  const directory = unseal(raw.subarray(12, start), 1);
  if (!directory.subarray(0, 12).equals(raw.subarray(0, 12))) throw invalid('header copy');
  const entries = [];
  const names = new Set();
  let cursor = 12, expectedOffset = 0, total = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 2 > directory.length) throw invalid('name length truncated');
    const length = directory.readUInt16LE(cursor); cursor += 2;
    if (!length || cursor + length + 14 > directory.length) throw invalid('directory entry truncated');
    const name = utf8.decode(directory.subarray(cursor, cursor + length)); cursor += length;
    if (names.has(name)) throw invalid('duplicate slot');
    names.add(name);
    const compression = directory[cursor++], sealed = directory[cursor++];
    const uncompressedSize = directory.readUInt32LE(cursor); cursor += 4;
    const relativeOffset = directory.readUInt32LE(cursor); cursor += 4;
    const sealedBlockLength = directory.readUInt32LE(cursor); cursor += 4;
    total += uncompressedSize;
    if (sealed > 1 || relativeOffset !== expectedOffset || sealedBlockLength < 8 ||
        start + relativeOffset + sealedBlockLength > raw.length || uncompressedSize > MAX_SLOT || total > MAX_TOTAL) {
      throw invalid('slot extent/size/flag');
    }
    expectedOffset += sealedBlockLength;
    entries.push({ name, compression, sealed, uncompressedSize, relativeOffset, sealedBlockLength });
  }
  if (cursor !== directory.length || start + expectedOffset !== raw.length) throw invalid('trailing bytes');
  const slots = [];
  for (const entry of entries) {
    const encoded = unseal(raw.subarray(start + entry.relativeOffset, start + entry.relativeOffset + entry.sealedBlockLength), entry.sealed);
    let payload;
    if (entry.compression === 0) payload = encoded;
    else if (entry.compression === 1) payload = inflateSync(encoded, { maxOutputLength: MAX_SLOT });
    else if (entry.compression === 2) {
      wasmReady ??= readFile(new URL('../vendor/oozextract/oozextract_bg.wasm', import.meta.url))
        .then(bytes => initOozextract({ module_or_path: bytes }));
      await wasmReady;
      const extractor = Extractor.new();
      try { payload = Buffer.from(extractor.extract(encoded, entry.uncompressedSize)); }
      finally { extractor.free(); }
    } else throw new Error(`PBZ_UNSUPPORTED_COMPRESSION: ${entry.compression}`);
    if (payload.length !== entry.uncompressedSize) throw invalid('uncompressed size mismatch');
    slots.push({ ...entry, payload });
  }
  return slots;
}

/** Decode a JSON slot using the platform JSON parser; non-JSON special slots are not guessed. */
export function slotJson(slot) {
  return JSON.parse(utf8.decode(slot.payload));
}
