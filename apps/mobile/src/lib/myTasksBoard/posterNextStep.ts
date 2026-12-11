// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type BoardTask, payWaitWords } from './status.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { deadline, dueShort, firstName } from './timeWords.ts';

export type NextStep = { tone: 'accent' | 'gold' | 'signal'; text: string };

/** The tinted "Next step" box of a hired card: one sentence, with the deadline when there is one. */
export function posterNextStep(task: BoardTask, x: { name: string | null; payText: string; now: number }): NextStep | null {
  const who = firstName(x.name);
  const wait = payWaitWords(task);
  if (wait) return { tone: 'accent', text: wait.hint(who ?? 'the worker') };
  switch (task.status) {
    case 'LOCKED':
      if (task.hunt_until) return task.funded_at ? { tone: 'accent', text: 'Paid. Your find is ready to open.' } : { tone: 'signal', text: `Pay ${x.payText} to open the find.` };
      return task.funded_at
        ? { tone: 'accent', text: `Paid. ${who ?? 'The worker'} starts next.` }
        : { tone: 'signal', text: `Pay ${x.payText} so ${who ?? 'the worker'} can start. Contacts are shared once work starts.` };
    case 'TASK_STARTED':
      return { tone: 'accent', text: `${who ?? 'The worker'} is working${task.due_at ? ` · due ${dueShort(task.due_at, x.now)}` : ''}` };
    case 'OVERDUE':
      return { tone: 'gold', text: `Past the agreed time. ${who ?? 'The worker'} is still on it.` };
    case 'WORK_DONE':
      if (task.hunt_until)
        return { tone: 'gold', text: `Your find is open. Approve it, or report a problem${task.auto_complete_at ? `, by ${deadline(task.auto_complete_at)}. After that it is released automatically.` : '.'}` };
      return {
        tone: 'gold',
        text: task.auto_complete_at
          ? `${who ?? 'The worker'} sent the work. Approve, or ask for changes, by ${deadline(task.auto_complete_at)}. After that it is released automatically.`
          : `${who ?? 'The worker'} sent the work. Approve it, or ask for changes.`,
      };
    case 'REVISION_REQUESTED':
      return { tone: 'accent', text: `You asked for changes. ${who ?? 'The worker'} is fixing it.` };
    case 'DISPUTED':
      return { tone: 'signal', text: 'Problem reported. Money stays held until TaskDrop decides.' };
    default:
      return null;
  }
}

