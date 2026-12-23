import { company, contactLine } from './company';
import { DISPUTE_ACK_HOURS, DISPUTE_DECIDE_WORKING_DAYS, NOT_ALLOWED, NOT_ALLOWED_ACTION } from './disputePolicy';

/**
 * The Terms of Service and Privacy Policy, as data for LegalPage.
 *
 * DRAFTS for a lawyer to review -- written from what the code actually does
 * (what is collected, where it goes, how money moves), not from a template.
 * Every claim is traced to a file in docs/LEGAL_AUDIT.md; when the app changes
 * what it collects or how money moves, change this file and that table in the
 * same commit. Fees and day counts are not repeated here: they are
 * admin-configurable, so the text points at "How fees work", which reads the
 * live values.
 *
 * `npm run legal:export` renders both documents to docs/legal/*.md with
 * [BRACKETED PLACEHOLDERS] for the company details that are still unset.
 */

export type LegalBlock = string | { list: string[] };
export type LegalSection = { heading: string; body: LegalBlock[] };
export type LegalDoc = { title: string; updated: string; intro: string; sections: LegalSection[] };

const UPDATED = '23 December 2026';
// Both documents changed together on 25 November 2026 (chat window: chats are deleted 2 days after a job ends).
const TERMS_UPDATED = '23 December 2026';
const who = company.entity;
// "Acme Pvt Ltd runs TaskDrop", or just "TaskDrop" until the entity is set.
const named = who.toLowerCase() !== 'taskdrop';
const reach = contactLine(company.email);
const officer = [
  company.grievanceName ? `Grievance Officer: ${company.grievanceName}` : 'Grievance Officer',
  company.grievanceEmail ? `Email: ${company.grievanceEmail}` : 'Contact: Help & support in the app',
  ...(company.address ? [`Post: ${company.address}`] : []),
];

