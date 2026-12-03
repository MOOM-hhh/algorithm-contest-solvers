import { constants, crc32, deflateRawSync, deflateSync, inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const FILTERS = 5;

function readScreenshot(png) {
  const header = png.subarray(16, 29);
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const compressed = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
      compressed.push(png.subarray(offset + 8, offset + 8 + length));
    }
    offset += length + 12;
  }
  const raw = inflateSync(Buffer.concat(compressed));
  const stride = width * 4;
  const pixels = Buffer.allocUnsafeSlow(stride * height);
  for (let row = 0; row < height; row++) {
    const start = row * (stride + 1);
    if (raw[start] !== 0) throw new Error('Expected unfiltered RGBA contest input');
    raw.copy(pixels, row * stride, start + 1, start + 1 + stride);
  }
  return { header, width, height, pixels };
}

function chunk(name, data = Buffer.alloc(0)) {
  const bytes = Buffer.allocUnsafe(data.length + 12);
  bytes.writeUInt32BE(data.length, 0);
  bytes.write(name, 4, 'ascii');
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, 8 + data.length)), 8 + data.length);
  return bytes;
}

function colourForms(pixels, width) {
  let grey = true;
  let opaque = true;
  let key = -1;
  let palette = new Map();
  const words = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length / 4);
  const ids = new Uint8Array(words.length);
  for (let index = 0, offset = 0; index < words.length; index++, offset += 4) {
    const word = words[index];
    const alpha = pixels[offset + 3];
    grey &&= pixels[offset] === pixels[offset + 1] && pixels[offset] === pixels[offset + 2];
    if (alpha !== 255) {
      opaque = false;
      const rgb = pixels.readUIntBE(offset, 3);
      if (alpha !== 0 || (key !== -1 && key !== rgb)) key = -2;
      else key = rgb;
    }
    if (palette) {
      let entry = palette.get(word);
      if (!entry && palette.size < 256) {
        entry = { id: palette.size, rgb: pixels.subarray(offset, offset + 3), alpha, count: 0 };
        palette.set(word, entry);
      }
      if (entry) {
        entry.count++;
        ids[index] = entry.id;
      } else {
        palette = null;
      }
    }
  }

  const forms = [];
  const colour = grey ? 0 : 2;
  const full = grey ? 4 : 6;
  function direct(type, transparency) {
    const channels = [1, 0, 3, 1, 2, 0, 4][type];
    if (type === 6) return { type, channels, samples: pixels };
    const samples = Buffer.allocUnsafe(words.length * channels);
    for (let i = 0, offset = 0; i < pixels.length; i += 4) {
      samples[offset++] = pixels[i];
      if (type === 2) {
        samples[offset++] = pixels[i + 1];
        samples[offset++] = pixels[i + 2];
      } else if (type === 4) {
        samples[offset++] = pixels[i + 3];
      }
    }
    return { type, channels, samples, transparency };
  }

  if (opaque) {
    forms.push(direct(colour));
  } else {
    if (key >= 0) {
      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset + 3] === 255 && pixels.readUIntBE(offset, 3) === key) {
          key = -2;
          break;
        }
      }
    }
    if (key >= 0) {
      const transparency = grey ? Buffer.from([0, key & 255]) : Buffer.from([0, key >> 16, 0, key >> 8, 0, key & 255]);
      forms.push(direct(colour, transparency));
    }
    forms.push(direct(full));
  }

  if (palette) {
    const entries = [...palette.values()];
    const luminosity = ({ rgb: [r, g, b] }) => r * 77 + g * 150 + b * 29;
    const neighbours = new Uint32Array(entries.length * entries.length);
    for (let i = 0; i < ids.length; i++) {
      const current = ids[i];
      const left = i % width === 0 ? current : ids[i - 1];
      const above = i < width ? current : ids[i - width];
      if (current !== left) {
        neighbours[current * entries.length + left]++;
        neighbours[left * entries.length + current]++;
      }
      if (current !== above) {
        neighbours[current * entries.length + above]++;
        neighbours[above * entries.length + current]++;
      }
    }
    const frequency = [...entries].sort((a, b) => b.count - a.count);
    const walk = [frequency[0]];
    const remaining = frequency.slice(1);
    while (remaining.length > 0) {
      const current = walk.at(-1).id;
      let best = 0;
      for (let i = 1; i < remaining.length; i++) {
        if (neighbours[current * entries.length + remaining[i].id] > neighbours[current * entries.length + remaining[best].id]) best = i;
      }
      walk.push(remaining.splice(best, 1)[0]);
    }

    const seenOrders = new Set();
    for (const order of [entries, frequency, [...entries].sort((a, b) => luminosity(a) - luminosity(b)), walk]) {
      // A stable partition shortens tRNS while preserving each group's order.
      const sorted = [...order.filter(item => item.alpha < 255), ...order.filter(item => item.alpha === 255)];
      const ordering = sorted.map(item => item.id).join(',');
      if (seenOrders.has(ordering)) continue;
      seenOrders.add(ordering);
      const indices = new Uint8Array(entries.length);
      const colors = Buffer.allocUnsafe(3 * sorted.length);
      let alphaCount = 0;
      for (let index = 0; index < sorted.length; index++) {
        const entry = sorted[index];
        indices[entry.id] = index;
        entry.rgb.copy(colors, index * 3);
        if (entry.alpha < 255) alphaCount = index + 1;
      }
      const transparency = alphaCount > 0 ? Buffer.from(sorted.slice(0, alphaCount).map(item => item.alpha)) : undefined;
      const samples = Buffer.allocUnsafe(ids.length);
      for (let i = 0; i < ids.length; i++) samples[i] = indices[ids[i]];
      forms.push({ type: 3, channels: 1, samples, colors, transparency });
    }
  }
  return forms;
}

