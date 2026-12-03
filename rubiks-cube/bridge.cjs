'use strict';

// Seek solutions A B W^-1, where B uses only the ten moves of a two-phase
// subgroup H. The left coset H W^-1 C equals H A^-1. Right multiplication by
// the input cube C acts independently on twist, flip and slice coordinates.
// Scan each distinct shallow coset once, then recover actual words only when
// its image is also close enough to H.
function makeBridge(Cube, moves, axisMap, symMove, patterns, finish) {
  const { twistMove, flipMove, sliceMove, twistConj, edgeClass, values } = patterns;
  const balls = patterns.smallBalls(6);
  const gradient = patterns.gradientMaps(symMove);
  const turns = ['U', 'R', 'F', 'D', 'L', 'B'].flatMap(f => [f, f + '2', f + "'"]);
  const inverse = m => Math.floor(m / 3) * 3 + 2 - (m % 3);
  const pos = new Cube(), dest = new Cube();
  const allowed = new Uint32Array(7);
  for (let face = 0; face < 7; face++) {
    allowed[face] = 0x3ffff;
    if (face < 6) allowed[face] ^= 7 << (face * 3);
    if (face >= 3 && face < 6) allowed[face] ^= 7 << ((face - 3) * 3);
  }
  function multiply(left, right, dst) {
    Cube.CornMult(left, right, dst);
    Cube.EdgeMult(left, right, dst);
  }
  const identity = new Cube();
  const p2Turns = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  const cornerBound = new Uint8Array(1 << 21).fill(255);
  const queue = new Uint32Array(40320);
  const positions = new Uint8Array(8);
  const cornerKey = (a, b) =>
    (a[b[0] & 7] & 7) | ((a[b[1] & 7] & 7) << 3) | ((a[b[2] & 7] & 7) << 6) |
    ((a[b[3] & 7] & 7) << 9) | ((a[b[4] & 7] & 7) << 12) |
    ((a[b[5] & 7] & 7) << 15) | ((a[b[6] & 7] & 7) << 18);
  queue[0] = cornerKey(identity.ca, identity.ca);
  cornerBound[queue[0]] = 0;
  for (let head = 0, tail = 1; head < tail; head++) {
    let key = queue[head];
    const d = cornerBound[key] + 1;
    let last = 28;
    for (let j = 0; j < 7; j++, key >>>= 3) last -= (positions[j] = key & 7);
    positions[7] = last;
    for (const m of p2Turns) {
      const next = cornerKey(positions, moves[m].ca);
      if (cornerBound[next] < 255) continue;
      cornerBound[next] = d;
      queue[tail++] = next;
    }
  }

  const left = [], right = [];
  let effort = 0;
  const offsets = [0, 1, 19, 343, 6175];
  const radix = 18 ** 4;
  const words = offsets[4] + radix;
  function permutationBlocks(kind, n) {
    const forward = new Uint8Array(words * n);
    const reverse = new Uint8Array(words * n);
    for (let j = 0; j < n; j++) forward[j] = reverse[j] = j;
    for (let k = 1; k <= 4; k++) {
      for (let w = 0; w < 18 ** k; w++) {
        const prev = (offsets[k - 1] + Math.floor(w / 18)) * n;
        const off = (offsets[k] + w) * n;
        const turn = moves[w % 18][kind];
        for (let j = 0; j < n; j++) {
          const piece = forward[prev + (turn[j] & 15)];
          forward[off + j] = piece;
          reverse[off + piece] = j;
        }
      }
    }
    return { forward, reverse, n, kind };
  }
  const cornerBlocks = permutationBlocks('ca', 8);
  const edgeBlocks = permutationBlocks('ea', 12);
  function materialize(out, word, length, source, backward, blocks) {
    const { forward, reverse, n, kind } = blocks;
    const a = word % radix;
    const rest = Math.floor(word / radix), b = rest % radix, c = Math.floor(rest / radix);
    const ia = (offsets[Math.min(length, 4)] + a) * n;
    const ib = (offsets[Math.min(Math.max(length - 4, 0), 4)] + b) * n;
    const ic = (offsets[Math.max(length - 8, 0)] + c) * n;
    const dst = out[kind];
    if (backward) {
      for (let j = 0; j < n; j++) dst[j] = reverse[ia + reverse[ib + reverse[ic + j]]];
    } else {
      const input = source[kind];
      for (let j = 0; j < n; j++) dst[j] = input[forward[ic + forward[ib + forward[ia + j]]]] & 15;
    }
  }
  function edges(entry, length, source, backward) {
    if (!entry.hasEdges) {
      materialize(entry.cube, entry.word, length, source, backward, edgeBlocks);
      entry.hasEdges = true;
    }
  }
  function gather(t, f, s, d, lower, source, backward, pool) {
    let count = 0;
    function emit(word) {
      const entry = pool[count] || (pool[count] = { cube: new Cube(), word: 0, hasEdges: false });
      entry.word = word;
      entry.hasEdges = false;
      materialize(entry.cube, word, d, source, backward, cornerBlocks);
      count++;
    }
    if (d === 0) { emit(0); return 1; }
    function descend(t, f, s, remaining, lower, last, word) {
      if (!lower && remaining < 5) return;
      const steep = remaining === lower;
      effort += steep ? 1 : 6;
      let mask = steep ? gradient(t, f, s, lower) & allowed[last] : allowed[last];
      while (mask) {
        const bit = mask & -mask;
        mask ^= bit;
        const m = 31 - Math.clz32(bit);
        const nt = twistMove[t * 18 + m], nf = flipMove[f * 18 + m], ns = sliceMove[s * 18 + m];
        const nextBound = steep ? lower - 1 : patterns.distance(nt, nf, ns);
        if (nextBound >= remaining) continue;
        const code = word * 18 + m;
        if (remaining === 1) {
          emit(code);
        } else {
          descend(nt, nf, ns, remaining - 1, nextBound, (m / 3) | 0, code);
        }
      }
    }
    descend(t, f, s, d, lower, 6, 0);
    return count;
  }
  function unpack(code, length) {
    const seq = new Array(length);
    for (let i = length - 1; i >= 0; i--) {
      seq[i] = code % 18;
      code = Math.floor(code / 18);
    }
    return seq;
  }
  const twistImage = new Uint16Array(2187), flipImage = new Uint16Array(2048);
  const sliceImage = new Uint16Array(495), edgeImage = new Uint32Array(495 * 2048);
  function imageOf(cube) {
    for (let i = 0; i < 2187; i++) {
      pos.setTwst(i);
      Cube.CornMult(pos, cube, dest);
      twistImage[i] = dest.getTwst();
    }
    for (let i = 0; i < 2048; i++) {
      pos.setFlip(i);
      Cube.EdgeMult(pos, cube, dest);
      flipImage[i] = dest.getFlip();
    }
    for (let i = 0; i < 495; i++) {
      pos.setSlice(i);
      Cube.EdgeMult(pos, cube, dest);
      sliceImage[i] = dest.getSlice();
      const target = sliceImage[i] * 2048;
      for (let f = 0; f < 2048; f++) edgeImage[i * 2048 + f] = edgeClass[target + flipImage[f]];
    }
  }
  return function bridge(roots, seed, outsideLimit, slack = 0, options = {}) {
    let best = seed;
    let bound = seed.length;
    let hits = 0, pairs = 0, filtered = 0;
    effort = 0;
    const from = options.axis ?? 0, to = options.axis === undefined ? 6 : from + 1;
    const initial = options.firstLength ?? 0;
    const stopAt = options.goal ?? 0;
    const budget = options.budget ?? Infinity;
    for (let axis = from; axis < to; axis++) {
      const cube = roots[axis];
      imageOf(cube);
      for (let p = 0; p < balls.length && p * 2 <= outsideLimit; p++) {
        const ball = balls[p];
        for (let i = 0; i < ball.length; i++) {
          const raw = ball[i];
          const edge = raw >>> 12;
          const t = raw & 4095;
          const tt = twistImage[t];
          const info = edgeImage[edge];
          const q = values[(info >>> 4) * 2187 + twistConj[tt * 16 + (info & 15)]];
          if (p + q > outsideLimit || p + q >= bound || q < p || (q === p && axis >= 3)) continue;
          if (effort >= budget) return { best, hits, pairs, filtered, effort };
          hits++;
          const s = edge >>> 11, f = edge & 2047;
          for (let plen = p; plen <= p + slack && plen + q <= outsideLimit; plen++) {
            const nw = gather(t, f, s, plen, p, identity, true, left);
            for (let qlen = q; qlen <= q + slack && plen + qlen <= outsideLimit; qlen++) {
              if (plen + qlen < initial) continue;
              const na = gather(tt, flipImage[f], sliceImage[s], qlen, q, cube, false, right);
              effort += (nw * na + 7) >>> 3;
              for (let w = 0; w < nw; w++) {
                for (let a = 0; a < na; a++) {
                  pairs++;
                  const cap = bound - plen - qlen - 1;
                  if (cornerBound[cornerKey(left[w].cube.ca, right[a].cube.ca)] > cap) continue;
                  filtered++;
                  edges(left[w], plen, identity, true);
                  edges(right[a], qlen, cube, false);
                  multiply(left[w].cube, right[a].cube, dest);
                  const middle = finish(dest, cap);
                  if (!middle) continue;
                  const local = unpack(right[a].word, qlen).concat(middle, unpack(left[w].word, plen).reverse().map(inverse));
                  const world = local.map(m => axisMap[axis][m]);
                  if (axis >= 3) world.reverse();
                  best = world.map(m => turns[m]);
                  bound = best.length;
                  if (bound <= stopAt) return { best, hits, pairs, filtered, effort };
                }
              }
            }
          }
        }
      }
    }
    return { best, hits, pairs, filtered, effort };
  };
}

module.exports = makeBridge;
