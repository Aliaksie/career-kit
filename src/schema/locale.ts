import { z } from 'zod';

const label = z.string().trim().min(1).max(100).regex(/^\P{Cc}*$/u, 'Expected a single-line label');
const phrases = z.array(label.regex(/[\p{L}\p{N}]/u, 'Expected a word or phrase')).max(200).default([]);
// Defaults reproduce the output of packs without a locale file.
export const localeSchema = z.strictObject({
  dateFormat: z.string().regex(/^(?:YYYY[ ./-]{1,3}MM|MM[ ./-]{1,3}YYYY)$/, 'Expected YYYY and MM separated by spaces, dots, slashes or hyphens').default('YYYY-MM'),
  present: label.default('present'),
  technicalSkills: label.default('Technical skills'),
  formerMaintainer: label.default('Former maintainer'),
  // Word lists extend the built-in English rules; they never replace them.
  protectedWords: phrases,
  job: z.strictObject({ required: phrases, preferred: phrases, negation: phrases }).prefault({}),
});
export type Locale = z.infer<typeof localeSchema>;
export type JobCues = Locale['job'];
