// Picks a website domain for a referral app so a logo can be fetched for it. Apps in the
// subscription catalog and the bank list are handled by those lists; this covers the brokers,
// wallets, delivery, travel and crypto apps that commonly hand out referral codes.

const KNOWN_APPS: Array<{ pattern: RegExp; domain: string }> = [
  // Investing
  { pattern: /moomoo/i, domain: 'moomoo.com' },
  { pattern: /\bfutu\b/i, domain: 'futunn.com' },
  { pattern: /\btiger\b/i, domain: 'itiger.com' },
  { pattern: /webull/i, domain: 'webull.com.sg' },
  { pattern: /\bibkr\b|interactive brokers/i, domain: 'interactivebrokers.com' },
  { pattern: /\bsyfe\b/i, domain: 'syfe.com' },
  { pattern: /endowus/i, domain: 'endowus.com' },
  { pattern: /stashaway/i, domain: 'stashaway.sg' },
  { pattern: /longbridge/i, domain: 'longbridge.com' },
  { pattern: /\bsaxo\b/i, domain: 'home.saxo' },
  { pattern: /\bpoems\b|phillip/i, domain: 'poems.com.sg' },
  { pattern: /chocolate/i, domain: 'chocolatefinance.com' },
  // Payments and fintech
  { pattern: /revolut/i, domain: 'revolut.com' },
  { pattern: /\bwise\b|transferwise/i, domain: 'wise.com' },
  { pattern: /youtrip/i, domain: 'you.co' },
  { pattern: /\bamaze\b/i, domain: 'amazecard.com' },
  { pattern: /instarem/i, domain: 'instarem.com' },
  { pattern: /heymax/i, domain: 'heymax.ai' },
  { pattern: /bigpay/i, domain: 'bigpayme.com' },
  { pattern: /touch\s?['’]?n\s?go|\btng\b/i, domain: 'tngdigital.com.my' },
  { pattern: /\bboost\b/i, domain: 'myboost.com.my' },
  { pattern: /paypal/i, domain: 'paypal.com' },
  { pattern: /\batome\b/i, domain: 'atome.sg' },
  // Shopping and cashback
  { pattern: /shopee/i, domain: 'shopee.sg' },
  { pattern: /lazada/i, domain: 'lazada.sg' },
  { pattern: /shopback/i, domain: 'shopback.sg' },
  { pattern: /\bfave\b/i, domain: 'myfave.com' },
  { pattern: /taobao/i, domain: 'taobao.com' },
  { pattern: /\btemu\b/i, domain: 'temu.com' },
  { pattern: /qoo10/i, domain: 'qoo10.jp' },
  { pattern: /zalora/i, domain: 'zalora.sg' },
  { pattern: /\bamazon\b/i, domain: 'amazon.sg' },
  // Food, transport and delivery
  { pattern: /\bgrab(pay|food|mart)?\b/i, domain: 'grab.com' },
  { pattern: /gojek/i, domain: 'gojek.com' },
  { pattern: /\bryde\b/i, domain: 'rydesharing.com' },
  { pattern: /\bzig\b|comfortdelgro|\bcdg\b/i, domain: 'zig.live' },
  { pattern: /\btada\b/i, domain: 'tada.sg' },
  { pattern: /\buber\b/i, domain: 'uber.com' },
  { pattern: /lalamove/i, domain: 'lalamove.com' },
  { pattern: /foodpanda/i, domain: 'foodpanda.sg' },
  { pattern: /deliveroo/i, domain: 'deliveroo.com.sg' },
  // Travel
  { pattern: /klook/i, domain: 'klook.com' },
  { pattern: /trip\.com/i, domain: 'trip.com' },
  { pattern: /agoda/i, domain: 'agoda.com' },
  { pattern: /airbnb/i, domain: 'airbnb.com' },
  { pattern: /booking\.com/i, domain: 'booking.com' },
  { pattern: /traveloka/i, domain: 'traveloka.com' },
  { pattern: /kris\s?\+|krisplus/i, domain: 'krisplus.com' },
  // Telco
  { pattern: /circles/i, domain: 'circles.life' },
  { pattern: /\bgomo\b/i, domain: 'gomo.sg' },
  { pattern: /\bgiga\b/i, domain: 'giga.com.sg' },
  { pattern: /\bsimba\b/i, domain: 'simba.sg' },
  { pattern: /myrepublic/i, domain: 'myrepublic.net' },
  // Crypto
  { pattern: /binance/i, domain: 'binance.com' },
  { pattern: /coinbase/i, domain: 'coinbase.com' },
  { pattern: /crypto\.com/i, domain: 'crypto.com' },
  { pattern: /\bokx\b/i, domain: 'okx.com' },
  { pattern: /bybit/i, domain: 'bybit.com' },
  { pattern: /gemini/i, domain: 'gemini.com' },
  { pattern: /coinhako/i, domain: 'coinhako.com' },
  { pattern: /kraken/i, domain: 'kraken.com' },
  { pattern: /kucoin/i, domain: 'kucoin.com' },
  { pattern: /bitget/i, domain: 'bitget.com' },
  { pattern: /\bmexc\b/i, domain: 'mexc.com' },
];

/** Link shorteners and app-store hosts say nothing about which app the link is for. */
const GENERIC_HOSTS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'rebrand.ly', 'short.io', 's.id', 'cutt.ly', 'is.gd', 'linktr.ee',
  'onelink.me', 'app.link', 'page.link', 'go.link', 'adj.st', 'sng.link', 'branch.io', 'lnk.to', 'smart.link',
  'apple.com', 'google.com', 'wa.me', 'whatsapp.com', 't.me', 'telegram.me',
]);
const SECOND_LEVEL = new Set(['com', 'co', 'net', 'org', 'gov', 'edu', 'ac']);

/** `j.moomoo.com` → `moomoo.com`, `www.foo.com.sg` → `foo.com.sg`. */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const keep = labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

export function domainFromLink(link?: string): string | undefined {
  if (!link) return undefined;
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
    if (/^\d+(\.\d+){3}$/.test(url.hostname) || !url.hostname.includes('.')) return undefined;
    const domain = registrableDomain(url.hostname);
    return GENERIC_HOSTS.has(domain) ? undefined : domain;
  } catch { return undefined; }
}

export function knownAppDomain(name: string): string | undefined {
  return KNOWN_APPS.find(app => app.pattern.test(name))?.domain;
}
