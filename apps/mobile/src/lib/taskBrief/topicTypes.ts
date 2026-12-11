import type { Category } from './categories.ts';
import type { Brief } from './briefTypes.ts';

export type Opt = string | { label: string; cost?: number };

export type Ask = {
  question: string;
  /** Short name for the answer in the post: "Size: 2 BHK". */
  label: string;
  options: Opt[];
  /** Not asked when the request already says this. */
  skipIf?: RegExp;
};

export type Topic = {
  key: string;
  category: Category;
  /** Plain words for the kind of help, used in titles and summaries. */
  noun: string;
  /** Matched against the normalised request. */
  strong: RegExp;
  /** The things the work is done to ("car", "fridge"): they count 2, so a task that names a thing AND a
   *  different service ("translate my car documents") goes to the service, not to a repair of the thing. */
  subject?: RegExp;
  weak?: RegExp;
  asks: Ask[];
  bullets: string[];
  skills: string[];
  budget: [number, number];
  difficulty: Brief['difficulty'];
  /** Done at a place, so "where?" matters. */
  onSite: boolean;
  /** Work with people or animals in your care: adds trust lines to the post. */
  care?: 'child' | 'elder' | 'pet' | 'home';
  /** More than the usual four questions, when every one is about the task itself. */
  maxAsks?: number;
};

export const x = (label: string, cost: number): Opt => ({ label, cost });

// -------------------------------------------------------------- language ----

