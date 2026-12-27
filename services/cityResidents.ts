// Names, appearances and favourite outings all use the resident's place in
// their household. Building elsewhere cannot reshuffle a family's appearance.
const interests = [
  { label: 'Garden walks', places: ['park', 'pocketgarden', 'rosegarden', 'botanicalgarden', 'picnicgrove'] },
  { label: 'Sport', places: ['basketballcourt', 'tennisclub', 'footballground', 'sportscentre', 'publicpool', 'citystadium', 'skatepark'] },
  { label: 'Local food', places: ['cafe', 'bakery', 'market', 'noodleshop', 'foodcourt', 'farmersmarket', 'icecreamparlour'] },
  { label: 'Art & music', places: ['bandstand', 'theatre', 'concerthall', 'communitygallery', 'artsstudio', 'cinema', 'sculpturegarden'] },
  { label: 'Wildlife', places: ['duckpond', 'wetlandreserve', 'dairyfarm', 'redbarn', 'urbanforest', 'bamboogrove'] },
  { label: 'Exploring', places: ['publiclibrary', 'bookshop', 'observatory', 'localmuseum', 'clocktower', 'weatherstation'] },
  { label: 'Watersports', places: ['fishingjetty', 'anglershut', 'marinaoffice', 'sailingclub', 'ferryterminal', 'lighthouse'] },
];

const skinTones = ['#f3cfb3', '#e8b48f', '#c98e62', '#a8693f', '#794731', '#f7dcc8', '#d9a47a'];
const shirts = ['#e63946', '#457b9d', '#2a9d8f', '#f4a261', '#8d6cab', '#f1f1ee', '#264653', '#e9c46a', '#ef6590', '#357bea', '#6a994e', '#bc4749'];
const pants = ['#1d3557', '#2b2d42', '#6c584c', '#495057', '#22333b', '#a68a64', '#3d405b'];
const hairColors = ['#211a21', '#3b2516', '#5a3a22', '#8a5a2b', '#c9a15d', '#363039', '#a33b20', '#b5b4b3'];
const shoes = ['#1f1f1f', '#5b3a29', '#f2f2f2', '#2f3e46'];
const accents = ['#f3b732', '#3a4969', '#f16657', '#169a8c', '#875ac9', '#edf4df'];

function identity(home: string, slot: number) {
  let seed = 2166136261;
  for (let i = 0; i < home.length; i++) seed = Math.imul(seed ^ home.charCodeAt(i), 16777619);
  return Math.imul(seed ^ slot, 2654435761) >>> 0;
}
export const residentInterest = (home: string, slot: number) => interests[identity(home, slot) % interests.length];

export function residentProfile(home: string, slot: number) {
  let seed = identity(home, slot);
  const roll = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const pick = (colors: string[]) => colors[Math.floor(roll() * colors.length)];
  return {
    interest: residentInterest(home, slot), skin: pick(skinTones), shirt: pick(shirts), pants: pick(pants),
    hair: pick(hairColors), shoes: pick(shoes), accent: pick(accents), hairStyle: Math.floor(roll() * 6),
    accessory: Math.floor(roll() * 5), glasses: roll() < 0.27, dress: roll() < 0.28,
    height: 0.88 + roll() * 0.22, build: 0.9 + roll() * 0.25, pace: 0.117 + roll() * 0.065,
  };
}
