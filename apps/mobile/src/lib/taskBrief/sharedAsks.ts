// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type Ask, x } from './topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { PLACE } from './language.ts';

export const WHERE_HOME: Ask = {
  question: 'Where should this happen?',
  label: 'Location',
  options: ['At my home', 'At my office', 'Somewhere nearby', 'I’ll share the address in chat'],
  skipIf: PLACE,
};

export const SIZE: Ask = {
  question: 'How big is the place?',
  label: 'Size',
  options: [x('1 room', 0.6), x('1 BHK', 1), x('2 BHK', 1.5), x('3 BHK or bigger', 2.2), x('Office or shop', 1.8)],
  skipIf: /\b(\d ?bhk|\d ?rk|studio|one room|1 room|single room|villa|duplex)\b/,
};

// Questions that fit any kind of task. They are asked when a request has already
// answered the topic's own, so no one is left with a single question.
export const JOB_SIZE: Ask = {
  question: 'How big is the task?',
  label: 'Task size',
  options: [x('Small, under an hour', 0.7), 'Medium, a few hours', x('Large, most of a day or more', 1.8)],
  skipIf: /\b\d+ ?(hours?|hrs?|days?)\b/,
};

export const PRIORITY: Ask = {
  question: 'What matters most to you?',
  label: 'Priority',
  options: [x('Lowest price', 0.9), 'A fair price and good work', x('Best quality', 1.2), x('Getting it done fast', 1.2)],
  skipIf: /\b(cheap|cheapest|best quality|fastest|budget)\b/,
};

export const ACCESS: Ask = {
  question: 'Will someone be there to meet the worker?',
  label: 'Access',
  options: ['I’ll be there', 'A family member or neighbour will', 'We’ll arrange it in chat'],
};

export const UPDATES: Ask = {
  question: 'How should the worker keep you updated?',
  label: 'Updates',
  options: ['Photos or screenshots as they go', 'Only when it’s done', 'Message me if there’s a question'],
};

export const PHOTOS: Ask = {
  question: 'Can you share photos or files?',
  label: 'Photos',
  options: ['Yes, I’ll add them to the post', 'I’ll send them in chat', 'No photos needed'],
};

export const GENERAL_ON_SITE: Ask[] = [JOB_SIZE, PRIORITY, ACCESS, PHOTOS];
export const GENERAL_ONLINE: Ask[] = [JOB_SIZE, PRIORITY, UPDATES, PHOTOS];

