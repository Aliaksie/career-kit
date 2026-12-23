import { z } from 'zod';

const label = z.string().trim().min(1).max(100).regex(/^\P{Cc}*$/u, 'Expected a single-line label');
const phrases = z.array(label.regex(/[\p{L}\p{N}]/u, 'Expected a word or phrase')).max(200).default([]);
const headings = z.strictObject({
  expertise: label.default('Core expertise'),
  experience: label.default('Professional experience'),
  projects: label.default('Selected projects'),
  openSource: label.default('Selected open source'),
  education: label.default('Education'),
  certifications: label.default('Selected certifications'),
  focus: label.default('Focus'),
  publicWork: label.default('Public projects and contributions'),
  selectedWork: label.default('Selected work'),
});
// The defaults are the English output.
export const localeSchema = z.strictObject({
  language: z.string().regex(/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, 'Expected a language tag such as en or pt-BR').default('en'),
  dateFormat: z.string().regex(/^(?:YYYY[ ./-]{1,3}MM|MM[ ./-]{1,3}YYYY)$/, 'Expected YYYY and MM separated by spaces, dots, slashes or hyphens').default('YYYY-MM'),
  present: label.default('present'),
  technicalSkills: label.default('Technical skills'),
  formerMaintainer: label.default('Former maintainer'),
  otherAssignments: label.default('Other assignments'),
  headings: headings.prefault({}),
  // Word lists extend the built-in English rules; they never replace them.
  protectedWords: phrases,
  job: z.strictObject({ required: phrases, preferred: phrases, negation: phrases }).prefault({}),
});
export type Locale = z.infer<typeof localeSchema>;
export type JobCues = Locale['job'];
