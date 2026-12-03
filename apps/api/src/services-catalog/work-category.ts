/**
 * The firm's major lines of work. Each service in the catalog belongs to one of these,
 * which is what the Work Tracker dashboard groups by. Services without a category
 * count as "other".
 */
export const WORK_CATEGORIES = [
  'statutory_audit',
  'internal_audit',
  'project_report',
  'income_tax',
  'llp_incorporation',
  'business_consulting',
  'other',
] as const;

export type WorkCategory = (typeof WORK_CATEGORIES)[number];

export const WORK_CATEGORY_LABELS: Record<WorkCategory, string> = {
  statutory_audit: 'Statutory Audit',
  internal_audit: 'Internal Audit',
  project_report: 'Project Reports',
  income_tax: 'Income Tax Returns',
  llp_incorporation: 'LLP Incorporation',
  business_consulting: 'Business Consulting',
  other: 'Other Works',
};

/** Best guess from a service's code/name, used to backfill services created before categories existed. */
export function guessWorkCategory(code: string, name: string): WorkCategory | null {
  const text = `${code} ${name}`.toLowerCase();
  if (/statutory\s*audit|stat[_\s-]?audit/.test(text)) return 'statutory_audit';
  if (/internal\s*audit|int[_\s-]?audit/.test(text)) return 'internal_audit';
  if (/project\s*report|\bcma\b|\bdpr\b/.test(text)) return 'project_report';
  if (/income\s*tax|\bitr\b/.test(text)) return 'income_tax';
  if (/\bllp\b/.test(text)) return 'llp_incorporation';
  if (/consult|advisory/.test(text)) return 'business_consulting';
  return null;
}
