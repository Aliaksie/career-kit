import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { localeSchema, type Locale } from '../schema/locale.js';

export type Templates = { cvHtml: string; cvMarkdown: string; githubMarkdown: string; locale: Locale };
const localeFile = 'locale.yaml';
function parseLocale(contents: string): Locale {
  try { return localeSchema.parse(parse(contents) ?? {}); }
  catch (error) { throw new Error(`Invalid ${localeFile}: ${error instanceof Error ? error.message : String(error)}`, { cause: error }); }
}
export function loadTemplates(directory?: string): Templates {
  const source = new URL('../../templates/', import.meta.url);
  const bundled = existsSync(source) ? source : new URL('../../../templates/', import.meta.url);
  // Only an absent file selects the default; unreadable files fail.
  const custom = (name: string): string | undefined => {
    if (!directory) return undefined;
    try { return readFileSync(resolve(directory, name), 'utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  };
  const defaults: string[] = [];
  const template = (name: string): string => {
    const contents = custom(name);
    if (contents === undefined) defaults.push(name);
    return contents ?? readFileSync(new URL(name, bundled), 'utf8');
  };
  const locale = custom(localeFile);
  const templates = { cvHtml: template('cv.html.njk'), cvMarkdown: template('cv.md.njk'), githubMarkdown: template('github.md.njk'), locale: parseLocale(locale ?? '') };
  if (directory && defaults.length === 3 && locale === undefined) throw new Error(`No templates or ${localeFile} found in ${directory}`);
  if (directory && defaults.length) console.warn(`Using the default layout for ${defaults.join(', ')}.`);
  return templates;
}
