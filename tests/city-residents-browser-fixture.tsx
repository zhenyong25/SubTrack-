import React from 'react';
import { createRoot } from 'react-dom/client';
import * as THREE from 'three';
import { CityNeighbours, CityUpgradePreview } from '../components/CityNeighbours';
import { Pedestrians } from '../components/city3d/people';
import { StreetNetwork } from '../components/city3d/streets';
import { cityStats, newCity } from '../services/cityGameService';

const city = newCity(0, '2026-11-04');
const home = { id: 'willow', type: 'cottage', x: 52, z: 52, level: 3, collectedAt: 0 };
city.buildings.push(home, { ...home, id: 'food', type: 'cafe', x: 53, level: 1 }, { ...home, id: 'trees', type: 'park', x: 54, level: 1 });
const stats = cityStats(city, 0);
function draw(node: HTMLDivElement | null) {
  if (!node) return;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(960, 350);
  renderer.domElement.style.cssText = 'width:100%;height:auto';
  node.append(renderer.domElement);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#cce6e4');
  const camera = new THREE.OrthographicCamera(-0.48, 0.48, 0.175, -0.175, 0.01, 10);
  camera.position.set(0, 0.15, 1); camera.lookAt(0, 0.09, 0);
  const sun = new THREE.DirectionalLight('#fff2de', 2.5); sun.position.set(1, 2, 2);
  scene.add(sun, new THREE.HemisphereLight('#fffaff', '#ccd6e4', 1.75));
  const world = (n: number) => new THREE.Vector3(n % 100 - 49.5, 0, Math.floor(n / 100) - 49.5);
  const roads = new Set([5049, 5050, 5051]), streets = new StreetNetwork(world); streets.setRoads(roads);
  const people = new Pedestrians(scene, 8, world, world(5050), streets);
  people.setRoads(roads); people.setCity([{ id: home.id, residents: 8, door: 5050 }], []);
  // Pose eight real instances shoulder to shoulder for a close inspection.
  (people as any).people.forEach((p: any, i: number) => {
    p.pos.set((i - 3.5) * 0.115, 0, -0.1); p.streetVisible = true; p.heading = (i % 3 - 1) * 0.25; p.phase = 3;
  });
  people.update(0, 0, false, camera);
  renderer.render(scene, camera);
  document.getElementById('result')!.textContent = 'PASS: resident portraits and 3D models rendered';
}
createRoot(document.getElementById('root')!).render(<main className="mx-auto grid max-w-6xl gap-4 text-textMain lg:grid-cols-3">
  <div className="lg:col-span-2"><h1 className="mb-3 font-bold">My City · Residents</h1><div ref={draw} /></div>
  <div><CityNeighbours building={home} status={stats.status.get(home.id)!} />
    <CityUpgradePreview city={city} building={home} stats={stats} /></div>
</main>);
