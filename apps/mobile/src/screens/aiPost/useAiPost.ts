import { useAiPostState } from './useAiPostState';
import { useAiPostKeep } from './useAiPostKeep';
import { useAiPostFlow } from './useAiPostFlow';
import { useAiPostPrice } from './useAiPostPrice';
import { useAiPostSubmit } from './useAiPostSubmit';
import { buildAiPostParts } from './aiPostParts';
import { useAiPostChrome } from './useAiPostChrome';

/** All the state, handlers and pieces of the posting screen, built in the same order the screen always built them. */
export function useAiPost() {
  const a = useAiPostState();
  const b = useAiPostKeep(a);
  const c = useAiPostFlow(b);
  const d = useAiPostPrice(c);
  const e = useAiPostSubmit(d);
  const f = buildAiPostParts(e);
  return useAiPostChrome(f);
}
