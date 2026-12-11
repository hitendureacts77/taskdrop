import { PosterOptionsStep } from '../../components/PosterOptionsStep';
import type { CtxG } from './useAiPostChrome';

export function renderExtrasStep(s: CtxG) {
  const { prompt, remote, opts, huntHelp, price, orderedRegulars, suggestions, changeOptions } = s;
  return (
    <PosterOptionsStep
      value={opts}
      onChange={changeOptions}
      suggestions={suggestions}
      regulars={orderedRegulars}
      prompt={prompt}
      remote={remote}
      priceMinor={price * 100}
      onHuntHelp={huntHelp.show}
    />
  );
}