export const PRIVACY: LegalDoc = {
  title: 'Privacy Policy',
  updated: UPDATED,
  intro: `${named ? `${who} runs TaskDrop,` : 'TaskDrop is'} an app where people post jobs they need done and others offer to do them, in person nearby or online from anywhere. This policy explains what we collect, why, who it goes to, and the choices you have. It covers the TaskDrop apps and the TaskDrop website.`,
  sections: [
    {
      heading: 'What we collect',
      body: [
        {
          list: [
            'Sign-in: your mobile number, to sign you in with a code sent by text, or with a message you send us from your own WhatsApp. If you sign in with Google or Apple instead, the email address and name they share with us (Apple may give a private relay address). If you set a username and password, the password is stored only in scrambled (hashed) form.',
            'Your date of birth, asked once to confirm you are 18 or over. It is private and never shown on your profile.',
            'Your profile: display name, username, photo, bio, skills, languages, and whether you came to hire, earn or both.',
            'Location, only if you allow it and only while the app is open (TaskDrop never asks for background location). Your exact position is kept private. Other people see an area rounded to about 1 km. The exact place of a job is shared only with the worker hired for it. Place searches you make, and the spot you drag a map pin to (rounded to about 1 km), go through our servers to the place-search services listed below.',
            'What you post and send: job posts, the photos, videos and files you attach, offers, chat messages and chat photos, proof of finished work, reviews, disputes, reports, help requests and feedback. The camera, microphone and photo library are used only when you choose to attach something.',
            'Payments: Razorpay processes card, UPI and net-banking payments on its own page; we never see or store your card number. We keep the amounts, dates, status and reference numbers of payments, refunds and payouts.',
            'Getting paid: to earn, you give the name on your bank account, and the UPI ID, or bank account number and IFSC, you choose to be paid to. We keep them privately, in a store only our servers can read, so that TaskDrop can send you your money when a task is approved. We do not show them to other users. Draft wording, pending legal review.',
            'Activity: when you were last active (shown to others as “Active now”, or how long ago you were last here), tasks you saved, views and taps on promoted posts, who referred you, and people you blocked or reported.',
            'Device and connection: the kind of device (web, Android or iPhone), the app version, the operating system version, and a random install ID that tells one installation of the app from another. A push-notification token if you allow notifications. Your IP address, when you ask for a sign-in code or try a password, so we can stop abuse. Like any online service, the companies that host TaskDrop see your IP address when your phone or browser connects.',
            'Crash reports: sent only if you turn them on. A report holds the error, the part of the app it happened in, your platform, the app version and your account id, never your name, phone number or address. On phones it can also record how you move through the app, with all text, pictures and icons hidden, so a name, address, amount or message is never in it.',
            'On the web, the TaskDrop site keeps your sign-in in your browser’s storage so you stay signed in. On phones it is kept in the phone’s secure storage. We do not use advertising cookies or trackers. We ask before turning on crash reports, on the website and in the app; you can change this any time in Account & settings, Privacy & data.',
          ],
        },
      ],
    },
    {
      heading: 'How we use it',
      body: [
        {
          list: [
            'To run TaskDrop: sign you in, show jobs and people near you, hold and release payments, pay out earnings, and send notifications about your jobs and money.',
            'To keep it safe: limit repeated attempts, stop fraud and abuse, suspend accounts that break the rules, review reports, and settle disputes using the job’s chat and proof of work.',
            'To answer you when you ask for help, and to tell you about changes to TaskDrop, sometimes as a message from our team in the app.',
            'To meet legal duties, such as keeping payment and tax records.',
            'To understand how TaskDrop is used, through totals that do not identify you, and to find and fix problems.',
          ],
        },
        'We do not sell your personal data, and we do not use outside advertising networks. Promoted posts are shown only inside TaskDrop.',
      ],
    },
    {
      heading: 'Who sees it',
      body: [
        'Other people on TaskDrop see your public profile: name, username, photo, bio, skills, languages, rough area, ratings and reviews, how many jobs you have done, how many you left after starting, and your open posts. Your reviews are public. When you send an offer on an open job, other signed-in workers can see your name, rating, price, when you sent it and the time you need; your message goes only to the customer. Once work on a job starts, the customer and the hired worker can see each other’s phone number and the job’s exact address.',
        'Companies that run parts of TaskDrop for us, each receiving only what its job needs. Some of them may process data outside India. Indian law allows this; where a company is outside India it is bound by contract to protect your data.',
        {
          list: [
            'Supabase: our database, sign-in and storage of videos and documents, kept in Mumbai, India.',
            'ImageKit: stores your photos and delivers them to the people allowed to see them, through short-lived private links. It processes and keeps them in India (Mumbai).',
            'Cloudflare: hosts the TaskDrop website, served from servers near you. It receives your IP address when your browser connects.',
            'Vercel: hosts the screens our team uses. Its server code runs in Mumbai, India.',
            'Razorpay: payments and refunds. It also collects what it needs to verify payments, under its own privacy policy. Kept in India.',
            'Our bank: sends workers their money, using the name and the UPI ID or bank account they gave us.',
            'MSG91: sends your sign-in codes by text. Kept in India.',
            'WhatsApp (Meta): sign-in with WhatsApp, if you use it. It handles the message you send us and our reply, with your phone number. It may be kept outside India.',
            'Google: Google sign-in, if you use it; place search through Google Places, which gets the words you type or a position rounded to about 1 km from our servers, not your name or account; and voice typing, which uses your browser’s or phone’s own speech service (Google’s, in Chrome and on most Android phones). Google also checks that requests come from the real TaskDrop app and website (Firebase App Check). Kept on Google’s servers, which may be outside India.',
            'Google Gemini (AI): helps write a task or find work when you ask it to, and helps check chat messages that talk about money, to catch payments outside TaskDrop. It gets only that text, shortened, with the phone numbers, emails and links we recognise hidden, and not your name or account. Google may use this text to improve its products, people at Google may read it, and it may be kept outside India, so please do not type private details there.',
            'Apple: Sign in with Apple and voice typing on iPhone, if you use them.',
            'OpenFreeMap and OpenStreetMap: the map pictures in the app and on the website. Your device asks them for the area you are looking at, so they receive that area and your IP address. They may be kept outside India.',
            'OpenStreetMap (Nominatim) and Photon (by komoot): place search, and turning a map pin into an area name. They get the words you search or a position rounded to about 1 km from our servers, not your name, account or IP address. Kept in Europe.',
            'Expo: delivers push notifications to your phone and sends app updates. Kept in the United States.',
            'Sentry: crash reports, error logs and usage counts (for example, tasks posted), so we can find and fix problems. Reports from your phone or browser are sent only if you allow it; errors on our own servers are always recorded. Kept in the United States or the European Union (Frankfurt, Germany); it never receives your name, phone number or address.',
            'Inngest, which runs our background jobs and alerts our team (for example about a new help request). Kept in the United States; it receives only account numbers (ids) and amounts, never your name, phone number or address, and never email addresses, bank details or UPI IDs.',
          ],
        },
        'Our staff can see account and job details when they handle help requests, reports, disputes, payouts and takedowns. They keep private notes and tags on accounts to do this work. Their actions on accounts and money are recorded in an audit log, and sensitive money actions need a second sign-in step.',
        'We share information with the police, courts or regulators only when the law requires it.',
      ],
    },
    {
      heading: 'How long we keep it',
      body: [
        'We keep your information while your account is open. Payment, refund and payout records are kept for as long as Indian tax and accounting law requires, even after an account closes.',
        'Chat messages and chat photos for a job are kept only while the job is under way and for 2 days after it is finished, then they are deleted automatically. If there is a dispute or a report about the job, they are kept until it is decided and deleted 2 days after that. The job itself, its proof of work, reviews, payments and any dispute decision are kept.',
        'Some records are short-lived: sign-in codes expire after 10 minutes and expired ones are cleared daily; WhatsApp sign-in requests are cleared after a day; the count of codes sent to an IP address is cleared after a day; password attempts (the username and IP address) are kept for 30 days; in-app notifications for 90 days; our internal alert log and our team’s live activity feed for 30 days.',
        'When you delete your account (Account & settings → Delete account), we immediately remove your name, username, photo, bio, skills, location, date of birth, saved payout details, saved tasks, notifications, device records, referrals, blocks and every way of signing in, and sign you out on every device. Every chat message you sent is deleted. Requests nobody had paid for are emptied and taken down along with their chats, and quotes that never became a job are removed. Your photos and files are deleted too, except those a kept record still needs.',
        'What stays, because other people or the law depend on it: paid tasks, with their proof of work and reviews, shown under “Deleted user”; payments, refunds and payouts; disputes, help conversations and reports; and private notes our team wrote. Your phone number and Google or Apple account are released, so signing in with them again starts a new, empty account.',
        'You can delete your account once nothing is still in progress: no money on its way to you, and no task under way or in dispute. The app tells you what is in the way.',
      ],
    },
    {
      heading: 'Your rights',
      body: [
        'Under India’s Digital Personal Data Protection Act, 2023, you can ask us for a summary of the personal data we hold about you, have it corrected or completed, have it erased, withdraw your consent, and nominate someone to act for you if you die or cannot act yourself. In Account & settings, Privacy & data, you can download your data, correct it, remove your payout details, turn off crash reports, nominate someone and delete your account. For anything else, ' +
          reach +
          '. We will delete what we are not required by law to keep.',
        'You can also turn off location, camera, photos and notifications at any time in your phone’s settings.',
      ],
    },
    {
      heading: 'Children',
      body: [
        'TaskDrop is only for people aged 18 or over. If we learn that someone under 18 has an account, we close it and delete their information, except records we must keep because they involve other people’s payments. So that the same phone number or Google or Apple account cannot simply sign up again with a different birth date, we keep a scrambled code made from it (never the number, the email or the birth date itself), and the device remembers the refusal. If you think we got this wrong, contact support.',
      ],
    },
    {
      heading: 'Security',
      body: [
        'Your data travels encrypted. Photos and videos are stored privately and shown through short-lived links. On phones your sign-in is kept in the phone’s secure storage. Access to your data is limited by rules inside the database itself, and we limit repeated sign-in and request attempts. No system is perfectly secure, so please tell us at once if you think your account has been misused.',
      ],
    },
    {
      heading: 'Complaints',
      body: [
        'If you have a concern about how we handle your data, contact our Grievance Officer. We acknowledge complaints within 24 hours and aim to resolve them within 15 days.',
        { list: officer },
        'If you are not satisfied with our answer, you can complain to the Data Protection Board of India.',
      ],
    },
    {
      heading: 'Changes to this policy',
      body: [
        'When we change this policy we update the date at the top, and we tell you in the app before a significant change takes effect.',
      ],
    },
  ],
};

