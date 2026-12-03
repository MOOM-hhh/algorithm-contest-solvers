import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const [kitArgument, phase = 'practice', ...extra] = process.argv.slice(2);
const usage = 'Usage: node benchmarks/cube.mjs <unpacked official kit> [practice|final]';
if (kitArgument === '--help') {
  console.log(usage);
  process.exit(0);
}
if (!kitArgument || !['practice', 'final'].includes(phase) || extra.length) throw new Error(usage);

const kit = realpathSync(kitArgument);
const datasetPath = phase === 'final' ? 'reveal/scored-0' : 'practice';
const manifest = JSON.parse(readFileSync(join(kit, 'kit.json'), 'utf8'));
const scorePath = 'program/scorer/score.ts';
const referencePath = `${datasetPath}/reference/manifest.json`;
const selected = manifest.files.filter(file => file.path.startsWith(`${datasetPath}/`) || file.path.startsWith('program/scorer/'));
const listedPaths = new Set(selected.map(file => file.path));
if (!listedPaths.has(scorePath) || !listedPaths.has(referencePath)) throw new Error(`This kit does not include ${phase} data and its scorer.`);

for (const file of selected) {
  const absolute = realpathSync(resolve(kit, file.path));
  const inside = relative(kit, absolute);
  if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`Kit path escapes its directory: ${file.path}`);
  }
  const bytes = readFileSync(absolute);
  if (bytes.length !== file.size || createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
    throw new Error(`Kit integrity check failed: ${file.path}`);
  }
}

function run(entry, environment, timeout) {
  const start = performance.now();
  const childEnv = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot, ...environment } : environment;
  const child = spawnSync(process.execPath, [entry], {
    env: childEnv, timeout, encoding: 'utf8', windowsHide: true,
  });
  if (child.error) throw new Error(`Unable to finish ${basename(entry)}: ${child.error.message}`, { cause: child.error });
  if (child.status !== 0) throw new Error(`${basename(entry)} failed: ${child.stderr.trim() || child.signal || child.status}`);
  return Math.round(performance.now() - start);
}

const temp = realpathSync(tmpdir());
const work = mkdtempSync(join(temp, 'rubiks-cube-benchmark-'));
try {
  const answers = join(work, 'answers');
  mkdirSync(answers);
  const dataset = join(kit, datasetPath);
  const solver = fileURLToPath(new URL('../rubiks-cube/main.ts', import.meta.url));
  const elapsedMs = run(solver, {
    MAKEFUN_INPUT_DIR: join(dataset, 'input'), MAKEFUN_OUTPUT_DIR: answers,
  }, 120_000);
  run(join(kit, scorePath), {
    MAKEFUN_REFERENCE_DIR: join(dataset, 'reference'), MAKEFUN_OUTPUT_DIR: answers, MAKEFUN_SCORES_DIR: work,
  }, 15_000);
  const scores = JSON.parse(readFileSync(join(work, 'scores.json'), 'utf8'));
  const checks = JSON.parse(readFileSync(join(work, 'checks.json'), 'utf8'));
  const solved = checks.filter(check => check.earned > 0).length;
  console.log(JSON.stringify({ phase, score: scores.score, solved, total: scores.instances, elapsedMs }, null, 2));
} finally {
  if (dirname(work) === temp && basename(work).startsWith('rubiks-cube-benchmark-')) rmSync(work, { recursive: true, force: true });
}
