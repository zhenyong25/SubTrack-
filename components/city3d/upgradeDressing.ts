import * as THREE from 'three';
import type { BuildingType } from '../../services/cityGameService';
import { BuildingKit } from './buildingKit';
import type { ModelContext } from './models';

// Search the perimeter for a free strip of ground. Work in plot fractions so
// a two-tile campus and a single-tile shop can share the same construction kit.
function annexSite(model: THREE.Group, size: number) {
  const obstacles: THREE.Box3[] = [];
  let ground = 0;
  model.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const b = new THREE.Box3().setFromObject(o);
    b.min.divideScalar(size); b.max.divideScalar(size);
    if (b.max.y > 0.045) obstacles.push(b);
    else if (b.max.x - b.min.x >= 0.85 && b.max.z - b.min.z >= 0.65) ground = Math.max(ground, b.max.y);
  });
  // Keep the path to the front door clear. Try both sides before the rear.
  for (const scale of [1, 0.85, 0.7, 0.55, 0.4]) {
    const width = 0.32 * scale, depth = 0.17 * scale;
    for (const side of [0, 1, -1, 2]) for (const offset of [-0.28, 0.28, 0, -0.16, 0.16]) {
      if (side === 0 && Math.abs(offset) < width / 2 + 0.09) continue;
      const edge = 0.464 - depth / 2;
      const rotated = Math.abs(side) === 1;
      const x = rotated ? side * edge : offset, z = rotated ? offset : side === 0 ? edge : -edge;
      const w = (rotated ? depth : width) / 2, d = (rotated ? width : depth) / 2;
      if (!obstacles.some(b => b.max.x > x - w && b.min.x < x + w && b.max.z > z - d && b.min.z < z + d))
        return { x, z, angle: side * Math.PI / 2, scale, ground };
    }
  }
  return null;
}

const stone = '#ede3cc', steel = '#385867', wood = '#995e40', leaf = '#438658';

