export function buildCompactMap(text: string): { compact: string; map: number[] } {
  let compact = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c && !/\s/.test(c)) {
      compact += c;
      map.push(i);
    }
  }
  return { compact, map };
}

export function locateCompactQuote(
  { compact, map }: ReturnType<typeof buildCompactMap>,
  compactQuote: string,
): { start: number; end: number } | null {
  if (!compactQuote) return null;
  const index = compact.indexOf(compactQuote);
  if (index < 0) return null;
  return { start: map[index]!, end: map[index + compactQuote.length - 1]! + 1 };
}