function filterBank(samples, width, height, channels) {
  const rowBytes = width * channels;
  const stride = rowBytes + 1;
  const buffers = Array.from({ length: FILTERS }, () => Buffer.allocUnsafe(height * stride));
  const [none, sub, up, average, paeth] = buffers;
  for (let row = 0; row < height; row++) {
    const input = row * rowBytes;
    const output = row * stride;
    for (let kind = 0; kind < FILTERS; kind++) buffers[kind][output] = kind;
    samples.copy(none, output + 1, input, input + rowBytes);
    for (let x = 0; x < rowBytes; x++) {
      const value = samples[input + x];
      const left = x >= channels ? samples[input + x - channels] : 0;
      const above = row ? samples[input + x - rowBytes] : 0;
      const corner = row && x >= channels ? samples[input + x - rowBytes - channels] : 0;
      const out = output + x + 1;
      const dl = Math.abs(above - corner);
      const da = Math.abs(left - corner);
      const dc = Math.abs(above + left - 2 * corner);
      sub[out] = value - left;
      up[out] = value - above;
      average[out] = value - ((left + above) >>> 1);
      paeth[out] = value - (dl <= da && dl <= dc ? left : da <= dc ? above : corner);
    }
  }
  return buffers;
}

function scoresOf(bank, stride, height) {
  const abs = new Float64Array(height * FILTERS);
  const entropy = new Float64Array(abs.length);
  const pairs = new Float64Array(abs.length);
  const hist = new Uint16Array(256);
  const stamps = new Uint16Array(65536);
  const logCounts = Float64Array.from({ length: stride }, (_, n) => n > 0 ? n * Math.log2(n) : 0);
  for (let filter = 0; filter < FILTERS; filter++) {
    const bytes = bank[filter];
    for (let row = 0; row < height; row++) {
      hist.fill(0);
      const index = row * FILTERS + filter;
      const begin = row * stride + 1;
      let last = bytes[begin];
      let sum = 0;
      let distinct = 0;
      let transitions = 0;
      for (let i = begin; i < begin + stride - 1; i++) {
        const byte = bytes[i];
        hist[byte]++;
        sum += Math.min(byte, 256 - byte);
        const pair = last * 256 + byte;
        if (stamps[pair] !== index + 1) {
          stamps[pair] = index + 1;
          distinct++;
        }
        transitions += Number(byte !== last);
        last = byte;
      }
      let concentration = 0;
      for (const count of hist) concentration += logCounts[count];
      abs[index] = sum;
      entropy[index] = logCounts[stride - 1] - concentration;
      pairs[index] = distinct * 16 + transitions;
    }
  }
  return [abs, entropy, pairs];
}

function rowPath(cost, height, switchCost, mask = 31) {
  const parents = new Uint8Array(height * FILTERS);
  let previous = new Float64Array(FILTERS);
  let current = new Float64Array(FILTERS);
  for (let row = 0; row < height; row++) {
    let minFilter = 0;
    for (let kind = 1; kind < FILTERS; kind++) if (previous[kind] < previous[minFilter]) minFilter = kind;
    for (let kind = 0; kind < FILTERS; kind++) {
      const index = row * FILTERS + kind;
      const change = previous[minFilter] + switchCost < previous[kind];
      parents[index] = change ? minFilter : kind;
      current[kind] = (mask & (1 << kind)) ? cost[index] + (change ? previous[minFilter] + switchCost : previous[kind]) : Infinity;
    }
    [previous, current] = [current, previous];
  }
  let kind = 0;
  for (let i = 1; i < FILTERS; i++) if (previous[i] < previous[kind]) kind = i;
  const path = new Uint8Array(height);
  for (let row = height - 1; row >= 0; row--) {
    path[row] = kind;
    kind = parents[row * FILTERS + kind];
  }
  return path;
}

