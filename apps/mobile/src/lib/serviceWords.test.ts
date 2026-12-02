import test from 'node:test';
import assert from 'node:assert/strict';
import { keywordIcon, servicePriceMinor, shortService } from './serviceWords.ts';

// Owner, 1 Dec 2026: on the Hire map a poster sees the service first, in a few words, not the price.
test('a service title reads as the service in a few words', () => {
  assert.equal(shortService('I will tutor maths and science for class 10', 'Helper'), 'Maths tutor');
  assert.equal(shortService('I will make social media posts for your brand', 'Helper'), 'Social media posts');
  assert.equal(shortService('I will make social media posts under low cost', 'Helper'), 'Social media posts');
  assert.equal(shortService('I will fix your AC and fridge', 'Helper'), 'AC repair');
  assert.equal(shortService('I will design a logo for your business', 'Helper'), 'Logo design');
  assert.equal(shortService('Deep cleaning for 2BHK flats', 'Helper'), 'Deep cleaning');
  assert.equal(shortService('I will clean your home', 'Helper'), 'Home cleaning');
  assert.equal(shortService('Wedding photography, Hyderabad', 'Helper'), 'Wedding photography');
  assert.equal(shortService('I will service your split or window AC', 'Helper'), 'Split AC repair');
});

// The service titles on staging (read 1 Dec 2026): each short name says the service, not only its object.
test('every staging service title reads as a service', () => {
  const cases: [string, string][] = [
    ['I will build a small business website', 'Small business website'],
    ['I will cook home-style meals for parties', 'Home cooking'],
    ['I will decorate for birthdays and baby showers', 'Birthday decoration'],
    ['I will deep clean kitchens and bathrooms', 'Deep cleaning'],
    ['I will design a logo with 3 options', 'Logo design'],
    ['I will do electrical work: fans, lights, switches', 'Electrician'],
    ['I will do fast, accurate data entry', 'Data entry'],
    ['I will do your bookkeeping in Excel or Tally', 'Bookkeeping'],
    ['I will drive your car (hourly driver)', 'Car driver'],
    ['I will edit reels with captions and music', 'Reels editing'],
    ['I will make social media posts for your brand', 'Social media posts'],
    ['I will rewrite your resume and LinkedIn', 'Resume writing'],
    ['I will run errands and pick-ups around Hitec City', 'Errands'],
    ['I will run errands and same-day drops in the city', 'Errands'],
    ['I will service your split or window AC', 'Split AC repair'],
    ['I will set up and care for balcony gardens', 'Balcony gardening'],
    ['I will shoot events and portraits', 'Event photography'],
    ['I will translate English to Telugu or Hindi', 'English translation'],
    ['I will tutor maths and science (class 6-10)', 'Maths tutor'],
    ['I will write blogs, captions and product copy', 'Blog writing'],
    ['I will write SEO blog posts', 'SEO blog writing'],
    ['Weekend event photography', 'Event photography'],
    ['I will edit videos for YouTube', 'Video editing'],
    ['I will paint your house walls', 'House painting'],
    ['House shifting with packers', 'Moving'],
  ];
  for (const [title, want] of cases) assert.equal(shortService(title, 'Helper'), want, title);
});

test('a short name stays short, and an empty or odd title falls back', () => {
  for (const t of ['I will build a website with booking and payments for small shops anywhere in India', 'I will write very long and detailed product descriptions']) {
    assert.ok(shortService(t, 'Helper').length <= 26, t);
  }
  assert.equal(shortService('', 'Tutoring'), 'Tutoring');
  assert.equal(shortService(null, 'Tutoring'), 'Tutoring');
  assert.equal(shortService('I will', 'Tutoring'), 'Tutoring');
});

test('a service with no price is "ask for a price", never ₹0', () => {
  assert.equal(servicePriceMinor(0), null);
  assert.equal(servicePriceMinor(null), null);
  assert.equal(servicePriceMinor(undefined), null);
  assert.equal(servicePriceMinor(Number.NaN), null);
  assert.equal(servicePriceMinor(-500), null);
  assert.equal(servicePriceMinor(80000), 80000);
});

test('the words of a title pick a clearer icon than the category alone', () => {
  assert.equal(keywordIcon('I will tutor maths'), 'school');
  assert.equal(keywordIcon('I will make social media posts for your brand'), 'megaphone');
  assert.equal(keywordIcon('I will design a logo'), 'palette');
  assert.equal(keywordIcon('I will build your website'), 'code');
  assert.equal(keywordIcon('Wedding photography'), 'camera');
  assert.equal(keywordIcon('Deep cleaning'), 'broom');
  assert.equal(keywordIcon('House shifting with a tempo'), 'truck');
  assert.equal(keywordIcon('Plumber for leaking taps'), 'wrench');
  assert.equal(keywordIcon('Home cooked tiffin'), 'utensils');
  assert.equal(keywordIcon('Something else entirely'), null);
  assert.equal(keywordIcon(null), null);
});