export const TERMS: LegalDoc = {
  title: 'Terms of Service',
  updated: TERMS_UPDATED,
  intro: `These terms are an agreement between you and ${named ? `${who}, which runs TaskDrop` : 'TaskDrop'}. By creating an account or using TaskDrop you agree to them, to the Privacy Policy, and to the copyright rules on the Copyright page.`,
  sections: [
    {
      heading: 'Who can use TaskDrop',
      body: [
        {
          list: [
            'You must be 18 or over and able to make a binding contract. We ask your date of birth when you join.',
            'One account per person. The details you give us must be true, and you are responsible for everything done through your account, so keep your phone and password safe.',
            'We may ask you to confirm details, and we may refuse or close accounts as these terms describe.',
          ],
        },
      ],
    },
    {
      heading: 'What TaskDrop is',
      body: [
        'TaskDrop is a marketplace. Customers describe jobs, to be done in person or online; workers send offers. When a customer accepts an offer, the agreement to do that job is between the customer and the worker. TaskDrop is not the employer or agent of either side and is not a party to that agreement.',
        'Workers are independent. They decide how to do the work and are responsible for their own skills, tools, any licences the job needs, and their own taxes. We do not run background checks. A profile shows a person’s rating, reviews and finished tasks; it does not confirm who the person is.',
      ],
    },
    {
      heading: 'Posts, offers and conduct',
      body: [
        'Describe jobs and offers honestly, and only post work that is legal and safe. You must not post, offer or ask for:',
        { list: NOT_ALLOWED },
        NOT_ALLOWED_ACTION,
        'You must also not use TaskDrop to:',
        {
          list: [
            'harass, threaten, discriminate against or mislead anyone;',
            'post spam, or someone else’s content without permission;',
            'interfere with TaskDrop, its security, or other people’s accounts.',
          ],
        },
        'To protect both sides, a job’s exact address is shared only with the worker who is hired, from the start of the work until the job is finished and the payment is released, and phone numbers stay hidden until work starts. For jobs done in person, take the same care you would with anyone you have just met.',
        'You can report a person or a post from the app, and block a person. Our team reviews reports, and may hide a post, remove content, or suspend an account.',
      ],
    },
    {
      heading: 'Paying and getting paid',
      body: [
        {
          list: [
            'Fees. What TaskDrop charges is on the How fees work page, which always shows the current figures: a Service fee added to the price when you hire, a TaskDrop fee taken from the price when you earn, and a fee on cancellations after work has started. Posting and making offers are free.',
            'Payment is held. When a customer accepts an offer, they pay the price plus the Service fee, through Razorpay. Each job is paid for on its own. TaskDrop holds the money until the job is approved.',
            'Approval. When the worker marks the job done, the customer approves it or asks for changes within the review period shown on the job. If they do neither, the payment is released to the worker automatically.',
            'Earnings. When a job is approved, the price less the TaskDrop fee is sent by TaskDrop to the worker’s UPI ID or bank account, usually within one working day.',
            'Getting paid. TaskDrop keeps no balance for you. To be paid for a job you must first give the name on your bank account and a UPI ID or bank account, which TaskDrop keeps privately to send you the money. We may hold, delay or refuse a payout that looks like fraud or that the law requires us to stop, and payments and payouts can be paused for a while.',
            'Cancelling. If a job is cancelled before work starts, the customer gets their money back the way the app shows when cancelling. If the customer cancels after the worker has started, the worker is paid the cancellation fee for the time they put in, and the rest is refunded.',
            'Chat. The chat for a job opens once the job is locked with a helper and closes 2 days after the job is finished. Its messages and photos are then deleted, unless a dispute or a report is still open, in which case they are kept until it is decided.',
            `Disputes. Either side can report a problem on a job, and the held money stays held until TaskDrop decides. TaskDrop looks at the job, its chat and the proof of work, and decides who receives the held money: either the worker is paid, or the customer is refunded what they paid for the job, or the money is split between them. We aim to acknowledge a report within ${DISPUTE_ACK_HOURS} hours and decide within ${DISPUTE_DECIDE_WORKING_DAYS} working days. That decides the held money on TaskDrop; it does not take away any other legal right you have. Reporting a job without a real reason, again and again, may lead us to limit your account.`,
            'Promoting a post. A promotion is paid once, up front, and does not renew. Once it starts it runs to the end, and the money is not refunded, even if you close the post. If our team stops it, the unused part is refunded. Reach figures are estimates.',
            'Taxes. You are responsible for any tax on what you earn through TaskDrop.',
          ],
        },
      ],
    },
    {
      heading: 'Your content',
      body: [
        'What you post stays yours: your posts, photos, videos, files, chat messages and reviews. You give TaskDrop permission to store, copy, resize and show it, to the extent needed to run and promote TaskDrop, for as long as it is on TaskDrop. You must have the right to post it. The TaskDrop name, logo and app belong to TaskDrop.',
        'We may remove anything that breaks these terms or the law. We respond to copyright notices as described on the Copyright page, and we close the accounts of people who repeatedly post material that infringes someone else’s copyright.',
      ],
    },
    {
      heading: 'Other companies’ services',
      body: [
        'TaskDrop works with other companies, and their own terms apply when you use them through TaskDrop: Razorpay for payments and payouts, MSG91 for sign-in texts, Google and Apple if you sign in with them, and map and place-search services. We are not responsible for their services. The Privacy Policy lists what each receives.',
      ],
    },
    {
      heading: 'Changes and availability',
      body: [
        'We may change, pause or stop parts of TaskDrop, for example for maintenance, or require you to update the app to keep using it. We do not promise TaskDrop will always be available or free of errors.',
      ],
    },
    {
      heading: 'Suspending and closing accounts',
      body: [
        'You can stop using TaskDrop at any time and delete your account in the app, under Account & settings. An account can be deleted once nothing is still in progress: no money on its way to you, and no task under way or in dispute. What we keep after deletion is in the Privacy Policy.',
        'We may suspend or close an account that breaks these terms, belongs to someone under 18, or repeatedly infringes copyright. A suspended account cannot sign in or be paid, and its jobs and money stay where they are until we have looked at them. Money owed to you is still paid out, unless it is part of a dispute, fraud we are investigating, or something the law requires us to hold.',
      ],
    },
    {
      heading: 'Our responsibility',
      body: [
        'We work to keep TaskDrop running and safe, but we provide it as it is. We are not responsible for the quality, safety or legality of jobs, or for what customers and workers do. As far as the law allows, our total liability to you for any claim is limited to the fees you paid TaskDrop in the 12 months before it. Nothing in these terms takes away rights you have under the Consumer Protection Act, 2019 or any other law that cannot be excluded.',
        'If something you post or do in breach of these terms leads to a claim against TaskDrop, you agree to cover the reasonable losses it causes us.',
      ],
    },
    {
      heading: 'Complaints, contact and disputes with us',
      body: [
        'For any complaint about TaskDrop, including about content on it, contact our Grievance Officer. We acknowledge complaints within 24 hours and aim to resolve them within 15 days. For anything else, ' +
          reach +
          '.',
        { list: officer },
        `These terms are governed by the laws of India${company.jurisdiction ? `, and the courts at ${company.jurisdiction} have jurisdiction over any dispute about them` : ''}.`,
      ],
    },
    {
      heading: 'Changes to these terms',
      body: [
        'When we change these terms we update the date at the top, and we tell you in the app before a significant change takes effect. If you keep using TaskDrop after that, the new terms apply.',
      ],
    },
  ],
};

