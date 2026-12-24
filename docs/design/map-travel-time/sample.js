/* Made-up tasks and helpers for the preview. Areas are real places; everything in them is a sample. */
const AREAS = [ // name, latitude, longitude, tasks, helpers
  ['HITEC City', 17.4508, 78.3835, 18, 12], ['Madhapur', 17.4409, 78.3916, 22, 16], ['Kondapur', 17.4588, 78.3631, 20, 18],
  ['Gachibowli', 17.4436, 78.3490, 16, 11], ['Jubilee Hills', 17.4308, 78.4103, 21, 9], ['Banjara Hills', 17.4157, 78.4399, 14, 10],
  ['Ameerpet', 17.4375, 78.4483, 12, 20], ['Begumpet', 17.4462, 78.4650, 8, 7], ['Kukatpally', 17.4931, 78.4054, 17, 22],
  ['Miyapur', 17.4982, 78.3568, 9, 14], ['Manikonda', 17.4037, 78.3766, 13, 15], ['Mehdipatnam', 17.3943, 78.4343, 10, 17],
  ['Financial District', 17.4130, 78.3386, 11, 5], ['Narsingi', 17.3885, 78.3599, 7, 8], ['Tolichowki', 17.4003, 78.4118, 8, 13],
  ['Yousufguda', 17.4387, 78.4280, 9, 12], ['Moosapet', 17.4685, 78.4207, 7, 11], ['Nizampet', 17.5154, 78.3817, 8, 10],
  ['Nallagandla', 17.4775, 78.3060, 6, 5], ['Himayat Nagar', 17.4040, 78.4835, 9, 8], ['Attapur', 17.3672, 78.4307, 6, 9],
  ['Dilsukh Nagar', 17.3689, 78.5256, 8, 12], ['Uppal', 17.4025, 78.5613, 5, 9], ['LB Nagar', 17.3502, 78.5511, 6, 8]
];

const TASKS = [ // icon, title, lowest and highest pay
  ['plug', 'Fix a ceiling fan', 250, 600], ['wrench', 'Repair a leaking tap', 300, 700], ['broom', 'Deep clean a 2 BHK flat', 900, 2400],
  ['truck', 'Move a fridge one floor up', 600, 1500], ['school', 'Maths lessons, Class 8', 500, 1200], ['roller', 'Paint one bedroom', 2500, 4800],
  ['camera', 'Take photos at a birthday', 1500, 4000], ['car', 'Drive for half a day', 700, 1200], ['utensils', 'Cook dinner for ten', 1200, 2600],
  ['leaf', 'Tidy a small garden', 400, 900], ['phone', 'Set up a new phone', 200, 450], ['gift', 'Decorate for a party', 1000, 3200]
];

const SKILLS = [
  ['plug', 'Electrician', 199, 399], ['wrench', 'Plumber', 199, 449], ['broom', 'Home cleaner', 299, 699], ['truck', 'Movers', 499, 999],
  ['school', 'Maths tutor', 300, 600], ['roller', 'Painter', 699, 1499], ['camera', 'Photographer', 999, 2499], ['car', 'Driver', 399, 799],
  ['utensils', 'Home cook', 349, 899], ['scissors', 'Hairdresser at home', 249, 599], ['leaf', 'Gardener', 249, 499]
];
const NAMES = ['Mahesh J.', 'Lakshmi P.', 'Imran S.', 'Sravani K.', 'Ravi T.', 'Fatima B.', 'Kiran M.', 'Anitha R.', 'Joseph D.', 'Swathi N.', 'Naveen G.', 'Pooja V.', 'Salman A.', 'Divya C.', 'Suresh Y.'];

