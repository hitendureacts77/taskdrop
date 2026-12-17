import { type Task, act } from './core';
import { type NewTask, createTask } from './tasksWrite';

export type ListingInput = {
  title: string;
  description: string;
  priceMinor: number;
  deliveryDays: number;
  category: string | null;
  /** Rough area only ("Kondapur"), or 'Remote'. Never a door-level address. */
  locLabel: string;
  locLat: number | null;
  locLng: number | null;
};

/** `pillar` and `media` are set only when a service is first listed; `updateListing` cannot change them. */
export async function createListing(
  userId: string,
  input: ListingInput & Partial<Pick<NewTask, 'pillar' | 'media'>>,
): Promise<Task> {
  return createTask({
    posterId: userId,
    pillar: input.pillar ?? 'services',
    media: input.media,
    title: input.title,
    description: input.description,
    benchmarkMinor: input.priceMinor,
    timeLimitMinutes: input.deliveryDays * 1440,
    category: input.category,
    locLabel: input.locLabel,
    locArea: input.locLabel,
    locLat: input.locLat,
    locLng: input.locLng,
    kind: 'service',
  });
}

export const updateListing = (id: string, input: ListingInput) => act<Task>('updateListing', { id, ...input, locArea: input.locLabel });

export async function removeListing(id: string): Promise<void> {
  await act<void>('removeListing', { taskId: id });
}

// -------------------------------------------------------- proof of work -----

