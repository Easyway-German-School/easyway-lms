/**
 * Client-safe shapes and pure helpers for the solo word puzzles (Wortbau,
 * Wortsuche). The actual puzzle builders live in
 * app/api/student/word-puzzles/builder.ts, server-only, because they pull in
 * the Wortduell answer deck (every noun, its article, its gloss) — this file
 * must never import `@/lib/duel` or `@/lib/duel-deck` directly or
 * transitively, or the whole deck ships to the browser. See
 * campus-bundle.test.ts, which enforces that.
 */

export type PuzzleWord = {
  word: string;
  gloss: string;
  article: string;
};

export type WortbauRound = {
  target: PuzzleWord;
  tiles: string[];
};

export type WortsuchePuzzle = {
  size: number;
  grid: string[][];
  words: PuzzleWord[];
  /** row,col pairs for each word (for reveal / validation). */
  placements: Record<string, Array<{ r: number; c: number }>>;
};

export function dailySeed(now = new Date()): string {
  return `${now.getUTCFullYear()}-${now.getUTCMonth() + 1}-${now.getUTCDate()}`;
}

export function scoreWortbauWord(word: string): number {
  return Math.max(10, word.length * 12);
}

export function normalizeSelection(letters: string[]): string {
  return letters.join("").toUpperCase();
}
