import { useEffect, useState } from 'react';
import { EmptyState, LoadFailed, TopBar } from '../../components/kit';
import { Screen } from '../../components/ui';
import { useNav } from '../../providers/NavProvider';
import { getTask } from '../../data/api';
import { TASK_LOAD_FAILED, TASK_UNAVAILABLE, readTaskLink } from '../../lib/taskLink';
import { roughPlace } from '../../lib/place';

/**
 * A shared link to a task that does not exist or is closed (B148): a plain message and a way back, not silently Home.
 */
export function TaskUnavailable() {
  const { back, go } = useNav();
  return (
    <Screen padded={false}>
      <TopBar title="Task" onBack={back} />
      <EmptyState icon="briefcase" title={TASK_UNAVAILABLE} body="It may have been closed or removed." actionLabel="Go to Home" onAction={() => go('home')} />
    </Screen>
  );
}

/**
 * A shared link whose read failed (no connection, a blocked request, a server error): the task may be live, so it says
 * it could not load and offers Try again, which reads it again and opens it (or "not available") on this same step.
 */
export function TaskLoadFailed() {
  const { params, back, replace } = useNav();
  const [busy, setBusy] = useState(false);
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const retry = () => {
    if (!taskId || busy) return;
    setBusy(true);
    void readTaskLink(taskId, getTask, roughPlace).then((to) => {
      setBusy(false);
      if (!('loadFailed' in to.params)) replace(to.screen, { ...to.params, taskId });
    });
  };
  return (
    <Screen padded={false}>
      <TopBar title="Task" onBack={back} />
      <LoadFailed title={TASK_LOAD_FAILED} onRetry={retry} />
    </Screen>
  );
}

/**
 * Opened with only a task id (the support ticket's "About this task"): the task is read first, then this same step
 * shows it, "not available" or "couldn't load".
 */
export function TaskById() {
  const { params, back, replace } = useNav();
  const taskId = typeof params.taskId === 'string' ? params.taskId : null;
  const focusOffer = params.focus === 'offer';
  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    void readTaskLink(taskId, getTask, roughPlace).then((to) => {
      // An Apply or Edit offer that opened the page by id keeps asking for the offer box (task 1.32 A).
      if (alive) replace(to.screen, { ...to.params, taskId, ...(focusOffer ? { focus: 'offer' } : {}) });
    });
    return () => {
      alive = false;
    };
  }, [taskId, replace, focusOffer]);
  if (!taskId) return <TaskUnavailable />;
  return (
    <Screen padded={false}>
      <TopBar title="Task" onBack={back} />
    </Screen>
  );
}
