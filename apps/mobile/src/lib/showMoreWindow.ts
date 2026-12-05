/**
 * The maths behind every "Show a few, then Show more / Show less" list (task 1.31), kept apart from the screen so it
 * can be tested: how many rows are open, whether "Show more" and "Show less" appear, and what each tap does.
 */
export type ShowWindow = {
  /** Rows on screen. */
  shown: number;
  /** Rows still hidden. */
  left: number;
  /** "Show more" is offered. */
  canMore: boolean;
  /** "Show less" is offered (only once something beyond the first few is open). */
  canLess: boolean;
  /** The count after a "Show more" tap. */
  moreCount: number;
  /** The count after a "Show less" tap. */
  lessCount: number;
};

export function showWindow(total: number, count: number, first: number, step: number = first): ShowWindow {
  const shown = Math.max(0, Math.min(count, total));
  const left = Math.max(0, total - shown);
  return {
    shown,
    left,
    canMore: left > 0,
    canLess: total > first && shown > first,
    moreCount: Math.min(total, count + step),
    lessCount: first,
  };
}

/** Profile reviews: the 3 newest, then 5 more at a time. */
export const REVIEWS_FIRST = 3;
export const REVIEWS_STEP = 5;
