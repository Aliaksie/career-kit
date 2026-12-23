import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { stringify } from 'yaml';
import { build } from '../src/application/build.js';
import { editCV } from '../src/application/edit-cv.js';
import { extractJob } from '../src/application/matching/job.js';
import { loadProfile } from '../src/application/profile.js';
import { tailor } from '../src/application/tailor.js';
import { loadPrompt } from '../src/llm/prompts.js';
import type { LanguageModel } from '../src/llm/provider.js';
import { loadTemplates } from '../src/renderers/templates.js';
import type { Profile } from '../src/schema/profile.js';

const german = loadTemplates('examples/templates-de').locale;
const polish = loadTemplates('examples/templates-pl').locale;
const russian = {
  language: 'ru', headings: { experience: 'Опыт работы' },
  dateFormat: 'MM.YYYY', present: 'настоящее время', technicalSkills: 'Технические навыки',
  protectedWords: ['не', 'около'],
  job: { required: ['требования', 'обязательно'], preferred: ['желательно', 'будет плюсом'], negation: ['без', 'не требуется'] },
};
const example = () => loadProfile('examples/software-engineer/profile.yaml');
// Returns the source statements with one outcome replaced.
function rewriting(p: Profile, outcome: string): LanguageModel {
  return { identity: { provider: 'fixture', model: 'offline' }, async generate<T>(): Promise<T> {
    return { achievements: p.achievements.map(a => ({ id: a.id, statement: { ...a.statement, outcome }, order: 'action-first' })) } as T;
  } };
}
const importance = (job: string, p: Profile, cues = german.job) =>
  Object.fromEntries(extractJob(job, p, false, cues).requirements.map(r => [r.label, r.importance]));

it.each([
  ['Die Laufzeit wurde nicht gemessen.', 'Die Laufzeit wurde gemessen.', german.protectedWords],
  ['Laufzeit um ca. 40 Prozent reduziert.', 'Laufzeit um 40 Prozent reduziert.', german.protectedWords],
  ['Czas nie był mierzony.', 'Czas był mierzony.', polish.protectedWords],
  ['Skrócono czas o około 40 procent.', 'Skrócono czas o 40 procent.', polish.protectedWords],
  ['Время обработки не измерялось.', 'Время обработки измерялось.', russian.protectedWords],
  ['Сократили время на около 40 процентов.', 'Сократили время на 40 процентов.', russian.protectedWords],
])('rejects a rewrite that drops a qualifier: %s', async (source, rewrite, words) => {
  const p = await example();
  p.achievements[0].statement.outcome = source;
  await expect(editCV(p, rewriting(p, rewrite), undefined, words)).rejects.toThrow('protected evidence');
  await expect(editCV(p, rewriting(p, source), undefined, words)).resolves.toBeDefined();
});

it.each(['polish-cv', 'tailor-cv'] as const)('asks the model to keep the source language in %s', async name => {
  expect((await loadPrompt(name)).system).toContain('in the language of its source clause; never translate');
});

it('keeps English safeguards and matches whole words only', async () => {
  const p = await example();
  p.achievements[0].statement.outcome = 'It was not measured.';
  await expect(editCV(p, rewriting(p, 'It was measured.'), undefined, russian.protectedWords)).rejects.toThrow('protected evidence');
  p.achievements[0].statement.outcome = 'Немного ускорили сборку.';
  await expect(editCV(p, rewriting(p, 'Сборку немного ускорили.'), undefined, russian.protectedWords)).resolves.toBeDefined();
});

it('reads German importance and negation cues', async () => {
  const p = await example();
  expect(importance('## Anforderungen\n- TypeScript\n- Java ist nicht erforderlich\n- Keine Kotlin-Kenntnisse\n- Scala-Kenntnisse nicht notwendig\n- Python von Vorteil\n## Wünschenswert\n- Rust', p))
    .toEqual({ typescript: 'required', python: 'preferred', rust: 'preferred' });
  // A single-word cue after a term negates what follows it.
  expect(importance('TypeScript ohne Java', p)).toEqual({ typescript: 'required' });
  expect(importance('Rust is not required, TypeScript required, Java preferred', p)).toEqual({ typescript: 'preferred', java: 'preferred' });
  expect(extractJob('TypeScript\nFließendes Deutsch vorausgesetzt', p, false, german.job).unparsed).toEqual(['Fließendes Deutsch vorausgesetzt']);
});

it('reads Polish importance and negation cues', async () => {
  const p = await example();
  expect(importance('Wymagania:\n- TypeScript\n- Java nie jest wymagana\n- Bez znajomości Kotlin\n- Python będzie atutem\nMile widziane:\n- Rust', p, polish.job))
    .toEqual({ typescript: 'required', python: 'preferred', rust: 'preferred' });
});

it('reads Russian cues and gives Cyrillic skills distinct requirement IDs', async () => {
  const p = await example();
  p.skills.push({ ...p.skills[0], id: 'mentoring-ru', name: 'Наставничество' }, { ...p.skills[0], id: 'testing-ru', name: 'Тестирование' });
  const job = 'Требования:\n- Наставничество\n- тестирование\n- Java не требуется\n- Опыт без Python\nЖелательно:\n- Rust';
  expect(importance(job, p, russian.job)).toEqual({ наставничество: 'required', тестирование: 'required', rust: 'preferred' });
  // Decomposed input, as produced by some editors, matches too.
  expect(importance(job.normalize('NFD'), p, russian.job)).toEqual(importance(job, p, russian.job));
  const ids = extractJob(job, p, false, russian.job).requirements.map(r => r.id);
  expect(new Set(ids).size).toBe(3);
  for (const id of ids) expect(id).toMatch(/^requirement-[a-z0-9-]+$/);
});

it('applies a new language from pack configuration alone', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'career-russian-'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await writeFile(join(directory, 'locale.yaml'), stringify(russian));
    const p = await example();
    p.achievements[0].statement.outcome = 'Время обработки не измерялось.';
    const model = rewriting(p, 'Время обработки измерялось.');
    const output = join(directory, 'output');
    await build(p, 'generic', output, false, directory, model);
    expect(await readFile(join(output, 'cv.html'), 'utf8')).toContain('не измерялось');
    await tailor(p, 'Требования:\n- TypeScript\n- Java не требуется', output, { pdf: false, templateDirectory: directory, model });
    const html = await readFile(join(output, 'cv.html'), 'utf8');
    for (const text of ['<html lang="ru">', 'Опыт работы', 'настоящее время', 'Технические навыки', 'не измерялось']) expect(html).toContain(text);
    expect(warn.mock.calls.filter(([message]) => String(message).startsWith('AI polishing failed'))).toHaveLength(2);
    const report = JSON.parse(await readFile(join(output, 'matching.json'), 'utf8'));
    expect(report.coverage.map((c: { requirement: { label: string } }) => c.requirement.label)).toEqual(['typescript']);
  } finally { warn.mockRestore(); await rm(directory, { recursive: true, force: true }); }
});
