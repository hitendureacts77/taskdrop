import { type Task } from '../../data/api';
import { statusBadge } from '../../screens/MyTasksScreen';
import { posterPill } from '../../lib/myTasksBoard';
import { liveRound, payWait } from '../../lib/taskMoney';
import { type PublishedStep } from '../HomeDesktop';

/**
 * What a poster should do next with one of their tasks (plan D22, A4): a line and the one button. Colour by whose
 * move it is (decision 6): theirs in the mode's colour, waiting on someone else grey, a problem coral. A date that
 * has passed says so plainly instead of a red "overdue".
 */
export function nextStep(task: Task, offers: number): PublishedStep {
  switch (task.status) {
    case 'OPEN':
      if (liveRound(task)) return { line: posterPill(task, offers, Date.now()).label, button: 'Open', tone: 'muted' };
      return offers > 0
        ? { line: `${offers} offer${offers === 1 ? '' : 's'} waiting`, button: 'Choose', tone: 'accent' }
        : { line: 'Waiting for offers', button: 'Open', tone: 'muted' };
    case 'LOCKED':
      return task.funded_at
        ? { line: 'Worker about to start', button: 'Open', tone: 'muted' }
        : payWait(task) !== 'pay'
          ? { line: statusBadge(task).label, button: 'Open', tone: 'muted' }
          : { line: 'Pay to start', button: 'Pay', tone: 'accent' };
    case 'TASK_STARTED':
      return { line: 'Work underway', button: 'Track', tone: 'muted' };
    case 'WORK_DONE':
      return { line: 'Work done · check it', button: 'Review', tone: 'accent' };
    case 'REVISION_REQUESTED':
      return { line: 'Changes asked', button: 'Open', tone: 'muted' };
    case 'OVERDUE':
      return { line: 'The date has passed', button: 'Open', tone: 'signal' };
    case 'DISPUTED':
      return { line: 'Problem reported', button: 'Open', tone: 'signal' };
    default:
      return { line: statusBadge(task).label, button: 'Open', tone: 'muted' };
  }
}
