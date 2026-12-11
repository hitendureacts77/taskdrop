import type { Pillar } from './categories.ts';

export const WRITING_STYLES = [
  { key: 'professional', label: 'Work' },
  { key: 'casual', label: 'Casual' },
  { key: 'short', label: 'Short & clear' },
  { key: 'detailed', label: 'Detailed' },
] as const;
export type WritingStyle = (typeof WRITING_STYLES)[number]['key'];

export type QuickQuestion = { question: string; options: string[] };
export type Answer = { question: string; answer: string };

export type Brief = {
  title: string;
  summary: string;
  bullets: string[];
  category: string;
  pillar: Pillar;
  skills: string[];
  difficulty: 'easy' | 'medium' | 'hard';
  budgetMinInr: number;
  budgetMaxInr: number;
  /** One line on why the range is what it is, shown beside it. */
  budgetWhy?: string;
};


// ------------------------------------------------------------- templates ----

