/** How brands write themselves. Any other word gets a capital. */
const WORDS: Record<string, string> = {
  gpt: 'GPT',
  glm: 'GLM',
  deepseek: 'DeepSeek',
  minimax: 'MiniMax',
  mimo: 'MiMo',
  oss: 'OSS',
  vl: 'VL',
};

function word(part: string): string {
  const lower = part.toLowerCase();
  if (WORDS[lower]) return WORDS[lower];
  // A size, as in 235b, a22b or 256k.
  if (/^a?\d+[bkm]$/.test(lower)) return lower.toUpperCase();
  return part.charAt(0).toUpperCase() + part.slice(1);
}

/** `5-5` in a slug. Never a date: those have a leading zero or three parts. */
const VERSION = /(?<![\w.])([1-9]\d?)-(0|[1-9]\d?)(?![\w.])/g;
const DATE = /-(\d{4}-\d{2}-\d{2})$/;

/** A readable name for a model no catalog names: `claude-sonnet-5-5` is "Claude Sonnet 5.5". */
export function readableModelName(slug: string): string {
  const date = DATE.exec(slug)?.[1];
  const words = slug
    .replace(DATE, '')
    .replace(VERSION, '$1.$2')
    .split(/[-\s]+/)
    .filter(Boolean)
    .map(word);
  if (date) words.push(date);
  return words.join(' ').replace(/\b(GPT|GLM) (?=\d)/, '$1-');
}