const ICONS = {
  plug: 'M9 3.5v4M15 3.5v4M6.5 7.5h11v3a5.5 5.5 0 0 1-11 0v-3ZM12 16v4.5',
  wrench: 'M14.5 4a4.5 4.5 0 0 0-4.2 6.1L4 16.4 7.6 20l6.3-6.3A4.5 4.5 0 0 0 20 9.5l-2.7 2.7-2.8-.7-.7-2.8L16.5 6A4.5 4.5 0 0 0 14.5 4Z',
  broom: 'M19 3.5l-6 7.5M8.5 11h7.5l1.8 3.3-1.1 6.2H7.8l-1.1-6.2L8.5 11ZM10.3 20.5v-3.3M13.7 20.5v-3.3',
  truck: 'M2.5 6.5h11.5v9.5H2.5zM14 9.5h3.8l3.2 3.5V16h-7M4.6 18a1.9 1.9 0 1 0 3.8 0 1.9 1.9 0 1 0-3.8 0M15.1 18a1.9 1.9 0 1 0 3.8 0 1.9 1.9 0 1 0-3.8 0',
  school: 'M2.5 9.5 12 5l9.5 4.5L12 14 2.5 9.5ZM6.5 11.6v4.4c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-4.4M21.5 9.5v5',
  roller: 'M4.5 4.5h12.5v4.5H4.5zM17 6.75h2.5v5.25H11v3M9.5 15h3v5.5h-3z',
  camera: 'M3.5 8h3.5l2-2.5h6l2 2.5h3.5v11h-17zM8.5 13a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0',
  car: 'M4 16.5v-4.2L6.2 7h11.6l2.2 5.3v4.2H4ZM4 12.3h16M6.5 16.5v2.3M17.5 16.5v2.3M7.5 14.4h.01M16.5 14.4h.01',
  utensils: 'M6.5 3.5v6a2.3 2.3 0 0 0 4.6 0v-6M8.8 3.5v17M17 20.5v-17c-2.2 1.1-3.3 3.6-3.3 6.8v4.2H17',
  scissors: 'M3.8 6.5a2.6 2.6 0 1 0 5.2 0 2.6 2.6 0 1 0-5.2 0M3.8 17.5a2.6 2.6 0 1 0 5.2 0 2.6 2.6 0 1 0-5.2 0M8.4 8.2 20 18M8.4 15.8 20 6',
  leaf: 'M5 19.5C5 11.5 10 6 19.5 4.5c.6 9.5-4.6 15-12.7 15ZM5 19.5l7.5-7.5',
  phone: 'M8.5 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM11 17.5h2',
  gift: 'M4 10h16v3.5H4zM5.5 13.5V20h13v-6.5M12 10v10M12 10c-1.5-3.5-5.5-4-5.5-1.5S12 10 12 10Zm0 0c1.5-3.5 5.5-4 5.5-1.5S12 10 12 10Z',
  close: 'M6 6l12 12M18 6 6 18', back: 'M15 6l-6 6 6 6',
  sun: 'M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.500 0 1 0 10.500 10.500Z', play: 'M8 5v14l11-7z',
  locate: 'M6 12a6 6 0 1 0 12 0 6 6 0 1 0-12 0M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M10.6 12a1.4 1.4 0 1 0 2.8 0 1.4 1.4 0 1 0-2.8 0',
  home: 'M4 11 12 4l8 7v9h-5.500v-5.500h-5V20H4v-9Z', map: 'M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2v-13ZM9 4.5v13M15 6.5v13',
  work: 'M9 3.6h6v2.8H9zM6.4 5h11.2v15.4H6.4zM9.6 11h5M9.6 15h5', wallet: 'M3.5 7.5h17v11h-17zM3.5 10.5h17M16 14h2',
  person: 'M8.500 8a3.500 3.500 0 1 0 7 0 3.500 3.500 0 1 0-7 0M5.500 20a6.500 6.500 0 0 1 13 0'
};

/* Same samples on every visit: a small seeded random generator. */
const SAMPLE = (() => {
  let s = 20261224;
  const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)], out = { earn: [], hire: [] };
  AREAS.forEach(([, lat, lng, tasks, helpers], area) => {
    const spot = () => { const r = .0085 * Math.sqrt(rnd()), a = rnd() * 6.283; return { lat: lat + r * Math.sin(a), lng: lng + r * Math.cos(a) }; };
    for (let i = 0; i < tasks; i++) { const [icon, title, lo, hi] = pick(TASKS); out.earn.push({ id: 'e' + out.earn.length, area, ...spot(), icon, title, price: Math.round((lo + (hi - lo) * rnd()) / 50) * 50, offers: Math.floor(rnd() * 5), ago: 4 + Math.floor(rnd() * 170) }); }
    for (let i = 0; i < helpers; i++) { const [icon, title, lo, hi] = pick(SKILLS); out.hire.push({ id: 'h' + out.hire.length, area, ...spot(), icon, title, name: pick(NAMES), price: Math.round((lo + (hi - lo) * rnd()) / 50) * 50, stars: (4.2 + rnd() * .8).toFixed(1), done: 3 + Math.floor(rnd() * 80), live: rnd() < .45 }); }
  });
  return out;
})();
