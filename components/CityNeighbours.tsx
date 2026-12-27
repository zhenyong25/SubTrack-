import React, { useMemo } from 'react';
import { getBuilding, household, staffRoster, upgradePreview, utilitySaving, type BuildingStatus, type CityState, type CityStats, type PlacedBuilding } from '../services/cityGameService';
import { residentProfile } from '../services/cityResidents';

function Portrait({ person: p }: { person: ReturnType<typeof residentProfile> }) {
  return <svg viewBox="0 0 40 40" aria-hidden="true" className="h-8 w-8 shrink-0 rounded-full bg-slate-200 dark:bg-slate-700">
    <path fill={p.shirt} d="M2 42Q4 27 20 27T38 42Z" />
    {p.hairStyle === 1 && <rect x="8" y="9" width="24" height="23" rx="8" fill={p.hair} />}
    {p.hairStyle === 2 && <circle cx="23" cy="7" r="6" fill={p.hair} />}
    {p.hairStyle === 5 && <ellipse cx="30" cy="19" rx="5" ry="9" fill={p.hair} />}
    <rect x="16" y="23" width="8" height="9" rx="4" fill={p.skin} />
    <rect x="10" y="8" width="20" height="20" rx="9" fill={p.skin} />
    <path fill={p.hair} d={p.hairStyle === 3 ? 'M10 16Q9 6 20 6T30 16Q26 11 20 11T10 16' : 'M9 19Q6 5 20 5T31 19L26 12Q20 16 14 13Z'} />
    {p.hairStyle === 4 && [11, 16, 21, 26, 30].map(x => <circle key={x} cx={x} cy={9 + Math.abs(20 - x) / 3} r="4" fill={p.hair} />)}
    {p.accessory === 0 && <path d="M8 13Q9 3 20 3T32 12L36 15H8Z" fill={p.accent} />}
    {p.accessory === 2 && <path d="M11 30Q20 35 29 30" stroke={p.accent} strokeWidth="4" fill="none" />}
    <g fill="#271d25"><circle cx="15.8" cy="18.5" r="1.25"/><circle cx="24.2" cy="18.5" r="1.25"/></g>
    <path d="M17 23Q20 26 23 23" stroke="#843b36" strokeWidth="1.3" strokeLinecap="round" fill="none"/>
    {p.glasses && <g stroke="#253044" strokeWidth="1.25" fill="none"><circle cx="15.8" cy="18.5" r="3.5"/><circle cx="24.2" cy="18.5" r="3.5"/><path d="M19 18H21"/></g>}
  </svg>;
}

export function CityNeighbours({ building, status }: { building: PlacedBuilding; status: BuildingStatus }) {
  const jobs = status.jobs > 0;
  const local = status.neighbourhood;
  const people = jobs ? staffRoster(building.id, building.type, status.staff)
    : household(building.id, status.residents).map(name => ({ name, role: '' }));
  return <div className="mt-3 rounded-xl border border-border bg-background p-3">
    <div className="flex items-baseline justify-between text-[10px] font-bold uppercase text-secondary">
      <span>{jobs ? 'Staff' : 'Household'}</span>
      <span>{jobs ? `${status.staff} of ${status.jobs} jobs filled` : `${status.residents} residents`}</span>
    </div>
    {local && <p className="mt-2 text-[11px] text-secondary">
      <strong className="text-emerald-700 dark:text-emerald-300">{building.level < 3 ? 'Unlock at level 3' : !status.serviced ? 'Home bonus paused' : `+${local.percent}% home income`}</strong>
      {' · '}Each different interest below earns 5% when a matching place is open within 3 tiles. Up to 15%.
    </p>}
    {!people.length && <p className="mt-2 text-xs text-secondary">{status.road ? 'Build homes nearby to hire staff.' : 'Connect a road to bring staff here.'}</p>}
    <ul className="mt-2 grid max-h-52 grid-cols-1 gap-1 overflow-y-auto text-[11px] text-textMain sm:grid-cols-2 xl:grid-cols-1">
      {people.slice(0, 8).map(({ name, role }, i) => {
        const profile = residentProfile(jobs ? building.id + ':staff' : building.id, i);
        const matched = local?.interests.includes(profile.interest.label);
        return <li key={i} className="flex min-w-0 items-center gap-2 py-1">
          <Portrait person={profile} />
          <div className="min-w-0">
            <p className="truncate font-bold">{name}</p>
            <p className={matched ? 'text-emerald-700 dark:text-emerald-300' : 'text-secondary'}>{role || profile.interest.label}{matched && ' · Nearby'}</p>
          </div>
        </li>;
      })}
    </ul>
    {people.length > 8 && <p className="mt-1 text-[10px] text-secondary">+{people.length - 8} more</p>}
    {local && <details className="mt-2 text-[11px] text-secondary">
      <summary className="cursor-pointer font-semibold text-primary">Places they like</summary>
      {[...new Set(people.slice(0, 8).map((_, i) => residentProfile(building.id, i).interest))].map(hobby =>
        <p className="mt-1" key={hobby.label}><b>{hobby.label}</b> · {hobby.places.map(id => getBuilding(id)?.name).join(', ')}</p>)}
    </details>}
  </div>;
}

export function CityUpgradePreview({ city, building, stats }: { city: CityState; building: PlacedBuilding; stats: CityStats }) {
  const after = useMemo(() => upgradePreview(city, building, city.updatedAt), [city, building]);
  const type = getBuilding(building.type)!;
  const saving = utilitySaving(building.level + Number(Boolean(after)));
  const efficient = saving > 0 && Boolean(type.power || type.water);
  if (!after && !efficient) return null;
  const changes: string[] = [];
  const delta = (label: string, change: number) => {
    const n = Math.round(change * 10) / 10;
    if (n) changes.push(`${n > 0 ? '+' : ''}${n} ${label}`);
  };
  if (after) {
    delta('residents', after.residents - stats.residents);
    delta('jobs', after.jobs - stats.jobs);
    delta('happiness', after.happiness - stats.happiness);
    delta('power supply', after.power.supply - stats.power.supply);
    delta('water supply', after.water.supply - stats.water.supply);
    delta('power demand', after.power.demand - stats.power.demand);
    delta('water demand', after.water.demand - stats.water.demand);
    delta('coins/h', after.incomePerHour - stats.incomePerHour);
  }
  return <div className="mt-3 rounded-lg bg-primary/5 px-3 py-2 text-[11px] text-secondary">
    <p className="font-bold text-textMain">{after ? `Level ${building.level + 1} · City impact` : 'Level 5 · Fully upgraded'}</p>
    {after && <p>{changes.join(' · ') || 'No change to city totals at current service levels.'}</p>}
    {efficient && <p className="mt-1 text-emerald-700 dark:text-emerald-300">{saving}% lower utility use per unit of capacity</p>}
    {after && (after.power.demand > after.power.supply || after.water.demand > after.water.supply) &&
      <p className="mt-1 text-amber-700 dark:text-amber-300">Your city will have a utility shortage.</p>}
  </div>;
}
