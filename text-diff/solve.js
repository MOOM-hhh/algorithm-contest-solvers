function lines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

function encode(tokens, start, end, ids) {
  const encoded = new Int32Array(end - start);
  for (let index = start; index < end; index++) {
    const line = tokens[index];
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size + 1;
      ids.set(line, id);
    }
    encoded[index - start] = id;
  }
  return encoded;
}

function shortestPath(oldIds, newIds) {
  const oldLength = oldIds.length;
  const newLength = newIds.length;
  // Row d stores the endpoint and the last edit for k = 2*j - d at index j + 1.
  // Zero marks an unreachable diagonal. The low bit marks a deletion.
  const origin = new Int32Array(3);
  origin[1] = 2;
  const trace = [origin];
  for (let distance = 1; distance <= oldLength + newLength; distance++) {
    const previous = trace[distance - 1];
    const row = new Int32Array(distance + 3);
    trace.push(row);

    for (let index = 0, diagonal = -distance; index <= distance; index++, diagonal += 2) {
      const left = previous[index];
      const right = previous[index + 1];
      const remove = left > 0 && (left >> 1) <= oldLength ? left >> 1 : -1;
      const add = (right >> 1) - 1;
      const insert = right > 0 && add - diagonal <= newLength ? add : -1;
      if (remove < 0 && insert < 0) continue;

      const deletion = remove >= insert;
      let oldEnd = deletion ? remove : insert;
      let newEnd = oldEnd - diagonal;
      while (oldEnd < oldLength && newEnd < newLength && oldIds[oldEnd] === newIds[newEnd]) {
        oldEnd++;
        newEnd++;
      }
      row[index + 1] = ((oldEnd + 1) << 1) | Number(deletion);
      if (oldEnd === oldLength && newEnd === newLength) return [trace, index];
    }
  }
  throw new Error('Diff search failed to reach both endpoints');
}

function collectChanges(trace, lastIndex, prefix) {
  const changes = [];
  let index = lastIndex;
  let change;
  for (let distance = trace.length - 1; distance > 0; distance--) {
    const deletion = trace[distance][index + 1] & 1;
    const insertion = 1 - deletion;
    index -= deletion;
    const oldStart = prefix + (trace[distance - 1][index + 1] >> 1) - 1;
    const newStart = oldStart - (2 * index - (distance - 1));

    if (change && oldStart + deletion === change.oldStart && newStart + insertion === change.newStart) {
      change.oldStart = oldStart;
      change.newStart = newStart;
      change.deletions += deletion;
      change.insertions += insertion;
    } else {
      change = { oldStart, newStart, deletions: deletion, insertions: insertion };
      changes.push(change);
    }
  }
  return changes.reverse();
}

function writeLine(output, marker, line) {
  output.push(marker, line);
  if (line.charCodeAt(line.length - 1) !== 10) output.push('\n%\n');
}

function writePatch(oldLines, newLines, changes) {
  const output = [''];
  let hunks = 0;
  let deleted = 0;
  let inserted = 0;
  for (let start = 0; start < changes.length;) {
    let end = start + 1;
    while (end < changes.length) {
      const previous = changes[end - 1];
      if (changes[end].oldStart - previous.oldStart - previous.deletions > 6) break;
      end++;
    }

    const first = changes[start];
    const last = changes[end - 1];
    const before = Math.min(3, first.oldStart);
    const after = Math.min(3, oldLines.length - last.oldStart - last.deletions);
    const oldStart = first.oldStart - before;
    const newStart = first.newStart - before;
    const oldEnd = last.oldStart + last.deletions + after;
    const newEnd = last.newStart + last.insertions + after;
    output.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);

    let oldIndex = oldStart;
    for (let index = start; index < end; index++) {
      const change = changes[index];
      while (oldIndex < change.oldStart) writeLine(output, '=', oldLines[oldIndex++]);
      for (let count = 0; count < change.deletions; count++) writeLine(output, '-', oldLines[oldIndex++]);
      for (let count = 0; count < change.insertions; count++) writeLine(output, '+', newLines[change.newStart + count]);
      deleted += change.deletions;
      inserted += change.insertions;
    }
    while (oldIndex < oldEnd) writeLine(output, '=', oldLines[oldIndex++]);
    hunks++;
    start = end;
  }
  output[0] = `makefun-diff/1 old=${oldLines.length} new=${newLines.length} hunks=${hunks} deleted=${deleted} inserted=${inserted}\n`;
  return output.join('');
}

export function run(input) {
  if (!input || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }

  const oldLines = lines(input.old);
  const newLines = lines(input.new);
  let prefix = 0;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (prefix < oldEnd && prefix < newEnd && oldLines[prefix] === newLines[prefix]) prefix++;
  while (oldEnd > prefix && newEnd > prefix && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  const deletions = oldEnd - prefix;
  const insertions = newEnd - prefix;
  if (deletions === 0 || insertions === 0) {
    const changes = deletions || insertions ? [{ oldStart: prefix, newStart: prefix, deletions, insertions }] : [];
    return writePatch(oldLines, newLines, changes);
  }

  const ids = new Map();
  const oldIds = encode(oldLines, prefix, oldEnd, ids);
  const newIds = encode(newLines, prefix, newEnd, ids);
  const [trace, lastIndex] = shortestPath(oldIds, newIds);
  return writePatch(oldLines, newLines, collectChanges(trace, lastIndex, prefix));
}
