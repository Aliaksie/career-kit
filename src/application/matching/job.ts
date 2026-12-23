import { sha256 } from '../metadata.js';
import type { JobCues } from '../../schema/locale.js';
import { jobSchema, type Requirement } from '../../schema/job.js';
import type { Profile } from '../../schema/profile.js';

export const normalizeTerm = (term: string): string => term.normalize('NFC').trim().toLowerCase().replace(/^skill[-\s]/, '').replace(/[\s_]+/g, '-');
const vocabulary: Record<string, string[]> = {
  java: ['java'], javascript: ['javascript', 'js'], typescript: ['typescript', 'ts'],
  python: ['python'], rust: ['rust'], go: ['go', 'golang'], 'c++': ['c++'], 'c#': ['c#'],
  ruby: ['ruby'], elixir: ['elixir'], scala: ['scala'], kotlin: ['kotlin'], swift: ['swift'],
  aws: ['aws', 'amazon web services'], azure: ['azure'], gcp: ['gcp', 'google cloud'],
  kubernetes: ['kubernetes', 'k8s'], docker: ['docker'], terraform: ['terraform'],
  postgresql: ['postgresql', 'postgres'], kafka: ['kafka'], redis: ['redis'],
  react: ['react', 'react.js'], 'node.js': ['node.js', 'nodejs'], 'spring-boot': ['spring boot'],
  'distributed-systems': ['distributed systems', 'distributed-systems'],
  architecture: ['architecture', 'architect'], 'technical-leadership': ['technical leadership', 'tech lead', 'technical lead'],
  mentoring: ['mentoring', 'mentorship'], implementation: ['implementation'],
  cloud: ['cloud'], reliability: ['reliability'], 'ai-engineering': ['ai engineering'],
};
function aliases(p: Profile): Map<string, Set<string>> {
  const result = new Map(Object.entries(vocabulary).map(([key, values]) => [key, new Set([key.replaceAll('-', ' '), ...values])]));
  for (const skill of p.skills) {
    const key = canonicalTerms(skill.name).at(-1)!;
    const values = result.get(key) ?? new Set<string>();
    values.add(skill.name.normalize('NFC').toLowerCase()); values.add(key.replaceAll('-', ' '));
    result.set(key, values);
  }
  for (const a of p.achievements) for (const term of [...a.roles, ...a.domains, ...a.tags]) {
    const key = canonicalTerms(term).at(-1)!;
    const values = result.get(key) ?? new Set<string>();
    values.add(key.replaceAll('-', ' ')); values.add(key);
    result.set(key, values);
  }
  return result;
}
// Scripts that separate words. Others keep matching next to any character.
const letter = '\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Greek}\\p{N}';
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const alternatives = (phrases: readonly string[]) => phrases.map(p => p.normalize('NFC').split(/\s+/).map(literal).join('\\s+')).join('|');
type CuePatterns = { cue(line: string, kind: 'required' | 'preferred'): boolean; heading(line: string, kind: 'required' | 'preferred'): boolean; negated(before: string, after: string): boolean };
function cuePatterns(cues?: JobCues): CuePatterns {
  const pattern = (phrases: readonly string[], build: (source: string) => string) => phrases.length ? new RegExp(build(alternatives(phrases)), 'iu') : undefined;
  const inline = (phrases: readonly string[]) => pattern(phrases, p => `(?:^|[^${letter}])(?:${p})(?=$|[^${letter}])`);
  const title = (phrases: readonly string[]) => pattern(phrases, p => `^(?:#+\\s*)?(?:${p})\\s*:?$`);
  const lines = { required: inline(cues?.required ?? []), preferred: inline(cues?.preferred ?? []) };
  const titles = { required: title(cues?.required ?? []), preferred: title(cues?.preferred ?? []) };
  const negation = cues?.negation ?? [];
  const before = pattern(negation, p => `(?:^|[^${letter}])(?:${p})\\s+(?:[^\\s,;:.]+\\s+){0,2}$`);
  // After a term, a single word such as "without" usually negates the next term instead.
  const after = pattern(negation.filter(p => /\s/.test(p)), p => `^(?:-[${letter}]+)?\\s+(?:[${letter}]+\\s+)?(?:${p})(?=$|[^${letter}])`);
  return {
    cue: (line, kind) => lines[kind]?.test(line) ?? false,
    heading: (line, kind) => titles[kind]?.test(line) ?? false,
    negated: (left, right) => (before?.test(left) ?? false) || (after?.test(right) ?? false),
  };
}
function mentions(line: string, alias: string, cues: CuePatterns): boolean {
  const pattern = new RegExp(`(^|[^${letter}])(${literal(alias)})(?=$|[^${letter}+#])`, 'giu');
  for (const match of line.matchAll(pattern)) {
    const start = match.index + match[1].length;
    const end = match.index + match[0].length;
    if (/\b(no|not|without)\s+(?:\w+\s+){0,2}$/i.test(line.slice(Math.max(0, match.index - 25), start)) || /^\s+(?:is\s+)?not\s+(?:required|needed)/i.test(line.slice(end, end + 25))) continue;
    if (cues.negated(line.slice(Math.max(0, start - 120), start), line.slice(end, end + 120))) continue;
    return true;
  }
  return false;
}
function requirementId(key: string): string {
  const slug = key.replace(/\+/g, 'plus').replace(/#/g, 'sharp').replace(/[^a-z0-9-]/g, '-').replace(/-+$/, '');
  // Non-Latin terms can share a slug, so add a stable suffix.
  return /[^\p{ASCII}]/u.test(key) ? `requirement-${slug.replace(/^-+/, '') || 'term'}-${sha256(key).slice(0, 8)}` : `requirement-${slug}`;
}
export function extractJob(text: string, profile: Profile, structured = false, jobCues?: JobCues): { requirements: Requirement[]; unparsed: string[]; extraction: 'structured' | 'keywords' } {
  if (!text.trim() || text.length > 100_000) throw new Error('Job description must contain 1–100000 characters');
  if (structured) {
    const { requirements } = jobSchema.parse(JSON.parse(text));
    if (new Set(requirements.map(r => r.id)).size !== requirements.length) throw new Error('Duplicate requirement ID');
    return { requirements, unparsed: [], extraction: 'structured' };
  }
  const cues = cuePatterns(jobCues);
  const dictionary = aliases(profile);
  const found = new Map<string, Requirement>();
  const unparsed: string[] = [];
  let sectionImportance: 'required' | 'preferred' = 'required';
  for (const raw of text.normalize('NFC').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(?:#+\s*)?(?:nice[- ]to[- ]have|preferred|optional|bonus)(?:\s+(?:skills|qualifications|requirements))?:?$/i.test(line) || cues.heading(line, 'preferred')) { sectionImportance = 'preferred'; continue; }
    else if (/^(?:#+\s*)?(?:required|requirements|must[- ]have|essential)(?:\s+(?:skills|qualifications|requirements))?:?$/i.test(line) || cues.heading(line, 'required')) { sectionImportance = 'required'; continue; }
    const importance = /\b(preferred|optional|nice[- ]to[- ]have|bonus)\b/i.test(line) || cues.cue(line, 'preferred') ? 'preferred' : sectionImportance;
    let recognized = false;
    for (const [key, values] of dictionary) {
      if (![...values].some(alias => mentions(line, alias, cues))) continue;
      recognized = true;
      const previous = found.get(key);
      found.set(key, { id: requirementId(key), label: key.replaceAll('-', ' '), terms: [key], importance: previous?.importance === 'required' ? 'required' : importance });
    }
    if (!recognized && (/^(?:[-*+]\s|\d+[.)]\s)|\b(required|must|experience|proficien)\b/i.test(line) || cues.cue(line, 'required'))) unparsed.push(line);
  }
  if (!found.size) throw new Error('No recognized requirements; supply a structured JSON job with explicit terms');
  return { requirements: [...found.values()], unparsed, extraction: 'keywords' };
}
export function canonicalTerms(term: string): string[] {
  const normalized = normalizeTerm(term);
  const canonical = Object.entries(vocabulary).find(([key, values]) => key === normalized || values.some(alias => normalizeTerm(alias) === normalized))?.[0];
  return [...new Set([normalized, ...(canonical ? [canonical] : [])])];
}
