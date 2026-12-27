import type { ReferralCode } from '../types';

export const REFERRALS_STORAGE_KEY = 'subtrack_referral_codes_v1';
export const REFERRAL_MESSAGE_STORAGE_KEY = 'subtrack_referral_message_v1';
export const REFERRAL_CATEGORIES = ['Banking', 'Investing', 'Crypto', 'Shopping', 'Food & delivery', 'Transport', 'Travel', 'Telco', 'Other'];

export interface ReferralMessageTemplate { subject: string; intro: string; signOff: string }
export const DEFAULT_MESSAGE: ReferralMessageTemplate = {
  subject: 'My referral codes',
  intro: "Hi! If you're signing up for any of these, here are my referral codes. We both usually get a bonus:",
  signOff: 'Thanks!',
};

/** Mail clients start cutting off long mailto: links at around this length. */
export const MAILTO_SAFE_LENGTH = 1800;

export const todayDate = (now = new Date()) => {
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
};

export const isHttpUrl = (value: string) => {
  try { const url = new URL(value); return url.protocol === 'https:' || url.protocol === 'http:'; } catch { return false; }
};

export const isExpired = (item: Pick<ReferralCode, 'expiresOn'>, today = todayDate()) => Boolean(item.expiresOn && item.expiresOn < today);

export function validateReferral(item: ReferralCode): void {
  const app = item.app.trim();
  if (!app) throw new Error('Enter the app or service name.');
  if (app.length > 80) throw new Error('Keep the app name within 80 characters.');
  const code = item.code?.trim() || '';
  const link = item.link?.trim() || '';
  if (!code && !link) throw new Error('Add a referral code, an invite link, or both.');
  if (code.length > 200) throw new Error('Keep the code within 200 characters.');
  if (link && !isHttpUrl(link)) throw new Error('The invite link must start with https:// or http://.');
  if (link.length > 1000) throw new Error('Keep the invite link within 1,000 characters.');
  if ((item.reward || '').length > 300) throw new Error('Keep the reward description within 300 characters.');
  if ((item.category || '').length > 40) throw new Error('Keep the category within 40 characters.');
  if ((item.notes || '').length > 1000) throw new Error('Keep notes within 1,000 characters.');
  if (item.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(item.expiresOn)) throw new Error('Choose a valid expiry date.');
}

/** Trims fields and drops empty optional ones so stored records stay tidy. */
export function normalizeReferral(item: ReferralCode): ReferralCode {
  const opt = (value?: string) => value?.trim() || undefined;
  return { ...item, app: item.app.trim(), code: opt(item.code), link: opt(item.link), reward: opt(item.reward), category: opt(item.category), expiresOn: opt(item.expiresOn), notes: opt(item.notes) };
}

export const sortReferrals = (items: ReferralCode[]) =>
  [...items].sort((a, b) => a.app.localeCompare(b.app, undefined, { sensitivity: 'base' }) || a.createdAt.localeCompare(b.createdAt));

export function matchesSearch(item: ReferralCode, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.app, item.code, item.reward, item.category, item.notes].some(value => value?.toLowerCase().includes(q));
}

/** One block of the message for a single app. */
export function formatReferralBlock(item: ReferralCode): string {
  const lines = [`• ${item.app}${item.code ? ` - code: ${item.code}` : ''}`];
  if (item.link) lines.push(`  ${item.link}`);
  if (item.reward) lines.push(`  You get: ${item.reward}`);
  if (item.expiresOn) lines.push(`  Valid until ${item.expiresOn}`);
  return lines.join('\n');
}

export function buildReferralMessage(items: ReferralCode[], template: Pick<ReferralMessageTemplate, 'intro' | 'signOff'> = DEFAULT_MESSAGE): string {
  const parts = [template.intro.trim(), sortReferrals(items).map(formatReferralBlock).join('\n\n'), template.signOff.trim()];
  return parts.filter(Boolean).join('\n\n');
}

const emailBody = (body: string) => encodeURIComponent(body.replace(/\r?\n/g, '\r\n'));

export function buildMailtoUrl(subject: string, body: string, to = ''): string {
  return `mailto:${encodeURIComponent(to.trim())}?subject=${encodeURIComponent(subject)}&body=${emailBody(body)}`;
}

export function buildGmailComposeUrl(subject: string, body: string, to = ''): string {
  const params = new URLSearchParams({ view: 'cm', fs: '1', su: subject, body });
  if (to.trim()) params.set('to', to.trim());
  return `https://mail.google.com/mail/?${params.toString()}`;
}

export function buildWhatsAppUrl(body: string): string {
  return `https://wa.me/?text=${encodeURIComponent(body)}`;
}
