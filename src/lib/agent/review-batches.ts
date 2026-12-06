type ReviewBatch = { text: string; offset: number };
type Boundary = { rank: number; offset: number };

function rankAt(characterEnds: readonly number[], offset: number): number {
  let low = 0;
  let high = characterEnds.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (characterEnds[middle]! <= offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function fallsInsideCharacter(text: string, offset: number): boolean {
  const next = text.charCodeAt(offset);
  const previous = text.charCodeAt(offset - 1);
  return next >= 0xdc00 && next <= 0xdfff && previous >= 0xd800 && previous <= 0xdbff;
}

function nearestBoundary(boundaries: readonly Boundary[], target: number, maxDistance = Infinity): Boundary | undefined {
  let nearest: Boundary | undefined;
  for (const boundary of boundaries) {
    const distance = Math.abs(boundary.rank - target);
    if (distance <= maxDistance && (!nearest || distance < Math.abs(nearest.rank - target))) nearest = boundary;
  }
  return nearest;
}

export function splitReviewBatches(fullText: string, pageStarts: readonly number[] = []): ReviewBatch[] {
  // Offsets stay in UTF-16 for slicing and evidence remapping, while each visible code point counts once.
  const characterEnds: number[] = [];
  let offset = 0;
  for (const character of fullText) {
    offset += character.length;
    if (/\S/u.test(character)) characterEnds.push(offset);
  }

  const length = characterEnds.length;
  if (!length) return [];
  if (length < 3_000) return [{ text: fullText, offset: 0 }];

  const batchCount = length <= 8_000 ? 2 : 3;
  const cutCount = batchCount - 1;

  function collectBoundaries(offsets: readonly number[]): Boundary[] {
    const boundaries = new Map<number, Boundary>();
    for (const offset of offsets) {
      if (!Number.isSafeInteger(offset) || offset <= 0 || offset >= fullText.length || fallsInsideCharacter(fullText, offset)) continue;
      const rank = rankAt(characterEnds, offset);
      if (rank <= 0 || rank >= length || boundaries.has(rank)) continue;
      boundaries.set(rank, { rank, offset });
    }
    return [...boundaries.values()].sort((first, second) => first.rank - second.rank);
  }

  const pageBoundaries = collectBoundaries(pageStarts);
  const cuts: Boundary[] = [];
  if (pageBoundaries.length >= cutCount) {
    let firstAvailable = 0;
    for (let cut = 1; cut <= cutCount; cut++) {
      const limit = pageBoundaries.length - (cutCount - cut);
      const next = nearestBoundary(pageBoundaries.slice(firstAvailable, limit), (length * cut) / batchCount)!;
      cuts.push(next);
      firstAvailable = pageBoundaries.indexOf(next, firstAvailable) + 1;
    }
  } else {
    const paragraphs = collectBoundaries(Array.from(fullText.matchAll(/(?:\r\n|\r(?!\n)|\n)(?:[^\S\r\n]*(?:\r\n|\r(?!\n)|\n))+/gu),
      (match) => match.index + match[0].length));
    const lines = collectBoundaries(Array.from(fullText.matchAll(/\r\n|[\r\n]/gu), (match) => match.index + match[0].length));

    function textBoundary(target: number, span: number): Boundary {
      const rank = Math.round(target);
      const maxDistance = span / 4;
      return nearestBoundary(paragraphs, rank, maxDistance)
        ?? nearestBoundary(lines, rank, maxDistance)
        ?? { rank, offset: characterEnds[rank - 1]! };
    }

    const singlePageBoundary = pageBoundaries[0];
    if (singlePageBoundary) {
      // One real break remains useful when the document needs three batches.
      const leftLength = singlePageBoundary.rank;
      const rightLength = length - leftLength;
      cuts.push(singlePageBoundary, leftLength >= rightLength
        ? textBoundary(leftLength / 2, leftLength)
        : textBoundary(leftLength + rightLength / 2, rightLength));
      cuts.sort((first, second) => first.rank - second.rank);
    } else {
      for (let cut = 1; cut <= cutCount; cut++) cuts.push(textBoundary((length * cut) / batchCount, length / batchCount));
    }
  }

  const offsets = [0, ...cuts.map(({ offset }) => offset), fullText.length];
  return offsets.slice(0, -1).map((offset, index) => ({ text: fullText.slice(offset, offsets[index + 1]), offset }));
}
