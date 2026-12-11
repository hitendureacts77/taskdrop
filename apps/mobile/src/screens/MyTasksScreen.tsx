import { useMode } from '../providers/ModeProvider';
import { MyPosted } from './myTasks/MyPosted';
import { MyWork } from './myTasks/MyWork';

// Shared with Home's sections and the task page; the words live in lib/myTasksBoard.
export { statusBadge } from '../lib/myTasksBoard';


/**
 * My Tasks (posting) / My Work (earning), the Upwork way (D31 v11).
 *
 * The poster side opens with what needs them now, then the task list: an open task is a post getting offers,
 * a task with someone picked is hired work (who, the money held, where it stands, the next step). From a list a
 * poster opens a task, posts a similar one, or closes it (which refunds any escrow, the same path the orders
 * list has always used). On a desktop the list is a table under four summary tiles.
 */
export function MyTasksScreen() {
  const { mode } = useMode();
  return mode === 'worker' ? <MyWork /> : <MyPosted />;
}

// --------------------------------------------------------------- poster -----



// --------------------------------------------------------------- worker -----


