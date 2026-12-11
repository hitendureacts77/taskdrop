import { useMode } from '../providers/ModeProvider';
import { PostTop } from './homeSections/PostTop';
import { EarnTop } from './homeSections/EarnTop';

/**
 * The top of the home screen, above the existing feed. `footer` (Hire's "Workers offering services near you") is
 * drawn after the Ideas block. "Only on TaskDrop" sits high on the page, where "Help improve TaskDrop" was, and "Help
 * improve TaskDrop" closes the page (owner, 28 Nov, second call).
 */
export function HomeSections({ footer }: { footer?: React.ReactNode }) {
  const { mode } = useMode();
  return mode === 'worker' ? <EarnTop /> : <PostTop footer={footer} />;
}

