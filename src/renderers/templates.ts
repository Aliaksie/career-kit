import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { localeSchema, type Locale } from '../schema/locale.js';

export type Templates = { cvHtml: string; cvMarkdown: string; githubMarkdown: string; locale: Locale };
function parseLocale(contents: string): Locale {
  try { return localeSchema.parse(JSON.parse(contents)); }
  catch (error) { throw new Error(`Invalid locale.json: ${error instanceof Error ? error.message : String(error)}`, { cause: error }); }
}
export function loadTemplates(directory?: string): Templates {
  const bundled = new URL('../../templates/', import.meta.url);
  const root = directory ? undefined : existsSync(bundled) ? bundled : new URL('../../../templates/', import.meta.url);
  const read = (name: string) => readFileSync(directory ? resolve(directory, name) : new URL(name, root!), 'utf8');
  // Only an absent file selects the defaults; unreadable or invalid files fail.
  const readLocale = () => {
    try { return read('locale.json'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return '{}'; throw error; }
  };
  return { cvHtml: read('cv.html.njk'), cvMarkdown: read('cv.md.njk'), githubMarkdown: read('github.md.njk'), locale: parseLocale(readLocale()) };
}