export const REFUNDS: LegalDoc = {
  title: 'Cancellation and Refunds',
  updated: '7 December 2026',
  intro: 'How cancelling a task works on TaskDrop, and when money comes back. This page is part of the Terms of Service.',
  sections: [
    {
      heading: 'Cancelling a task',
      body: [
        {
          list: [
            'Before work starts: cancelling costs nothing and your money comes back.',
            'After the worker has started: the worker is paid a cancellation fee for the time they put in, and the rest is refunded. The current fee is on the How fees work page in the app.',
            'If the agreed date has passed and the work has not been sent: you can cancel and get everything back.',
            'Once the work has been handed in: report a problem on the task instead of cancelling.',
          ],
        },
      ],
    },
    {
      heading: 'If something is wrong with the work',
      body: [
        `Either side can report a problem on a task, and the money stays held until TaskDrop decides. We aim to acknowledge a report within ${DISPUTE_ACK_HOURS} hours and decide within ${DISPUTE_DECIDE_WORKING_DAYS} working days.`,
        'The decision is that the worker is paid, or the customer is refunded what they paid for the task including the service fee, or the money is split between them.',
      ],
    },
    {
      heading: 'How a refund reaches you',
      body: [
        'Refunds go back through Razorpay to the card, UPI account or bank account you paid with. They usually arrive within 5 to 7 working days, depending on your bank.',
      ],
    },
    {
      heading: 'Promoted posts',
      body: [
        'A promotion is paid once, up front. Once it starts it runs to the end and is not refunded, even if you close the post. If our team stops it, the unused part is refunded.',
      ],
    },
    {
      heading: 'Questions',
      body: ['For help with a cancellation or a refund, ' + reach + '.'],
    },
  ],
};

