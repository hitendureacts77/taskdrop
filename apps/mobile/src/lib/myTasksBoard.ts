/**
 * My tasks / My work the Upwork way (D31 v11, boards MyTasks, MyWork and WebMyTasks): the words for the
 * "Needs you now" card, the 5-step tracks and the "Next step" box, built only from states the lists already
 * load. Pure, tested in Node (myTasksBoard.test.ts); the look lives in components/myTasks.
 *
 * Nothing here decides money: amounts arrive already worked out (packages/rules previews) and formatted.
 */

// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { statusBadge } from './myTasksBoard/status.ts';
export type { BoardTask, Tone } from './myTasksBoard/status.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { posterTabOf, posterListTab, closeMoveOf, isHired, POSTER_STAGES, HUNT_STAGES, posterStage, openDatePassed, lapsedDay, postLine } from './myTasksBoard/posterStages.ts';
export type { ListTabTask } from './myTasksBoard/posterStages.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { clock, deadline, dayMonth, dueShort, dueIn, elapsed, firstName } from './myTasksBoard/timeWords.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { posterNeeds, needsBesides } from './myTasksBoard/posterNeeds.ts';
export type { NeedKind, Need } from './myTasksBoard/posterNeeds.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { workerNeeds, workerHomeNeeds } from './myTasksBoard/workerNeeds.ts';
export type { BoardRow } from './myTasksBoard/workerNeeds.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { posterNextStep } from './myTasksBoard/posterNextStep.ts';
export type { NextStep } from './myTasksBoard/posterNextStep.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { WORKER_STAGES, FINDER_STAGES, workerStage, workerNextStep, workerButton, workerStateLabel, customerShown, closedLine } from './myTasksBoard/workerStages.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { dayDate, whereLine, posterPill, posterDateBits, posterHint, workerPill, datePassedNote, ratedLabel } from './myTasksBoard/pills.ts';
export type { PillTone, Bit, CardHint } from './myTasksBoard/pills.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
export { posterActions, hiredPersonLine, workerWalkedOff, closedWho } from './myTasksBoard/actions.ts';
export type { PosterActKey, PosterAct, HiredPerson } from './myTasksBoard/actions.ts';
