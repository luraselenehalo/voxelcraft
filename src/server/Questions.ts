// Question bank for the between-wave quiz (M4). Teacher-authored: loads a CSV
// (question, 4 choices, correct, difficulty) from the working directory, falling
// back to a bundled sample so the game works out of the box. Pure Node — NO DOM.
//
// CSV columns: question,choiceA,choiceB,choiceC,choiceD,correct,difficulty
//   correct     : 0..3 or A..D (the right choice)
//   difficulty  : easy | medium | hard   (a wave's "hardest" band maps to "hard")

import fs from 'node:fs';
import path from 'node:path';
import type { QuestionLevel } from '../shared/gameRules';

export type CsvDifficulty = 'easy' | 'medium' | 'hard';

export interface Question {
  id: number;
  text: string;
  choices: string[]; // exactly 4
  correct: number; // 0..3
  difficulty: CsvDifficulty;
}

/** Parse one CSV line into fields, honouring "quoted, fields" and "" escapes. */
function parseLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function parseCorrect(raw: string): number | null {
  const s = raw.trim().toUpperCase();
  if (s === 'A' || s === '0') return 0;
  if (s === 'B' || s === '1') return 1;
  if (s === 'C' || s === '2') return 2;
  if (s === 'D' || s === '3') return 3;
  return null;
}

function parseDifficulty(raw: string): CsvDifficulty {
  const s = raw.trim().toLowerCase();
  if (s === 'medium') return 'medium';
  if (s === 'hard' || s === 'hardest') return 'hard';
  return 'easy';
}

function parseCsv(text: string): Question[] {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const out: Question[] = [];
  let id = 1;
  for (let i = 0; i < lines.length; i++) {
    const fields = parseLine(lines[i]!);
    // skip a header row (non-numeric/letter "correct" column)
    if (i === 0 && parseCorrect(fields[5] ?? '') === null) continue;
    if (fields.length < 7) continue;
    const [q, a, b, c, d, correctRaw, diffRaw] = fields;
    const correct = parseCorrect(correctRaw ?? '');
    if (!q || correct === null || !a || !b || !c || !d) continue;
    out.push({
      id: id++,
      text: q,
      choices: [a, b, c, d],
      correct,
      difficulty: parseDifficulty(diffRaw ?? 'easy'),
    });
  }
  return out;
}

/** easy→[easy,medium,hard], medium→[medium,hard,easy], hard/hardest→[hard,medium,easy]. */
function fallbackOrder(level: QuestionLevel): CsvDifficulty[] {
  if (level === 'easy') return ['easy', 'medium', 'hard'];
  if (level === 'medium') return ['medium', 'hard', 'easy'];
  return ['hard', 'medium', 'easy']; // hard + hardest
}

export class QuestionBank {
  private readonly byDiff: Record<CsvDifficulty, Question[]> = { easy: [], medium: [], hard: [] };
  private readonly all: Question[];
  private lastId = -1;
  readonly source: string;

  constructor() {
    const { text, source } = readBankText();
    this.source = source;
    this.all = parseCsv(text);
    for (const q of this.all) this.byDiff[q.difficulty].push(q);
  }

  get size(): number {
    return this.all.length;
  }

  /** A random question at (or near) the wave's difficulty; avoids repeating the last one. */
  pick(level: QuestionLevel): Question | null {
    if (this.all.length === 0) return null;
    for (const diff of fallbackOrder(level)) {
      const pool = this.byDiff[diff];
      if (pool.length > 0) return this.choose(pool);
    }
    return this.choose(this.all);
  }

  private choose(pool: Question[]): Question {
    if (pool.length === 1) return pool[0]!;
    let q = pool[Math.floor(Math.random() * pool.length)]!;
    if (q.id === this.lastId) q = pool[(pool.indexOf(q) + 1) % pool.length]!; // dodge an immediate repeat
    this.lastId = q.id;
    return q;
  }
}

function readBankText(): { text: string; source: string } {
  // Prefer a teacher-supplied questions.csv next to the host (cwd), then bundled samples.
  // All cwd-relative (no import.meta.url) so it survives bundling into the exe.
  const candidates = [
    path.resolve(process.cwd(), 'questions.csv'), // packaged: editable file beside the exe
    path.resolve(process.cwd(), 'src/server/questions.sample.csv'), // dev: run from project root
    path.resolve(process.cwd(), 'questions.sample.csv'),
  ];
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) return { text: fs.readFileSync(file, 'utf8'), source: file };
    } catch {
      /* keep looking */
    }
  }
  return { text: '', source: '(none)' };
}
