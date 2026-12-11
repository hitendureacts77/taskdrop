
/**
 * Everything the "What's on your mind?" posting flow knows about turning a
 * sentence into a task post.
 *
 * The writer is the quick writer below: keyword rules that decide which quick
 * questions to ask and what the post says. It runs on the device -- posting
 * does not use AI, by the owner's choice -- so it is instant and never fails.
 */

// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { CATEGORIES, TOP_CATEGORIES, pillarFor } from './taskBrief/categories.ts';
export type { Pillar, Category } from './taskBrief/categories.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { WRITING_STYLES } from './taskBrief/briefTypes.ts';
export type { WritingStyle, QuickQuestion, Answer, Brief } from './taskBrief/briefTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { TEMPLATE_TAGS, TEMPLATES, IDEAS } from './taskBrief/templates.ts';
export type { TemplateTag, Template, Idea } from './taskBrief/templates.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { titleFrom, factLabel } from './taskBrief/title.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { quantityFactor } from './taskBrief/cost.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { difficultyFromJobSize, briefToDescription } from './taskBrief/writePost.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { askQuestions, linkedQuestions, answersSayOnline, askBrief } from './taskBrief/ask.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { WHEN_OPTIONS, dueFor, postingDue, pickedHasPassed } from './taskBrief/when.ts';
export type { WhenKey } from './taskBrief/when.ts';
