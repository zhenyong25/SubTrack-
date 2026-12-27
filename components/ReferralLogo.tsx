import React, { useMemo, useState } from 'react';
import { BUNDLED_SERVICES, findServiceForLogo } from '../services/serviceCatalog';
import { useServiceCatalog } from '../services/serviceCatalogStore';
import { getServiceLogoUrls, getSubscriptionLogoDataUrl } from '../services/subscriptionLogoService';
import { findBank, getBankLogoUrls } from '../services/bankLogoService';
import { domainFromLink, knownAppDomain } from '../services/referralLogo';

/** Logo sources for a referral app, best guess first: known referral apps, the subscription
 *  catalog, banks, then whatever site the invite link points at. */
export function useReferralLogoUrls(app: string, link?: string): string[] {
  const catalog = useServiceCatalog();
  return useMemo(() => {
    const name = app.trim();
    if (!name) return [];
    const fromDomain = (domain?: string) => domain ? getBankLogoUrls({ name, domain }) : [];
    const service = findServiceForLogo(name, catalog) || (catalog === BUNDLED_SERVICES ? undefined : findServiceForLogo(name, BUNDLED_SERVICES));
    const bank = findBank(name);
    return [...new Set([
      ...fromDomain(knownAppDomain(name)),
      ...getServiceLogoUrls(service),
      ...(bank ? getBankLogoUrls(bank) : []),
      ...fromDomain(domainFromLink(link)),
    ])];
  }, [app, link, catalog]);
}

export default function ReferralLogo({ app, link, className = 'h-full w-full' }: { app: string; link?: string; className?: string }) {
  const candidates = useReferralLogoUrls(app, link);
  const [failed, setFailed] = useState<string[]>([]);
  const fallback = getSubscriptionLogoDataUrl(app || '?');
  const src = candidates.find(url => !failed.includes(url)) || fallback;
  return <img src={src} alt="" className={`${className} object-contain`} loading="lazy" decoding="async" referrerPolicy="origin"
    onLoad={event => {
      // Favicon services answer unknown sites with a tiny generic globe instead of an error.
      const image = event.currentTarget;
      if (src !== fallback && image.naturalWidth > 0 && image.naturalWidth < 24) setFailed(previous => previous.includes(src) ? previous : [...previous, src]);
    }}
    onError={() => { if (src !== fallback) setFailed(previous => previous.includes(src) ? previous : [...previous, src]); }} />;
}
