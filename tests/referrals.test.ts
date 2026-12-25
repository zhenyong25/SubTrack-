import test from 'node:test';
import assert from 'node:assert/strict';
import type { ReferralCode } from '../types';
import { buildGmailComposeUrl, buildMailtoUrl, buildReferralMessage, isExpired, matchesSearch, REFERRALS_STORAGE_KEY, validateReferral } from '../services/referralMath';
import { deleteReferral, loadReferrals, saveReferral } from '../services/referralService';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) } });

const now = '2026-12-01T00:00:00.000Z';
const grab: ReferralCode = { id: 'g', app: 'Grab', code: 'JOHN123', reward: 'S$5 off first ride', category: 'Transport', notes: 'private', createdAt: now, updatedAt: now };
const revolut: ReferralCode = { id: 'r', app: 'Revolut', link: 'https://revolut.com/referral/john', reward: 'S$20', createdAt: now, updatedAt: now };

test('message lists apps alphabetically, includes code, link and reward, and never private notes', () => {
  const message = buildReferralMessage([revolut, grab], { intro: 'Hi!', signOff: 'Cheers' });
  assert.equal(message, 'Hi!\n\n• Grab - code: JOHN123\n  You get: S$5 off first ride\n\n• Revolut\n  https://revolut.com/referral/john\n  You get: S$20\n\nCheers');
  assert.ok(!message.includes('private'));
  assert.equal(buildReferralMessage([grab], { intro: ' ', signOff: '' }), '• Grab - code: JOHN123\n  You get: S$5 off first ride');
});

test('email links encode subject, body and CRLF line breaks', () => {
  const url = buildMailtoUrl('My codes & more', 'a\nb', 'x@y.com');
  assert.equal(url, 'mailto:x%40y.com?subject=My%20codes%20%26%20more&body=a%0D%0Ab');
  const gmail = new URL(buildGmailComposeUrl('Subj', 'line1\nline2'));
  assert.equal(gmail.searchParams.get('body'), 'line1\nline2');
  assert.equal(gmail.searchParams.get('su'), 'Subj');
});

test('validation needs an app and a code or link, and only http(s) links', () => {
  assert.throws(() => validateReferral({ ...grab, app: ' ' }), /app or service/);
  assert.throws(() => validateReferral({ ...grab, code: '', link: '' }), /code, an invite link/);
  assert.throws(() => validateReferral({ ...revolut, link: 'javascript:alert(1)' }), /https/);
  assert.doesNotThrow(() => validateReferral(revolut));
});

test('search and expiry helpers', () => {
  assert.ok(matchesSearch(grab, 'john'));
  assert.ok(matchesSearch(grab, 'transport'));
  assert.ok(!matchesSearch(grab, 'revolut'));
  assert.ok(isExpired({ expiresOn: '2026-01-01' }, '2026-06-01'));
  assert.ok(!isExpired({ expiresOn: '2026-06-01' }, '2026-06-01'));
  assert.ok(!isExpired({}, '2026-06-01'));
});

test('local codes persist, edits replace in place, and deletes remove them', async () => {
  store.clear();
  await saveReferral(grab); await saveReferral({ ...revolut, code: '  ' });
  await saveReferral(grab); // a retried save must not duplicate
  let items = await loadReferrals();
  assert.deepEqual(items.map(item => item.app), ['Grab', 'Revolut']);
  assert.equal(items[1].code, undefined);
  await saveReferral({ ...grab, code: 'NEW1' });
  items = await loadReferrals();
  assert.equal(items.length, 2); assert.equal(items[0].code, 'NEW1');
  await deleteReferral('g');
  assert.deepEqual((await loadReferrals()).map(item => item.id), ['r']);
  assert.ok(store.has(REFERRALS_STORAGE_KEY));
});

test('logo domains come from known app names, then from the invite link, ignoring shorteners', async () => {
  const { domainFromLink, knownAppDomain, registrableDomain } = await import('../services/referralLogo');
  assert.equal(knownAppDomain('Futu'), 'futunn.com');
  assert.equal(knownAppDomain('moomoo SG'), 'moomoo.com');
  assert.equal(knownAppDomain('GrabPay'), 'grab.com');
  assert.equal(knownAppDomain('Grabbit Studio'), undefined); // no partial-word matches
  assert.equal(knownAppDomain('Grab'), 'grab.com');
  assert.equal(registrableDomain('j.moomoo.com'), 'moomoo.com');
  assert.equal(registrableDomain('www.foo.com.sg'), 'foo.com.sg');
  assert.equal(domainFromLink('https://j.moomoo.com/0PgJ8Q'), 'moomoo.com');
  assert.equal(domainFromLink('https://bit.ly/abc'), undefined);
  assert.equal(domainFromLink('https://myapp.onelink.me/x'), undefined);
  assert.equal(domainFromLink('javascript:alert(1)'), undefined);
});
