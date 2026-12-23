import { z } from 'zod';

const label = z.string().trim().min(1).max(100).regex(/^\P{Cc}*$/u, 'Expected a single-line label');
// Defaults reproduce the output of packs without a locale file.
export const localeSchema = z.strictObject({
  dateFormat: z.string().regex(/^(?:YYYY[ ./-]{1,3}MM|MM[ ./-]{1,3}YYYY)$/, 'Expected YYYY and MM separated by spaces, dots, slashes or hyphens').default('YYYY-MM'),
  present: label.default('present'),
  technicalSkills: label.default('Technical skills'),
  formerMaintainer: label.default('Former maintainer'),
});
export type Locale = z.infer<typeof localeSchema>;