function buildAnnex(k: BuildingKit, type: BuildingType) {
  const level = k.level;
  const frame = (height: number, color: string) => {
    for (const x of [-0.13, 0.13]) for (const z of [-0.058, 0.058]) k.box(0.015, height, 0.015, x, 0, z, color);
  };
  k.box(0.32, 0.012, 0.17, 0, -0.006, 0, '#b6b5a6');
  if (type.category === 'nature' || type.id === 'publictoilets' || type.noRoad && !type.coastal) {
    // Timber arbour, climbing plants, then a flowering pavilion.
    k.box(0.27, 0.055, 0.08, 0, 0.006, 0, wood);
    k.box(0.27, 0.06, 0.018, 0, 0.055, -0.04, wood);
    if (level >= 3) {
      frame(0.23, wood);
      for (const z of [-0.06, 0.06]) k.box(0.31, 0.02, 0.022, 0, 0.22, z, wood);
      for (let i = -3; i <= 3; i++) k.box(0.022, 0.012, 0.16, i * 0.045, 0.24, 0, stone);
    }
    if (level >= 4) for (let i = -2; i <= 2; i++) {
      k.ball(0.047, i * 0.055, 0.26, 0.026 * (i % 2), i % 2 ? leaf : '#75a747');
      k.ball(0.019, i * 0.055, 0.28, 0.049, i % 2 ? '#ec7770' : '#f0c754');
    }
    if (level === 5) k.roof(0.285, 0.14, 0.105, 0, 0.296, 0, '#247566', 0.006);
  } else if (type.category === 'farming' || type.category === 'industry') {
    // Grain bins or process silos connected by an overhead conveyor.
    const farm = type.category === 'farming', color = farm ? '#b55238' : '#497e93';
    const h = 0.13 + (level - 2) * 0.066;
    for (const x of level >= 3 ? [-0.078, 0.078] : [0]) {
      k.cyl(0.068, h, x, 0.005, 0, color);
      k.cyl(0.073, 0.052, x, h + 0.005, 0, stone, 0.009);
      k.cyl(0.07, 0.016, x, h - 0.024, 0, steel);
    }
    if (level >= 4) {
      k.box(0.05, h + 0.09, 0.05, 0, 0, 0.045, steel);
      k.box(0.23, 0.026, 0.052, 0, h + 0.057, 0, steel);
    }
    if (level === 5) k.block(0.12, 0.1, 0.12, 0, 0, stone, 1, h + 0.086);
  } else if (type.category === 'harbour' || type.category === 'fishing' || type.coastal && type.category === 'services') {
    // Dockside winch and derrick with a suspended cargo hook.
    k.box(0.18, 0.065, 0.12, -0.05, 0.005, 0, steel);
    const h = 0.12 + (level - 2) * 0.075;
    k.cyl(0.034, h, -0.09, 0.07, 0, '#e39334', 0.022);
    k.box(0.27, 0.025, 0.044, 0, h + 0.07, 0, '#e39334');
    k.beam([0.115, h + 0.07, 0], [0.115, 0.08, 0], 0.004, steel);
    k.ring(0.017, 0.005, 0.115, 0.067, 0, steel);
    if (level >= 3) k.block(0.095, 0.075, 0.11, -0.09, 0, '#40848a', 1, h - 0.015);
    if (level >= 4) k.beam([-0.09, h + 0.19, 0], [0.115, h + 0.095, 0], 0.006, steel);
    if (level >= 4) k.box(0.018, 0.1, 0.018, -0.09, h + 0.09, 0, steel);
    if (level === 5) k.box(0.11, 0.09, 0.11, 0.09, 0.008, 0, wood);
  } else if (type.category === 'utilities' || type.category === 'science') {
    // Battery cabinets, inverter bank, photovoltaic roof and a sensor dome.
    for (let i = -1; i <= 1; i++) {
      const x = i * 0.096;
      k.box(0.084, 0.105, 0.12, x, 0.006, 0, steel);
      k.box(0.055, 0.021, 0.01, x, 0.074, 0.06, '#50d5bd');
      if (level >= 3) k.box(0.078, 0.088, 0.1, x, 0.111, 0, stone);
    }
    if (level >= 4) {
      frame(0.24, steel);
      for (const x of [-0.075, 0.075]) k.box(0.145, 0.02, 0.16, x, 0.24, 0, '#295681').rotation.x = 0.18;
    }
    if (level === 5) { k.cyl(0.012, 0.1, 0, 0.252, 0, steel); k.ball(0.069, 0, 0.38, 0, stone); }
  } else if (['shopping', 'dining', 'business'].includes(type.category) && type.id !== 'bank') {
    // Outdoor counter, striped canvas, stocked shelves and an upstairs café.
    const accent = type.category === 'dining' || type.id === 'cafe' ? '#cf503a' : '#247d81';
    k.box(0.28, 0.09, 0.12, 0, 0.005, 0, wood);
    k.box(0.3, 0.016, 0.14, 0, 0.095, 0, stone);
    for (const x of [-0.09, 0, 0.09]) k.ball(0.028, x, 0.118, 0, x < 0 ? '#ffa83b' : leaf);
    if (level >= 3) { frame(0.235, steel); k.awning(0, 0.23, 0.008, 0.31, accent); }
    if (level >= 4) k.block(0.26, 0.14, 0.13, 0, 0, stone, 1, 0.244);
    if (level === 5) { k.roof(0.285, 0.14, 0.08, 0, 0.39, 0, accent, 0.006); k.sign(0, 0.354, 0.07, 0.145, accent); }
  } else if (type.category === 'recreation' || type.category === 'transport') {
    // Tiered seating grows into a covered stand with a timing board.
    const accent = type.category === 'transport' ? '#12847f' : '#cb5238';
    for (let i = 0; i < Math.min(3, level - 1); i++) {
      k.box(0.29, 0.04 + i * 0.048, 0.05, 0, 0.006, 0.052 - i * 0.052, stone);
      k.box(0.28, 0.014, 0.04, 0, 0.046 + i * 0.048, 0.052 - i * 0.052, accent);
    }
    if (level >= 4) { frame(0.25, steel); k.box(0.32, 0.023, 0.16, 0, 0.249, 0, accent).rotation.x = -0.1; }
    if (level === 5) {
      k.box(0.22, 0.105, 0.03, 0, 0.265, 0, steel);
      for (const x of [-0.052, 0.052]) k.box(0.046, 0.046, 0.01, x, 0.296, 0.016, '#f6b938');
    }
  } else {
    // Side wing with a colonnade, upper rooms and a lantern roof.
    const civic = ['civic', 'services', 'culture', 'advisors'].includes(type.category);
    const h = (level - 1) * 0.14, color = civic ? '#327a75' : '#435e78';
    k.block(0.28, h, 0.126, 0, -0.01, civic ? '#ebceb0' : '#b0cacf', level - 1, 0.006, !civic);
    k.box(0.315, 0.025, 0.164, 0, h + 0.006, 0, color);
    if (level >= 3) for (const x of [-0.12, -0.046, 0.046, 0.12]) k.cyl(0.011, h, x, 0.006, 0.065, stone);
    if (level >= 4) k.block(0.16, 0.092, 0.105, 0, 0, stone, 1, h + 0.031);
    if (level === 5) {
      if (civic) k.dome(0.078, 0, h + 0.124, 0, color);
      else k.roof(0.18, 0.13, 0.07, 0, h + 0.13, 0, color, 0.006);
    }
  }
}

export function dressUpgrade(model: THREE.Group, c: ModelContext, level: number, size: number, type: BuildingType) {
  const outer = new THREE.Group();
  outer.name = model.name; outer.userData.smoke = model.userData.smoke; outer.add(model);
  const site = annexSite(model, size);
  if (!site) return model;
  const k = new BuildingKit(c, level);
  buildAnnex(k, type);
  k.group.name = type.category + '-annex-' + level;
  k.group.scale.setScalar(size * site.scale);
  k.group.rotation.y = site.angle;
  k.group.position.set(size * site.x, size * site.ground, size * site.z);
  outer.add(k.group);
  return outer;
}
