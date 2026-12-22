export type Pillar = 'services' | 'procurement' | 'local_intel';

// Stored on tasks.category and shown in filters; keep in sync with the admin labels.
export const CATEGORIES = [
  'Home Services',
  'Repairs & Maintenance',
  'Errands & Delivery',
  'Shopping & Sourcing',
  'Local Checks & Info',
  'Tech & Websites',
  'Design & Creative',
  'Writing & Content',
  'Photo & Video',
  'Tutoring & Education',
  'Career & Resume',
  'Business & Consulting',
  'Events & Planning',
  'Admin & Data Entry',
  'Other',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** The few shown as chips on the post check; the rest are one search away. */
export const TOP_CATEGORIES: readonly Category[] = [
  'Home Services',
  'Repairs & Maintenance',
  'Errands & Delivery',
  'Tech & Websites',
  'Design & Creative',
  'Tutoring & Education',
];

/** The address part of a category: 'Repairs & Maintenance' -> 'repairs-maintenance' (the /categories/<slug> pages). */
export function categorySlug(category: string): string {
  return category
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function pillarFor(category: string): Pillar {
  if (category === 'Shopping & Sourcing') return 'procurement';
  if (category === 'Local Checks & Info') return 'local_intel';
  return 'services';
}

