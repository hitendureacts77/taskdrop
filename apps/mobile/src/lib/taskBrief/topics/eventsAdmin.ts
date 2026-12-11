// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { type Topic, x } from '../topicTypes.ts';
// @ts-expect-error TS5097: the unit tests run this file in plain Node, which needs the .ts extension
import { PLACE } from '../language.ts';

export const EVENTS_ADMIN_TOPICS: Topic[] = [
  // ---------------------------------------------------- events & planning --
  {
    key: 'decor',
    category: 'Events & Planning',
    noun: 'event decoration',
    strong: /\b(decor|decoration|decorate|balloon|balloons|flower decoration|stage decoration|room decoration|surprise setup|birthday setup)\b/,
    asks: [
      { question: 'What’s the occasion?', label: 'Occasion', options: ['Birthday', 'Anniversary', x('Wedding function', 3), 'Baby shower', 'Office event'], skipIf: /\b(birthday|anniversary|wedding|baby shower|office)\b/ },
      { question: 'What kind of decoration?', label: 'Decoration', options: [x('Balloons', 0.8), x('Flowers', 1.5), x('Theme setup', 1.8), x('Lights', 1)] },
      { question: 'Where?', label: 'Venue', options: ['At home', 'Banquet or hall', 'Restaurant', 'Outdoors'], skipIf: PLACE },
    ],
    bullets: ['Share design ideas or photos before the day', 'Arrive early to finish setup on time', 'Bring all materials and tools', 'Remove decorations after if agreed'],
    skills: ['event_decor'],
    budget: [1000, 5000],
    difficulty: 'medium',
    onSite: true,
  },
  {
    key: 'event',
    category: 'Events & Planning',
    noun: 'event help',
    strong: /\b(wedding|birthday party|party|event|function|anniversary|reception|engagement|puja|pooja|catering|caterer|anchor|dj|event planner|event coordinator)\b/,
    asks: [
      { question: 'What’s the event?', label: 'Event', options: ['Birthday party', x('Wedding', 3), 'Puja or family function', 'Office event'], skipIf: /\b(birthday|wedding|puja|pooja|office|engagement|reception)\b/ },
      { question: 'How many guests?', label: 'Guests', options: [x('Under 20', 0.6), x('20–100', 1), x('100–300', 2), x('300+', 3.5)] },
      { question: 'What help do you need?', label: 'Help', options: ['Coordinate on the day', 'Find vendors', x('Catering', 2), 'DJ or anchor', x('Everything', 2.5)] },
    ],
    bullets: ['Confirm the plan and timeline a few days before', 'Coordinate vendors as agreed', 'Be there from setup to wrap-up', 'Share a cost breakdown upfront'],
    skills: ['event_planning'],
    budget: [2000, 15000],
    difficulty: 'medium',
    onSite: true,
  },
  // ---------------------------------------------------- admin & data entry --
  {
    key: 'govtform',
    category: 'Admin & Data Entry',
    noun: 'form and document help',
    strong: /\b(aadhaar|pan card|passport|voter id|driving licen[cs]e|ration card|birth certificate|income certificate|caste certificate|pf withdrawal|epf|scholarship form|government form|govt form|online application|apply for)\b/,
    weak: /\b(form|forms|application|certificate|documents?|apply)\b/,
    asks: [
      { question: 'Which document or form?', label: 'Document', options: ['Aadhaar', 'PAN', 'Passport', 'Driving licence', 'PF or scholarship', 'Another form'], skipIf: /\b(aadhaar|pan|passport|licen[cs]e|pf|epf|scholarship|voter|ration)\b/ },
      { question: 'What’s the work?', label: 'Work', options: ['New application', 'Update or correction', 'Check the status', 'Book an appointment'] },
      { question: 'Online or in person?', label: 'Mode', options: ['Online is fine', 'Visit the office with me', 'Visit the office for me'] },
    ],
    bullets: ['List the documents needed before starting', 'Fill everything exactly as in my documents', 'Share the application or reference number', 'Never keep copies of my documents after'],
    skills: ['documentation', 'admin'],
    budget: [200, 800],
    difficulty: 'easy',
    onSite: false,
  },
  {
    key: 'dataentry',
    category: 'Admin & Data Entry',
    noun: 'data entry',
    strong: /\b(data entry|typing|type (out|up)|digitise|digitize|pdf to excel|pdf to word|convert pdf|scan documents|organi[sz]e files|copy paste|virtual assistant|inbox|email management)\b/,
    weak: /\b(type|data|entries|pdf|files|admin)\b/,
    asks: [
      { question: 'What’s the work?', label: 'Work', options: ['Typing from images or PDFs', 'Enter data into a sheet', 'Organise files or emails', 'Virtual assistant tasks'] },
      { question: 'How much is there?', label: 'Amount', options: [x('A few pages', 0.5), x('Around 100 entries', 1), x('Hundreds of entries', 2.2), x('Ongoing work', 3)] },
      { question: 'What format do you want back?', label: 'Format', options: ['Excel or Sheets', 'Word or Docs', 'Whatever works'] },
    ],
    bullets: ['Work from the files shared in chat', 'Double-check every entry', 'Deliver in the format asked for', 'Keep all information private'],
    skills: ['data_entry'],
    budget: [300, 1500],
    difficulty: 'easy',
    onSite: false,
  },
  {
    key: 'call',
    category: 'Admin & Data Entry',
    noun: 'someone to make calls for me',
    strong: /\b(call (this|the|a|some|these)|make (a )?calls?|phone (them|the)|call on my behalf|follow up with|book an appointment|customer care|complaint (to|with))\b/,
    asks: [
      { question: 'What should the call achieve?', label: 'Goal', options: ['Get information', 'Book an appointment', 'Raise or follow up a complaint', 'Negotiate a price'] },
      { question: 'How many calls?', label: 'Calls', options: [x('1–2', 1), x('3–10', 2), x('More than 10', 3.5)] },
      { question: 'Which language?', label: 'Language', options: ['English', 'Hindi', 'A regional language', 'Any'] },
    ],
    bullets: ['Use the details shared in chat only', 'Be polite and to the point', 'Note who you spoke to and what was agreed', 'Send a short summary after each call'],
    skills: ['calling', 'admin'],
    budget: [150, 600],
    difficulty: 'easy',
    onSite: false,
  },
];
