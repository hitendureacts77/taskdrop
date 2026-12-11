import { View } from 'react-native';
import { WORK_TABS, workTabIndex } from '../../lib/workTabs';
import { CONTENT_INSET } from '../../navigation/DesktopPage';

// The desktop page's scroll content: ListPage's own padding, plus the inset the page header's content sits at.
export const LIST_SCROLL = { paddingTop: 8, paddingBottom: 32, paddingHorizontal: CONTENT_INSET } as const;

/** Desktop table rows shown before "Show more". */
export const DESK_PAGE = 10;

/** The server answers the hired-person look-up for up to this many tasks per call (myTaskPeople). */
export const PEOPLE_CHUNK = 100;

/** One row of the phone list. The phone draws only the rows near the screen (review C9). */
export type ListRow = { key: string; node: () => React.ReactNode };
export const rowKey = (r: ListRow) => r.key;
export const drawRow = ({ item }: { item: ListRow }) => <View>{item.node()}</View>;
/** Cards drawn straight away, after the blocks above the list. */
export const FIRST_CARDS = 8;
/** Phone: cards of My tasks shown before "Show more" (and each tap adds this many). */
export const PHONE_FIRST = 5;

export const POSTER_TABS = ['Open', 'In progress', 'Completed', 'Closed'] as const;
export const TAB_NOUN = ['open tasks', 'tasks in progress', 'completed tasks', 'closed tasks'] as const;

// "Closed", not "Done": it holds finished jobs. Offers the customer did not pick are under "Offer results" (plan 1.40 B),
// never in both. The tabs are named in lib/workTabs and opened by name, not by place.
export const WORKER_TABS: string[] = WORK_TABS.map((x) => x.label);
export const WORKER_NOUN = ['active tasks', 'offers waiting', 'offer results', 'closed'] as const;
export const TAB = { active: workTabIndex('active'), sent: workTabIndex('sent'), results: workTabIndex('results'), closed: workTabIndex('closed'), saved: workTabIndex('saved'), services: workTabIndex('services') };
