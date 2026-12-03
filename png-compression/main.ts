import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { shrink } from './png.mjs';

const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (let index = 1; index <= 8; index++) {
  const id = `i${String(index).padStart(3, '0')}`;
  const destination = join(output, id);
  const image = readFileSync(join(input, id, 'image.png'));
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(destination, 'image.png'), shrink(image));
}