function joinRows(bank, path, stride) {
  const output = Buffer.allocUnsafe(path.length * stride);
  for (let row = 0; row < path.length; row++) {
    const offset = row * stride;
    bank[path[row]].copy(output, offset, offset, offset + stride);
  }
  return output;
}

function searchFilters(form, width, height) {
  const stride = width * form.channels + 1;
  const bank = filterBank(form.samples, width, height, form.channels);
  const [abs, entropy, pairs] = scoresOf(bank, stride, height);
  const seen = new Set();
  const candidates = [];
  const overhead = (form.colors ? form.colors.length + 12 : 0) + (form.transparency ? form.transparency.length + 12 : 0);
  function tryRows(rows) {
    const id = rows.toString('base64');
    if (seen.has(id)) return;
    seen.add(id);
    const data = joinRows(bank, rows, stride);
    const compressed = deflateSync(data, { level: 6, memLevel: 9 });
    candidates.push({ form, data, compressed, size: compressed.length + overhead, overhead });
    candidates.sort((a, b) => a.size - b.size);
    if (candidates.length > 2) candidates.pop();
  }

  for (let kind = 0; kind < FILTERS; kind++) tryRows(Buffer.alloc(height, kind));
  tryRows(Buffer.from(rowPath(abs, height, 0)));
  tryRows(Buffer.from(rowPath(entropy, height, 0)));
  tryRows(Buffer.from(rowPath(entropy, height, 320)));
  tryRows(Buffer.from(rowPath(pairs, height, 0)));
  tryRows(Buffer.from(rowPath(pairs, height, 240, 23)));
  return candidates;
}

function refineRows(candidate, width, height, blockRows, level) {
  const stride = width * candidate.form.channels + 1;
  const bank = filterBank(candidate.form.samples, width, height, candidate.form.channels);
  const data = Buffer.from(candidate.data);
  const blockBytes = blockRows * stride;
  for (let start = 0; start < data.length; start += blockBytes) {
    const stop = Math.min(start + blockBytes, data.length);
    const end = Math.min(stop + 2 * stride, data.length);
    const dictionary = data.subarray(Math.max(0, start - 32768), start);
    const options = { level, dictionary, memLevel: 8 };
    const initial = data.subarray(start, end);
    let bestSize = deflateRawSync(initial, options).length;
    let bestFilter = -1;
    const trial = Buffer.from(initial);
    for (let filter = 0; filter < FILTERS; filter++) {
      bank[filter].copy(trial, 0, start, stop);
      if (trial.equals(initial)) continue;
      const size = deflateRawSync(trial, options).length;
      if (size < bestSize) {
        bestFilter = filter;
        bestSize = size;
      }
    }
    if (bestFilter >= 0) bank[bestFilter].copy(data, start, start, stop);
  }
  return { ...candidate, data };
}

export function shrink(png) {
  const { header, width, height, pixels } = readScreenshot(png);
  let finalists = [];
  for (const form of colourForms(pixels, width)) {
    finalists = finalists.concat(searchFilters(form, width, height));
    finalists.sort((a, b) => a.size - b.size);
    finalists = finalists.slice(0, 2);
  }
  let winner = finalists[0];
  const refined = [refineRows(finalists[0], width, height, 12, 4), refineRows(finalists[0], width, height, 32, 5)];
  for (const candidate of [...finalists, ...refined]) {
    const settings = candidate === finalists[0] ? [[8, 8, 0], [9, 9, 0], [9, 9, constants.Z_FILTERED]] : [[9, 9, 0]];
    for (const [level, memLevel, strategy] of settings) {
      const compressed = deflateSync(candidate.data, { level, memLevel, strategy });
      const size = compressed.length + candidate.overhead;
      if (size < winner.size) winner = { form: candidate.form, compressed, size };
    }
  }
  const ihdr = Buffer.from(header);
  ihdr[9] = winner.form.type;
  const parts = [PNG_SIGNATURE, chunk('IHDR', ihdr)];
  if (winner.form.colors) parts.push(chunk('PLTE', winner.form.colors));
  if (winner.form.transparency) parts.push(chunk('tRNS', winner.form.transparency));
  parts.push(chunk('IDAT', winner.compressed), chunk('IEND'));
  return Buffer.concat(parts);
}
