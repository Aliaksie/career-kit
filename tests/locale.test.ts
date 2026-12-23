import { cp, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { build } from '../src/application/build.js';
import { verifyBundle } from '../src/application/bundle.js';
import { disclose, loadProfile, validateProfile } from '../src/application/profile.js';
import { tailor } from '../src/application/tailor.js';
import { compose } from '../src/renderers/documents.js';
import { loadTemplates } from '../src/renderers/templates.js';

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

const german = 'examples/templates-de';
async function example() {
  const p = await loadProfile('examples/software-engineer/profile-v2.yaml');
  if (p.version !== 2) throw new Error('Expected a v2 profile');
  p.experiences.push({ ...p.experiences[0], id: 'past-role', start: '2019-03', end: '2021-12' });
  p.openSourceContributions.push({ id: 'former', openSourceProject: 'oss-example-tools', kind: 'maintainer', status: 'former',
    description: 'Release tooling.', visibility: 'public', disclosure: { cv: true, github: true, portfolio: false } });
  return validateProfile(p);
}
async function withPack(locale: string, run: (directory: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'career-locale-'));
  try {
    await cp('templates', directory, { recursive: true });
    await writeFile(join(directory, 'locale.yaml'), locale);
    await run(directory);
  } finally { await rm(directory, { recursive: true, force: true }); }
}

it('keeps the default text without a locale file', async () => {
  const { html, claims } = compose(disclose(await example(), 'cv'));
  for (const text of ['2022-01 – present', '2019-03 – 2021-12', 'Technical skills', 'Former maintainer: Release tooling.']) expect(html).toContain(text);
  expect(claims).toContainEqual({ text: '2022-01 – present', sources: ['experience:example-role'] });
});

it('renders the German example pack for CV and GitHub', async () => {
  const p = await example();
  const templates = loadTemplates(german);
  const cv = compose(disclose(p, 'cv'), false, undefined, templates);
  for (const text of ['<html lang="de">', 'Berufserfahrung', '01/2022 – heute', '03/2019 – 12/2021', 'Technische Kenntnisse', 'Ehemaliger Maintainer: Release tooling.']) expect(cv.html).toContain(text);
  expect(cv.markdown).toContain('01/2022 – heute');
  expect(cv.claims).toContainEqual({ text: '01/2022 – heute', sources: ['experience:example-role'] });
  expect(cv.claims).toContainEqual({ text: 'Technische Kenntnisse', sources: ['skill:typescript'] });
  const github = compose(disclose(p, 'github'), true, undefined, templates);
  for (const text of ['## Schwerpunkte', 'Technische Kenntnisse', 'Ehemaliger Maintainer: Release tooling']) expect(github.markdown).toContain(text);
  expect(cv.html + cv.markdown + github.markdown).not.toMatch(/present|Technical skills|Former maintainer|Professional|Selected|Education|Focus/);
});

it('renders the Polish example pack for CV and GitHub', async () => {
  const p = await example();
  const templates = loadTemplates('examples/templates-pl');
  const cv = compose(disclose(p, 'cv'), false, undefined, templates);
  for (const text of ['<html lang="pl">', 'Doświadczenie zawodowe', '01.2022 – obecnie', '03.2019 – 12.2021', 'Umiejętności techniczne', 'Dawniej maintainer: Release tooling.']) expect(cv.html).toContain(text);
  const github = compose(disclose(p, 'github'), true, undefined, templates);
  expect(github.markdown).toContain('## Specjalizacja');
  expect(cv.html + cv.markdown + github.markdown).not.toMatch(/present|Technical skills|Former maintainer|Professional|Selected|Education|Focus/);
});

it('tailors with a German pack', async () => {
  const output = await mkdtemp(join(tmpdir(), 'career-locale-'));
  try {
    await tailor(await example(), 'TypeScript required', output, { pdf: false, templateDirectory: german });
    await verifyBundle(output);
    expect(await readFile(join(output, 'cv.html'), 'utf8')).toContain('01/2022 – heute');
  } finally { await rm(output, { recursive: true, force: true }); }
});

it('fills omitted keys with defaults and escapes labels', async () => {
  await withPack('{"present":"<b>now</b>"}', async directory => {
    const { html } = compose(disclose(await example(), 'cv'), false, undefined, loadTemplates(directory));
    expect(html).toContain('2022-01 – &lt;b&gt;now&lt;/b&gt;');
    expect(html).toContain('Technical skills');
  });
});

it.each(['{', '[]', '{"presnt":"heute"}', '{"present":" "}', '{"present":"a\\nb"}', '{"dateFormat":"YYYY"}', '{"dateFormat":"MM/YY"}', '{"dateFormat":"MMM YYYY"}', '{"protectedWords":["..."]}', '{"job":{"optional":[]}}', 'headings:\n  experiance: Erfahrung', 'language: "de\\" onload=x"', 'present: a\npresent: b'])('rejects invalid locale %s before writing output', async locale => {
  await withPack(locale, async directory => {
    const output = join(directory, 'output');
    await expect(build(await example(), 'generic', output, false, directory)).rejects.toThrow('Invalid locale.yaml');
    await expect(stat(output)).rejects.toThrow();
  });
});

it('needs only a locale file for a new language and escapes headings per format', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'career-locale-'));
  try {
    await expect(async () => loadTemplates(directory)).rejects.toThrow('No templates or locale.yaml');
    await writeFile(join(directory, 'locale.yaml'), "# French\nlanguage: fr\nheadings:\n  experience: L'expérience <pro>\n  focus: Domaines d'expertise\n");
    const p = await example();
    const templates = loadTemplates(directory);
    expect(console.warn).toHaveBeenCalledWith('Using the default layout for cv.html.njk, cv.md.njk, github.md.njk.');
    const cv = compose(disclose(p, 'cv'), false, undefined, templates);
    expect(cv.html).toContain('<html lang="fr">');
    expect(cv.html).toContain('<h2>L&#39;expérience &lt;pro&gt;</h2>');
    expect(cv.markdown).toContain("## L'expérience &lt;pro&gt;");
    expect(cv.markdown).toContain('## Core expertise');
    expect(cv.claims.some(c => c.text.includes('expérience'))).toBe(false);
    expect(compose(disclose(p, 'github'), true, undefined, templates).markdown).toContain("## Domaines d'expertise");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('keeps custom templates with their own headings working', async () => {
  await withPack('', async directory => {
    await writeFile(join(directory, 'cv.md.njk'), '# {{ view.person.name }}\n## My heading\n');
    expect(compose(disclose(await example(), 'cv'), false, undefined, loadTemplates(directory)).markdown).toContain('## My heading');
    expect(console.warn).not.toHaveBeenCalled();
  });
});
