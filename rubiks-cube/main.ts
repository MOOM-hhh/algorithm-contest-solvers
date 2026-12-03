import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import engine from './search.cjs';

const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
engine.initFull();
engine.initPatterns(9);
const bridge = engine.makeBridge();

function retain(cube, answer) {
  if (answer.startsWith('Error')) return;
  const turns = answer.trim().split(/\s+/).filter(Boolean);
  if (!cube.best || turns.length < cube.best.length) cube.best = turns;
}

// First obtain and cache a solution for every cube. Subsequent slices resume that
// cube's search tree and use its existing solution as a strict upper bound.
const cubes = readdirSync(input).sort().map((id) => {
  const text = readFileSync(join(input, id, 'cube.txt'), 'utf8').trim();
  const cube = { id, search: new engine.Search(), best: null, explored: 0 };
  retain(cube, cube.search.solution(text, 22, 12000, 12000));
  cube.explored = cube.search.probe;
  if (!cube.best) throw new Error('No initial solution for ' + id);
  return cube;
});

// Short solutions have little or no score left to recover. Take work from
// those positions and periodically redistribute it to the longer incumbents.
let remaining = cubes.length * 61000;
while (remaining > 0) {
  const active = cubes.filter(cube => cube.best.length > 14 && cube.explored < 190000);
  if (!active.length) break;
  active.sort((left, right) => {
    const priority = cube => (cube.best.length - 13) / Math.sqrt(cube.explored + 1000);
    return priority(right) - priority(left);
  });
  const cube = active[0];
  const slice = Math.min(7000, remaining);
  retain(cube, cube.search.next(slice, slice, 0));
  cube.explored += slice;
  remaining -= slice;
}
for (const cube of cubes) {
  if (cube.best.length > 14) {
    cube.best = bridge(cube.search.urfCubieCube, cube.best, 12, 2, { budget: 5500000 }).best;
  }
}

// Deeper intersections cost much more. Give each remaining long answer one
// orientation at a time. The bound counts gradient expansions, detours and
// pair comparisons; different computers therefore follow identical paths.
let deepBudget = 9000000 * cubes.length;
for (const target of [17, 16, 15]) {
  for (let axis = 0; axis < 6 && deepBudget > 0; axis++) {
    for (const cube of cubes) {
      if (deepBudget <= 0) break;
      if (cube.best.length <= target || (target < 17 && cube.best.length !== target + 1)) continue;
      const result = bridge(cube.search.urfCubieCube, cube.best, 14, 2, {
        axis, firstLength: 13, goal: target, budget: deepBudget,
      });
      cube.best = result.best;
      deepBudget -= result.effort;
    }
  }
}
for (const cube of cubes) {
  mkdirSync(join(output, cube.id), { recursive: true });
  writeFileSync(join(output, cube.id, 'solution.txt'), cube.best.join(' ') + '\n');
}
