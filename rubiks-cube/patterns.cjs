'use strict';

// The first Kociemba subgroup has 2,217,093,120 cosets. Combine edge flips
// with the E-slice before removing the 16 symmetries that preserve the U/D
// axis. Corner twists then distinguish the states within each edge class.
// All distances are generated from the solved cube during this run.
const TWISTS = 2187;
const FLIPS = 2048;
const SLICES = 495;
const EDGE_CLASSES = 64430;
const MOVES = 18;

function makePatterns(Cube, moveCubes, sliceMove, inverseSym, radius) {
  const a = new Cube();
  const b = new Cube();
  const twistMove = new Uint16Array(TWISTS * MOVES);
  const flipMove = new Uint16Array(FLIPS * MOVES);
  const twistConj = new Uint16Array(TWISTS * 16);
  const flipLinear = new Uint16Array(FLIPS * 16);
  const sliceConj = new Uint16Array(SLICES * 16);
  const flipOffset = new Uint16Array(SLICES * 16);
  for (let t = 0; t < TWISTS; t++) {
    a.setTwst(t);
    for (let m = 0; m < MOVES; m++) {
      Cube.CornMult(a, moveCubes[m], b);
      twistMove[t * MOVES + m] = b.getTwst();
    }
    for (let sym = 0; sym < 16; sym++) {
      Cube.CornConjugate(a, sym, b);
      twistConj[t * 16 + sym] = b.getTwst();
    }
  }
  for (let f = 0; f < FLIPS; f++) {
    a.setFlip(f);
    for (let m = 0; m < MOVES; m++) {
      Cube.EdgeMult(a, moveCubes[m], b);
      flipMove[f * MOVES + m] = b.getFlip();
    }
    for (let sym = 0; sym < 16; sym++) {
      Cube.EdgeConjugate(a, sym, b);
      flipLinear[f * 16 + sym] = b.getFlip();
    }
  }
  // A symmetry permutes the eleven independent flip bits. Its additive
  // offset depends only on which positions hold the four slice edges.
  for (let slice = 0; slice < SLICES; slice++) {
    a.setSlice(slice);
    a.setFlip(0);
    for (let sym = 0; sym < 16; sym++) {
      Cube.EdgeConjugate(a, sym, b);
      sliceConj[slice * 16 + sym] = b.getSlice();
      flipOffset[slice * 16 + sym] = b.getFlip();
    }
  }
  const edgeClass = new Int32Array(SLICES * FLIPS).fill(-1);
  const representatives = new Uint32Array(EDGE_CLASSES);
  const stabilizer = new Uint16Array(EDGE_CLASSES);
  let count = 0;
  for (let raw = 0; raw < edgeClass.length; raw++) {
    if (edgeClass[raw] >= 0) continue;
    const slice = (raw >>> 11) * 16;
    const flip = (raw & 2047) * 16;
    representatives[count] = raw;
    for (let sym = 15; sym >= 0; sym--) {
      const reflected = (sliceConj[slice + sym] << 11) |
                        (flipLinear[flip + sym] ^ flipOffset[slice + sym]);
      edgeClass[reflected] = count * 16 + inverseSym[sym];
      if (reflected === raw && sym) stabilizer[count] |= 1 << sym;
    }
    count++;
  }
  if (count !== EDGE_CLASSES) throw new Error('Invalid edge symmetry partition: ' + count);

  // For each transition store its destination edge bucket and the lookup that
  // both moves and reorients an arbitrary corner twist into that bucket.
  const bucket = new Uint32Array(EDGE_CLASSES * MOVES);
  const transform = new Uint32Array(EDGE_CLASSES * MOVES);
  const twisted = new Uint16Array(MOVES * 16 * TWISTS);
  for (let m = 0; m < MOVES; m++) {
    for (let sym = 0; sym < 16; sym++) {
      const off = (m * 16 + sym) * TWISTS;
      for (let t = 0; t < TWISTS; t++) {
        twisted[off + t] = twistConj[twistMove[t * MOVES + m] * 16 + sym];
      }
    }
  }
  for (let e = 0; e < EDGE_CLASSES; e++) {
    const raw = representatives[e];
    const s = (raw >>> 11) * MOVES;
    const f = (raw & 2047) * MOVES;
    for (let m = 0; m < MOVES; m++) {
      const packed = edgeClass[(sliceMove[s + m] << 11) + flipMove[f + m]];
      bucket[e * MOVES + m] = (packed >>> 4) * TWISTS;
      transform[e * MOVES + m] = (m * 16 + (packed & 15)) * TWISTS;
    }
  }

  const values = new Uint8Array(EDGE_CLASSES * TWISTS).fill(radius + 1);
  values[0] = 0;
  let frontier = [0];
  const layers = [frontier];
  for (let depth = 1; depth <= Math.min(7, radius); depth++) {
    const next = [];
    for (const id of frontier) {
      const e = (id / TWISTS) | 0;
      const t = id - e * TWISTS;
      for (let i = e * MOVES; i < (e + 1) * MOVES; i++) {
        const base = bucket[i];
        const tx = twisted[transform[i] + t];
        if (values[base + tx] <= depth) continue;
        values[base + tx] = depth;
        next.push(base + tx);
        let mask = stabilizer[(base / TWISTS) | 0];
        while (mask) {
          const bit = mask & -mask;
          mask ^= bit;
          const other = base + twistConj[tx * 16 + 31 - Math.clz32(bit)];
          if (values[other] <= depth) continue;
          values[other] = depth;
          next.push(other);
        }
      }
    }
    frontier = next;
    layers.push(frontier);
  }
  // Once the frontier becomes dense, group source twists by edge bucket.
  // Each inner loop then reads or writes only a few contiguous memory pages.
  const candidates = new Uint16Array(TWISTS);
  for (let depth = 8; depth <= radius; depth++) {
    const reverse = depth >= 10;
    const select = reverse ? radius + 1 : depth - 1;
    for (let e = 0, base = 0; e < EDGE_CLASSES; e++, base += TWISTS) {
      let n = 0;
      for (let t = 0; t < TWISTS; t++) {
        if (values[base + t] === select) candidates[n++] = t;
      }
      if (!n) continue;
      for (let i = e * MOVES; i < (e + 1) * MOVES && n; i++) {
        const dst = bucket[i];
        const off = transform[i];
        if (reverse) {
          let remaining = 0;
          for (let j = 0; j < n; j++) {
            const t = candidates[j];
            if (values[dst + twisted[off + t]] === depth - 1) {
              values[base + t] = depth;
            } else {
              candidates[remaining++] = t;
            }
          }
          n = remaining;
        } else {
          for (let j = 0; j < n; j++) {
            const pos = dst + twisted[off + candidates[j]];
            if (values[pos] > depth) values[pos] = depth;
          }
        }
      }
    }
    if (!reverse) {
      for (let e = 0, base = 0; e < EDGE_CLASSES; e++, base += TWISTS) {
        let mask = stabilizer[e];
        while (mask) {
          const bit = mask & -mask;
          mask ^= bit;
          const sym = 31 - Math.clz32(bit);
          for (let t = 0; t < TWISTS; t++) {
            if (values[base + t] === depth) values[base + twistConj[t * 16 + sym]] = depth;
          }
        }
      }
    }
  }
  function distance(t, f, s) {
    const packed = edgeClass[(s << 11) + f];
    return values[(packed >>> 4) * TWISTS + twistConj[t * 16 + (packed & 15)]];
  }
  function smallBalls(maxDepth) {
    const counts = new Uint8Array(EDGE_CLASSES);
    const forms = new Uint32Array(EDGE_CLASSES * 16);
    for (let raw = 0; raw < edgeClass.length; raw++) {
      const e = edgeClass[raw] >>> 4;
      forms[e * 16 + counts[e]++] = raw;
    }
    return layers.slice(0, maxDepth + 1).map(layer => {
      let size = 0;
      for (const id of layer) size += counts[(id / TWISTS) | 0];
      const ball = new Uint32Array(size);
      let at = 0;
      for (const id of layer) {
        const e = (id / TWISTS) | 0;
        const canonicalTwist = id - e * TWISTS;
        for (let j = 0; j < counts[e]; j++) {
          const raw = forms[e * 16 + j];
          const sym = inverseSym[edgeClass[raw] & 15];
          ball[at++] = (raw << 12) | twistConj[canonicalTwist * 16 + sym];
        }
      }
      return ball.sort();
    });
  }
  function gradientMaps(symMove) {
    const size = 1 << 21;
    const keys = new Uint32Array(size);
    const masks = new Uint32Array(size);
    const hash = id => (Math.imul(id, 0x9e3779b1) >>> 11) & (size - 1);
    for (let d = 1; d < layers.length; d++) {
      for (const id of layers[d]) {
        const e = (id / TWISTS) | 0;
        const t = id - e * TWISTS;
        let mask = 0;
        for (let m = 0; m < MOVES; m++) {
          const i = e * MOVES + m;
          if (values[bucket[i] + twisted[transform[i] + t]] === d - 1) mask |= 1 << m;
        }
        let i = hash(id);
        while (keys[i]) i = (i + 1) & (size - 1);
        keys[i] = id + 1;
        masks[i] = mask;
      }
    }
    const permute = new Uint32Array(16 * 2 * 512);
    for (let sym = 0; sym < 16; sym++) {
      for (let part = 0; part < 2; part++) {
        const off = (sym * 2 + part) * 512;
        for (let mask = 1; mask < 512; mask++) {
          const bit = mask & -mask;
          permute[off + mask] = permute[off + (mask ^ bit)] |
                               (1 << symMove[sym][part * 9 + 31 - Math.clz32(bit)]);
        }
      }
    }
    return function gradient(t, f, s, d) {
      if (d < layers.length) {
        const info = edgeClass[(s << 11) + f];
        const sym = info & 15;
        const id = (info >>> 4) * TWISTS + twistConj[t * 16 + sym];
        let i = hash(id);
        while (keys[i] !== id + 1) i = (i + 1) & (size - 1);
        const mask = masks[i];
        return permute[sym * 1024 + (mask & 511)] | permute[sym * 1024 + 512 + (mask >>> 9)];
      }
      let mask = 0;
      for (let m = 0; m < MOVES; m++) {
        if (distance(twistMove[t * MOVES + m], flipMove[f * MOVES + m], sliceMove[s * MOVES + m]) < d) mask |= 1 << m;
      }
      return mask;
    };
  }
  return { distance, twistMove, flipMove, sliceMove, edgeClass, twistConj, values, smallBalls, gradientMaps };
}

module.exports = makePatterns;
