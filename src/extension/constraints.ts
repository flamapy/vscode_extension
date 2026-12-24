/** The lines of the `constraints` block of a model, which the graph shows. */
export function constraintsFrom(text: string): string[] {
  const start = /^constraints\b.*$/m.exec(text);
  if (!start) return [];
  return text.slice(start.index + start[0].length).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}
