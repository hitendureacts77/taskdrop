// useShowMore must hand back the same `more` / `reset` functions on every render. Find work lists `reset` in an
// effect's dependencies; fresh closures each render made that effect run after every "Show 5 more" tap and set the
// count back to 5 (Staging bug, 18 Dec: "Showing 5 of 193" after three taps).
// No renderer is installed, so this drives the hook with a tiny hook runtime put in React's dispatcher slot.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { useShowMore } from './useShowMore.ts';

type Slot = { v: unknown; deps?: unknown[] };

function runtime() {
  const slots: Slot[] = [];
  let i = 0;
  let dirty = false;
  const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((x, k) => Object.is(x, b[k]));
  const dispatcher = {
    useState(init: unknown) {
      const n = i++;
      if (!slots[n]) slots[n] = { v: typeof init === 'function' ? (init as () => unknown)() : init };
      const set = (u: unknown) => {
        slots[n].v = typeof u === 'function' ? (u as (c: unknown) => unknown)(slots[n].v) : u;
        dirty = true;
      };
      return [slots[n].v, set];
    },
    useMemo(fn: () => unknown, deps: unknown[]) {
      const n = i++;
      if (!slots[n] || !same(slots[n].deps, deps)) slots[n] = { v: fn(), deps };
      return slots[n].v;
    },
    useCallback(fn: unknown, deps: unknown[]) {
      return dispatcher.useMemo(() => fn, deps);
    },
  };
  const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  return {
    render<T>(hook: () => T): T {
      i = 0;
      dirty = false;
      const prev = internals.H;
      internals.H = dispatcher;
      try {
        return hook();
      } finally {
        internals.H = prev;
      }
    },
    get dirty() {
      return dirty;
    },
  };
}

test('more / reset keep their identity across renders', () => {
  const rt = runtime();
  const a = rt.render(() => useShowMore(5));
  const b = rt.render(() => useShowMore(5));
  assert.equal(a.more, b.more);
  assert.equal(a.reset, b.reset);
});

test('tap, re-render, run an effect keyed on reset: the count stays at 10', () => {
  const rt = runtime();
  let more = rt.render(() => useShowMore(5));
  let lastReset = more.reset;
  more.more();
  more = rt.render(() => useShowMore(5));
  // What the Find work effect does: re-run only when `reset` changed.
  if (more.reset !== lastReset) more.reset();
  lastReset = more.reset;
  more = rt.render(() => useShowMore(5));
  assert.equal(more.count, 10);
});
