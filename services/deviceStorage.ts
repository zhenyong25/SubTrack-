// When this device's storage (about 5 MB on phones) is full, saving your own records must still work.
// Space is freed in order of what costs least to lose:
//  1. caches the app simply downloads again;
//  2. PokemonPriceTracker price caches (the server keeps their history);
//  3. the oldest days of free-source price snapshots (kept on this device only), down to 30 days.
const REFETCHABLE = [
  'subtrack_pokemon_set_info_v2', 'subtrack_pokemon_events_v1:', 'subtrack_pokemon_shops_v1:',
  'subtrack_card_market_v1:', 'subtrack_service_catalog_v1', 'subtrack_crypto_cache_v1',
  'subtrack_crypto_daily_prices_v1', 'subtrack_crypto_past_prices_v1',
];
const PPT_PREFIX = 'subtrack_ppt_prices_v1:';
const MARKET_PREFIX = 'subtrack_pokemon_market_v1:';
const KEEP_SNAPSHOTS = 30;

export function isQuotaError(error: unknown) {
  if (!(error instanceof DOMException)) return false;
  return error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || error.code === 22 || error.code === 1014;
}

const keys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((k): k is string => !!k);

// Frees space one step at a time; returns false once nothing more can be freed.
function freeStep(step: number): boolean {
  const all = keys();
  if (step === 0) {
    const found = all.filter(k => REFETCHABLE.some(prefix => k.startsWith(prefix)));
    found.forEach(k => localStorage.removeItem(k));
    return true;
  }
  if (step === 1) {
    all.filter(k => k.startsWith(PPT_PREFIX)).forEach(k => localStorage.removeItem(k));
    return true;
  }
  if (step === 2) {
    for (const k of all.filter(key => key.startsWith(MARKET_PREFIX))) {
      try {
        const list = JSON.parse(localStorage.getItem(k) || '[]');
        if (Array.isArray(list) && list.length > KEEP_SNAPSHOTS) localStorage.setItem(k, JSON.stringify(list.slice(0, KEEP_SNAPSHOTS)));
      } catch { /* unreadable: leave it */ }
    }
    return true;
  }
  return false;
}

// Runs write(); if the device is full, frees space step by step and tries again.
export function writeWithSpace(write: () => void) {
  for (let step = 0; ; step++) {
    try { write(); return; }
    catch (error) {
      if (!isQuotaError(error) || !freeStep(step)) {
        if (isQuotaError(error)) throw new Error('This device\'s storage is full, so the card could not be saved. Delete some photos or other app data and try again.');
        throw error;
      }
    }
  }
}
