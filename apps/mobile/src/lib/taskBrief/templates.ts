import type { IconName } from '../../components/Icon';

export type TemplateTag = 'Errands' | 'Quick tasks' | 'Creative' | 'Tech' | 'Study' | 'Work' | 'Advice';

export type Template = {
  key: string;
  title: string;
  sub: string;
  tag: TemplateTag;
  icon: IconName;
  /** What lands in the composer, ready to edit. */
  prompt: string;
  hot?: boolean;
};

export const TEMPLATE_TAGS: TemplateTag[] = ['Errands', 'Quick tasks', 'Creative', 'Tech', 'Study', 'Work', 'Advice'];

/** Starting points for a post. Each one opens the composer pre-filled. */
export const TEMPLATES: Template[] = [
  { key: 'ask-people', title: 'Get opinions', sub: 'Honest answers from real people', tag: 'Quick tasks', icon: 'users', prompt: 'Ask 10 people which of these two options they prefer and why: ' },
  { key: 'find-quotes', title: 'Price check', sub: 'Who has it and what they charge', tag: 'Errands', icon: 'search', prompt: 'Find 3 shops near me that sell ' },
  { key: 'offload', title: 'Hand off a task', sub: 'A finished piece of your work', tag: 'Work', icon: 'briefcase', prompt: 'I need someone to finish this piece of work for me: ' },
  { key: 'edit-reel', title: 'Reel editing', sub: 'Your footage, cut with music', tag: 'Creative', icon: 'play', prompt: 'Edit my raw footage into a 30-second reel with music and captions', hot: true },
  { key: 'refer-me', title: 'Job referral', sub: 'An intro, or who to reach', tag: 'Errands', icon: 'send', prompt: 'Looking for an employee referral at ' },
  { key: 'done-it', title: 'Talk to someone experienced', sub: 'Advice and next steps', tag: 'Advice', icon: 'help', prompt: 'I want advice from someone who has already ' },
  { key: 'promote', title: 'Grow my page', sub: 'Posts, and how they performed', tag: 'Creative', icon: 'trending', prompt: 'Help me promote my Instagram page for my small business' },
  { key: 'design', title: 'Logo & design', sub: 'Artwork in the sizes you need', tag: 'Creative', icon: 'edit', prompt: 'Design a logo for my ' },
  { key: 'govt-form', title: 'Govt form help', sub: 'Filled in and ready to submit', tag: 'Errands', icon: 'list', prompt: 'Help me fill and submit my ', hot: true },
  { key: 'make-call', title: 'Make a call for me', sub: 'What was said and agreed', tag: 'Errands', icon: 'phone', prompt: 'Call this office and find out ', hot: true },
  { key: 'shoot-reel', title: 'Shoot a video', sub: 'Filmed and edited, ready to post', tag: 'Creative', icon: 'play', prompt: 'Shoot and edit a short reel of my ' },
  { key: 'resume', title: 'Resume fix', sub: 'Line-by-line fixes, ATS ready', tag: 'Work', icon: 'edit', prompt: 'Review my resume and fix it for the ATS for a role in ' },
  { key: 'fix-site', title: 'Website fix', sub: 'The broken thing, working again', tag: 'Tech', icon: 'settings', prompt: 'Fix this problem on my website: ' },
  { key: 'exam-prep', title: 'Revision plan', sub: 'A plan for what to revise first', tag: 'Study', icon: 'list', prompt: 'Make me a revision plan for my exam on ' },
  { key: 'portfolio', title: 'Portfolio website', sub: 'A one-page site with your work', tag: 'Tech', icon: 'compass', prompt: 'Build a one-page portfolio website for my work as a ' },
  { key: 'shops-near', title: 'Repair shops nearby', sub: 'Which shops, the price, a number', tag: 'Errands', icon: 'pin', prompt: 'Find shops near me that repair ', hot: true },
  { key: 'local-help', title: 'Local workers', sub: 'Three people, with rates', tag: 'Errands', icon: 'users', prompt: 'Find me 3 reliable ' },
  { key: 'area', title: 'Civic complaint', sub: 'Photos of it done, and the ticket', tag: 'Errands', icon: 'flag', prompt: 'Report the broken streetlight on my road to the municipality and share the complaint number' },
  { key: 'signups', title: 'Real signups', sub: 'Real signups, with proof', tag: 'Quick tasks', icon: 'check', prompt: 'Get 20 real people to sign up for ' },
  { key: 'check-this', title: 'On-the-spot check', sub: 'Confirmed answers, and who said so', tag: 'Quick tasks', icon: 'eye', prompt: 'Visit this place and check whether ' },
];

/** "What can we help you with?" -- situations, shuffled on the explore page. */
export type Idea = { title: string; prompt: string; tag: string; budget?: string };

export const IDEAS: Idea[] = [
  { title: 'Moving to a new city?', prompt: 'I need help finding a good neighbourhood and local services in ', tag: 'Local Guide', budget: '₹500–1,000' },
  { title: 'Career change?', prompt: 'I need help with a resume review and a mock interview for ', tag: 'Career', budget: '₹500–2,000' },
  { title: 'Photo overload?', prompt: 'Organise my phone photos into albums by trip and year', tag: 'Organisation' },
  { title: 'Budget chaos?', prompt: 'Make me a monthly household budget spreadsheet', tag: 'Finance' },
  { title: 'Eating healthier?', prompt: 'Make me a vegetarian meal plan and shopping list for the week', tag: 'Lifestyle' },
  { title: 'Admin piling up?', prompt: 'I need a virtual assistant to sort my email inbox for an hour a day', tag: 'Admin' },
  { title: 'Got a podcast?', prompt: 'Transcribe my podcast episode and write show notes', tag: 'Audio' },
  { title: 'Social media help?', prompt: 'Make a 2-week content calendar for my small business Instagram', tag: 'Marketing' },
  { title: 'Wedding coming up?', prompt: 'I need a coordinator to manage vendors on my wedding day', tag: 'Events', budget: '₹10,000–20,000' },
  { title: 'Language barrier?', prompt: 'Translate my product descriptions from English to Hindi', tag: 'Translation' },
  { title: 'Bike acting up?', prompt: 'I need a mechanic to look at my scooter at home', tag: 'Repairs', budget: '₹300–800' },
  { title: 'Renting a flat?', prompt: 'Visit a flat before I rent it and send me photos and a video', tag: 'Local Checks', budget: '₹300–600' },
];


// ------------------------------------------------------ built-in writer ----

/*
 * How a sentence becomes a post, with no AI and no network call:
 *
 *  1. normalise()  lower-cases the request and maps common Hinglish and
 *                  spelling variants onto the English words below
 *                  ("scooty" -> scooter, "nal" -> tap, "safai" -> cleaning).
 *  2. topicFor()   scores the request against every topic -- strong words
 *                  count 3, supporting words 1 -- and picks the best match,
 *                  so "fix the leaking tap in my kitchen" is plumbing, not
 *                  a kitchen clean-up.
 *  3. questions    each topic's own questions, minus any the request already
 *                  answers ("2 BHK", "my scooter"), plus "where?" for on-site
 *                  work when no place was given. Always three or four: when
 *                  the request answers most of them, general questions
 *                  (job size, what matters most, access or updates, photos)
 *                  fill the gap.
 *  4. the post     the answers become facts, the topic adds its checklist,
 *                  and the price range moves with the answers (a 3 BHK costs
 *                  more than one room), with urgency and regular-job notes.
 *
 * To support a new kind of task, add a topic to TOPICS.
 */

