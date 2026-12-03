import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import engine from '../rubiks-cube/search.cjs';
import { run } from '../text-diff/solve.js';
import { shrink } from '../png-compression/png.mjs';

test('the cube entry point solves the example scramble', t => {
  const temp = realpathSync(tmpdir());
  const output = mkdtempSync(join(temp, 'contest-cube-test-'));
  t.after(() => {
    if (dirname(output) === temp && basename(output).startsWith('contest-cube-test-')) {
      rmSync(output, { recursive: true, force: true });
    }
  });
  const input = fileURLToPath(new URL('../examples/rubiks-cube', import.meta.url));
  const entry = fileURLToPath(new URL('../rubiks-cube/main.ts', import.meta.url));
  execFileSync(process.execPath, [entry], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: input, MAKEFUN_OUTPUT_DIR: output },
    timeout: 60_000,
  });
  const moves = readFileSync(join(output, 'i001', 'solution.txt'), 'utf8').trim();
  const expected = [...'URFDLB'].map(face => face.repeat(9)).join('');
  assert.ok(moves.split(/\s+/).length <= 3);
  engine.initFull();
  assert.equal(engine.fromScramble(`R U F2 ${moves}`), expected);
});

test('the Myers solver writes a shortest replacement patch', () => {
  const patch = run({ old: 'alpha\nbeta\n', new: 'alpha\ngamma\n' });
  assert.equal(patch, 'makefun-diff/1 old=2 new=2 hunks=1 deleted=1 inserted=1\n@ 1 2 1 2\n=alpha\n-beta\n+gamma\n');
  assert.equal(run({ old: 'same', new: 'same' }), 'makefun-diff/1 old=1 new=1 hunks=0 deleted=0 inserted=0\n');
});

const signature = Buffer.from('89504e470d0a1a0a', 'hex');

function pngChunk(name, bytes = Buffer.alloc(0)) {
  const chunk = Buffer.alloc(bytes.length + 12);
  chunk.writeUInt32BE(bytes.length);
  chunk.write(name, 4, 'ascii');
  bytes.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

function paeth(left, up, upperLeft) {
  const estimate = left + up - upperLeft;
  const a = Math.abs(estimate - left), b = Math.abs(estimate - up), c = Math.abs(estimate - upperLeft);
  if (a <= b && a <= c) return left;
  return b <= c ? up : upperLeft;
}

test('PNG recompression preserves every RGBA byte', () => {
  const width = 17, height = 17, stride = width * 4;
  // More than 256 unique colors and partially transparent pixels keep this fixture in RGBA.
  const pixels = Buffer.alloc(stride * height);
  for (let i = 0; i < width * height; i++) {
    pixels.set([i & 255, i >>> 8, 37, 128 + i % 17], i * 4);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  const unfiltered = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row++) pixels.copy(unfiltered, row * (stride + 1) + 1, row * stride, (row + 1) * stride);
  const input = Buffer.concat([
    signature, pngChunk('IHDR', header), pngChunk('IDAT', deflateSync(unfiltered, { level: 0 })), pngChunk('IEND'),
  ]);
  const output = shrink(input);
  assert.ok(output.length < input.length);
  assert.deepEqual(output.subarray(0, 8), signature);
  assert.deepEqual(output.subarray(16, 29), header);
  const compressed = [];
  for (let offset = 8; offset < output.length;) {
    const length = output.readUInt32BE(offset);
    if (output.toString('ascii', offset + 4, offset + 8) === 'IDAT') compressed.push(output.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const filtered = inflateSync(Buffer.concat(compressed));
  assert.equal(filtered.length, unfiltered.length);
  const decoded = Buffer.alloc(pixels.length);
  for (let row = 0; row < height; row++) {
    const start = row * (stride + 1);
    const filter = filtered[start];
    assert.ok(filter <= 4);
    for (let x = 0; x < stride; x++) {
      const i = row * stride + x;
      const left = x >= 4 ? decoded[i - 4] : 0;
      const up = row ? decoded[i - stride] : 0;
      const upperLeft = row && x >= 4 ? decoded[i - stride - 4] : 0;
      const prediction = [0, left, up, (left + up) >>> 1, paeth(left, up, upperLeft)][filter];
      decoded[i] = filtered[start + x + 1] + prediction;
    }
  }
  assert.deepEqual(decoded, pixels);
});