export const SHIPPING: LegalDoc = {
  title: 'Shipping and Delivery',
  updated: '7 December 2026',
  intro: 'TaskDrop sells no physical goods, ships nothing and charges no shipping fee. It is a marketplace for services.',
  sections: [
    {
      heading: 'How a service is delivered',
      body: [
        {
          list: [
            'In person: the worker does the task at the place agreed on the task.',
            'Online: the worker does the task remotely and sends the work and its proof through TaskDrop.',
          ],
        },
        'The date for each task is agreed between the customer and the worker, and shown on the task.',
      ],
    },
    {
      heading: 'Checking and approving',
      body: [
        'When the worker marks the task done, the customer approves it or asks for changes within the review period shown on the task. The money stays held until then.',
        'If the agreed date has passed and the work has not been sent, the customer can cancel and get everything back.',
      ],
    },
    {
      heading: 'Tasks that move an item',
      body: ['Where a task includes picking up or dropping off an item, the worker does it as part of that task. TaskDrop does not run a courier or shipping service.'],
    },
    {
      heading: 'Questions',
      body: ['For any question about a task, ' + reach + '.'],
    },
  ],
};

export const CONTACT: LegalDoc = {
  title: 'Contact Us',
  updated: '7 December 2026',
  intro: `${named ? `${who} runs TaskDrop.` : 'TaskDrop.'} We reply within 24 hours, usually much sooner.`,
  sections: [
    {
      heading: 'Write to us',
      body: [
        {
          list: [
            `Email: ${company.email}`,
            'In the app: Help & support',
            ...(company.address ? [`Post: ${company.address}`] : []),
          ],
        },
      ],
    },
    {
      heading: 'Complaints',
      body: ['For a complaint about TaskDrop or content on it, contact our Grievance Officer. We acknowledge complaints within 24 hours and aim to resolve them within 15 days.', { list: officer }],
    },
  ],
};
