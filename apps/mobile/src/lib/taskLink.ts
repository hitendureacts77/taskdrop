/**
 * Where a shared task link (?task=<id>) lands (B148). A task that exists opens on its page; one that does not (gone,
 * closed, never existed) opens the same page with a plain "That task is not available" and a way back, instead of
 * silently showing Home. A read that failed (no connection, a blocked request, a server error) does not mean the task
 * is gone: it opens the same page with "Couldn't load this task" and Try again. Pure, so it can be unit tested.
 */

export const TASK_UNAVAILABLE = 'That task is not available';
export const TASK_LOAD_FAILED = 'Couldn’t load this task';

type LinkedTask = {
  id: string;
  title: string;
  description: string;
  loc_label: string | null;
  benchmark_minor: number;
  /** What it is: a service opens as a worker's service on its first frame, not as a request. */
  kind?: string | null;
  category?: string | null;
  poster_id?: string | null;
  time_limit_minutes?: number | null;
  loc_lat?: number | null;
  loc_lng?: number | null;
};

export type TaskLinkTarget =
  | { screen: 'taskDetail'; params: { row: Record<string, unknown> } }
  | { screen: 'taskDetail'; params: { unavailable: true } }
  | { screen: 'taskDetail'; params: { loadFailed: true } };

/** Read the task, then where its link lands. A read that throws says so (loadFailed); only a read of nothing is "not available". */
export async function readTaskLink(
  taskId: string,
  read: (taskId: string) => Promise<LinkedTask | null>,
  rough: (label: string | null) => string | null,
): Promise<TaskLinkTarget> {
  let task: LinkedTask | null;
  try {
    task = await read(taskId);
  } catch {
    return { screen: 'taskDetail', params: { loadFailed: true } };
  }
  return taskLinkTarget(task, rough);
}

export function taskLinkTarget(task: LinkedTask | null | undefined, rough: (label: string | null) => string | null): TaskLinkTarget {
  if (!task) return { screen: 'taskDetail', params: { unavailable: true } };
  const area = rough(task.loc_label) ?? '';
  return {
    screen: 'taskDetail',
    params: {
      row: {
        id: task.id,
        sponsored: false,
        who: 'Customer',
        rating: '—',
        whoMeta: area,
        tag: 'SERVICES',
        title: task.title,
        meta: area,
        amountMinor: task.benchmark_minor,
        hasMedia: false,
        glyph: '',
        dur: null,
        body: task.description,
        by: null,
        ...(task.category ? { category: task.category } : {}),
        ...(task.kind ? { kind: task.kind === 'service' ? 'service' : 'request' } : {}),
        ...(task.poster_id ? { posterId: task.poster_id } : {}),
        ...(typeof task.time_limit_minutes === 'number' ? { minutes: task.time_limit_minutes } : {}),
        ...(task.loc_lat !== undefined ? { lat: task.loc_lat } : {}),
        ...(task.loc_lng !== undefined ? { lng: task.loc_lng } : {}),
      },
    },
  };
}
