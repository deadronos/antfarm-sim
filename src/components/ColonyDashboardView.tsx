import React, { useMemo, useRef } from 'react';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { GRID_D, GRID_W, SPECIES_MAP, SUBSTRATE_MAP } from '../sim/config';
import { evaluateMilestones } from '../sim/milestones';
import { ColonyFocus, ColonySnapshot } from '../sim/types';
import { ColonyArchiveCard } from './dashboard/ColonyArchiveCard';
import { SparklineChart } from './dashboard/SparklineChart';

interface ColonyDashboardViewProps {
  engine: AntColonyEngine;
  snapshot: ColonySnapshot;
  onOpenSetup: () => void;
  onOpenTerrarium: () => void;
  onForceRefresh: () => void;
  onManualSave: () => boolean;
  onImportJson: (payload: unknown) => { ok: true } | { ok: false; error: string };
  onResetAutosave: () => void;
}

const FOCUS_ORDER: readonly ColonyFocus[] = ['balanced', 'excavate', 'forage'];

const FOCUS_COPY: Record<ColonyFocus, { label: string; note: string }> = {
  balanced: {
    label: 'Balanced',
    note: 'Equilibrated allocation across foraging, subterranean excavation, and larval care.',
  },
  excavate: {
    label: 'Excavate',
    note: 'Excavation priority: workers carve deep galleries and enlarge the surface crater.',
  },
  forage: {
    label: 'Forage',
    note: 'Foraging priority: maximum recruitment along amber pheromone trails.',
  },
};

export const ColonyDashboardView: React.FC<ColonyDashboardViewProps> = ({
  engine,
  snapshot,
  onOpenSetup,
  onOpenTerrarium,
  onForceRefresh,
  onManualSave,
  onImportJson,
  onResetAutosave,
}) => {
  const species = SPECIES_MAP[snapshot.speciesId];
  const substrate = SUBSTRATE_MAP[snapshot.substrateId];
  const focusInfo = FOCUS_COPY[snapshot.focus];
  const focusRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const milestones = useMemo(() => evaluateMilestones(snapshot), [snapshot]);
  const completedCount = milestones.filter((m) => m.completed).length;

  const handleSetFocus = (focus: ColonyFocus) => {
    engine.setFocus(focus);
    onForceRefresh();
  };

  const handleFocusKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % FOCUS_ORDER.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + FOCUS_ORDER.length) % FOCUS_ORDER.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = FOCUS_ORDER.length - 1;
    }
    if (nextIdx !== -1) {
      e.preventDefault();
      handleSetFocus(FOCUS_ORDER[nextIdx]);
      focusRefs.current[nextIdx]?.focus();
    }
  };

  const handleDropFood = () => {
    const x = 10 + engine.nextRandom() * (GRID_W - 20);
    const z = 10 + engine.nextRandom() * (GRID_D - 20);
    const y = engine.getSurfaceY(x, z) - 0.35;
    engine.dropFoodAt(x, y, species.preferredFood, z);
    onForceRefresh();
  };

  const handleMistTank = () => {
    engine.mistAt();
    onForceRefresh();
  };

  const statusStyle =
    snapshot.healthStatus === 'Thriving'
      ? 'text-emerald-300 bg-emerald-500/15 border-emerald-400/35'
      : snapshot.healthStatus === 'Alert'
        ? 'text-rose-300 bg-rose-500/15 border-rose-400/35'
        : 'text-amber-300 bg-amber-500/15 border-amber-400/35';

  return (
    <div className="min-h-screen flex flex-col bg-obsidian-950 text-stone-100">
      {/* Compact Header */}
      <header className="w-full border-b border-white/10 bg-obsidian-900/90 backdrop-blur-md px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-md bg-gradient-to-br from-amber-500 to-amber-700 text-obsidian-950 flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                pest_control
              </span>
            </div>
            <div className="flex items-baseline gap-2.5">
              <span className="font-headline text-[19px] font-bold text-stone-100">
                Formicarium Lab
              </span>
              <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[11px] text-stone-300">
                Biometrics &amp; Telemetry
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-2.5" aria-label="Primary navigation">
            <button
              type="button"
              onClick={onOpenSetup}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/[0.12] text-stone-200 text-[13px] font-label transition-colors"
            >
              <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                tune
              </span>
              Colony Setup
            </button>

            <button
              type="button"
              onClick={onOpenTerrarium}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 text-obsidian-950 font-bold text-[13px] font-label transition-colors"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                view_in_ar
              </span>
              Open 3D Terrarium
            </button>
          </nav>
        </div>
      </header>

      {/* Main Analytics Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-6 py-7 flex flex-col gap-6">
        {/* Heading + Colony Focus Switcher */}
        <section className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2.5">
              <h1 className="font-headline text-[28px] font-bold text-stone-50">
                {snapshot.colonyName}
              </h1>
              <span
                role="status"
                className={`px-2 py-0.5 rounded border text-[11px] font-label ${statusStyle}`}
              >
                {snapshot.healthStatus}
              </span>
            </div>
            <p className="text-[13px] text-stone-400">
              <span className="italic text-amber-300/90">{species.name}</span> · Day {snapshot.day} ·{' '}
              {substrate.name} Substrate · {snapshot.excavatedCm3} cm³ excavated
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="font-mono text-[11px] text-stone-400 uppercase tracking-wider">
              Directive
            </span>
            <div
              role="radiogroup"
              aria-label="Colony priority focus"
              className="inline-flex items-center p-1 rounded-lg bg-obsidian-900 border border-white/10 gap-1"
            >
              {FOCUS_ORDER.map((mode, idx) => {
                const active = snapshot.focus === mode;
                return (
                  <button
                    key={mode}
                    ref={(el) => {
                      focusRefs.current[idx] = el;
                    }}
                    role="radio"
                    type="button"
                    aria-checked={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => handleSetFocus(mode)}
                    onKeyDown={(e) => handleFocusKeyDown(e, idx)}
                    className={`px-3 py-1 rounded text-[12px] font-label transition-colors ${
                      active
                        ? 'bg-amber-500 text-obsidian-950 font-semibold'
                        : 'text-stone-400 hover:text-stone-100 hover:bg-white/5'
                    }`}
                  >
                    {FOCUS_COPY[mode].label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Top KPI Strip */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Key metrics">
          <article className="rounded-xl bg-obsidian-900 border border-white/10 p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-stone-400 uppercase">Colony Census</span>
              <span className="material-symbols-outlined text-[19px] text-amber-400" aria-hidden="true">
                groups
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-headline text-[30px] font-bold tabular-nums text-stone-50">
                {snapshot.population}
              </span>
              <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                +{snapshot.growthPerWeek}/wk
              </span>
            </div>
            <span className="text-[12px] text-stone-400 tabular-nums">
              {snapshot.adultCount} Adults ({snapshot.callowCount} Callow) · {snapshot.broodCount} Brood
            </span>
          </article>

          <article className="rounded-xl bg-obsidian-900 border border-white/10 p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-stone-400 uppercase">Honeydew &amp; Seeds</span>
              <span className="material-symbols-outlined text-[19px] text-amber-300" aria-hidden="true">
                water_drop
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-headline text-[30px] font-bold tabular-nums text-stone-50">
                {snapshot.nectarPct}%
              </span>
              <span className="font-mono text-[11px] text-stone-400 tabular-nums">
                {snapshot.nectarMg} mg
              </span>
            </div>
            <span className="text-[12px] text-stone-400 tabular-nums">
              {snapshot.trophallaxisEvents} mouth-to-mouth trophallaxis exchanges
            </span>
          </article>

          <article className="rounded-xl bg-obsidian-900 border border-white/10 p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-stone-400 uppercase">Brood Pipeline</span>
              <span className="material-symbols-outlined text-[19px] text-sky-400" aria-hidden="true">
                egg_alt
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-headline text-[30px] font-bold tabular-nums text-stone-50">
                {snapshot.broodCount}
              </span>
              <span className="font-mono text-[11px] text-sky-300 tabular-nums">
                {snapshot.nextEclosionHours}h to hatch
              </span>
            </div>
            <span className="text-[12px] text-stone-400 tabular-nums">
              {snapshot.eggCount} Eggs · {snapshot.larvaCount} Larvae · {snapshot.pupaCount} Pupae
            </span>
          </article>

          <article className="rounded-xl bg-obsidian-900 border border-white/10 p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[11px] text-stone-400 uppercase">Microclimate</span>
              <span className="material-symbols-outlined text-[19px] text-emerald-400" aria-hidden="true">
                thermostat
              </span>
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-headline text-[30px] font-bold tabular-nums text-stone-50">
                {snapshot.moisturePct}%
              </span>
              <span className="font-mono text-[12px] text-stone-300 tabular-nums">
                {snapshot.temperatureC.toFixed(1)}°C
              </span>
            </div>
            <span className="text-[12px] text-stone-400">
              Queen Vitality {snapshot.queenVitality}% · {substrate.name}
            </span>
          </article>
        </section>

        {/* Live Telemetry Sparklines */}
        <section className="grid grid-cols-1 md:grid-cols-3 gap-4" aria-label="Historical telemetry trends">
          <SparklineChart
            data={snapshot.history}
            accessor={(p) => p.population}
            stroke="#f59e0b"
            fillId="grad-pop"
            label="Population Trend"
            unit=" ants"
          />
          <SparklineChart
            data={snapshot.history}
            accessor={(p) => p.nectarPct}
            stroke="#34d399"
            fillId="grad-nectar"
            label="Nectar Reserve"
            unit="%"
          />
          <SparklineChart
            data={snapshot.history}
            accessor={(p) => p.moisturePct}
            stroke="#38bdf8"
            fillId="grad-moist"
            label="Substrate Humidity"
            unit="%"
          />
        </section>

        {/* Main 12-Column Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 8 Columns: Reserves + Caste Role Allocation */}
          <div className="lg:col-span-8 flex flex-col gap-6">
            <section className="rounded-xl bg-obsidian-900 border border-white/10 p-5 flex flex-col gap-4">
              <header className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div>
                  <h2 className="font-headline text-[18px] font-bold text-stone-100">
                    Metabolic Reserves
                  </h2>
                  <p className="text-[12px] text-stone-400">
                    Direct terrarium interventions immediately propagate to active foragers.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDropFood}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 text-[12px] font-label transition-colors"
                  >
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      water_drop
                    </span>
                    Feed {species.preferredFood}
                  </button>
                  <button
                    type="button"
                    onClick={handleMistTank}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200 text-[12px] font-label transition-colors"
                  >
                    <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                      humidity_percentage
                    </span>
                    Mist Tank
                  </button>
                </div>
              </header>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { label: 'Honeydew Nectar', pct: snapshot.nectarPct, sub: `${snapshot.nectarMg} mg`, color: 'bg-amber-400' },
                  { label: 'Botanical Seeds', pct: snapshot.seedsPct, sub: `${snapshot.seedsMg} mg`, color: 'bg-yellow-500' },
                  { label: 'Insect Protein', pct: snapshot.proteinPct, sub: `${snapshot.proteinMg} mg`, color: 'bg-rose-400' },
                  species.hasFungusGarden
                    ? { label: 'Leucoagaricus Fungus', pct: snapshot.fungusBiomassPct, sub: 'Symbiotic biomass', color: 'bg-emerald-400' }
                    : { label: 'Soil Humidity', pct: snapshot.moisturePct, sub: substrate.name, color: 'bg-sky-400' },
                ].map((bar) => (
                  <div key={bar.label} className="flex flex-col gap-1.5">
                    <div className="flex justify-between text-[12px]">
                      <span className="font-semibold text-stone-200">{bar.label}</span>
                      <span className="font-mono text-stone-400 tabular-nums">
                        {bar.pct}% · {bar.sub}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-obsidian-950 border border-white/10 overflow-hidden">
                      <div
                        className={`h-full ${bar.color} rounded-full transition-all duration-300`}
                        style={{ width: `${bar.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Caste & Role Allocation Table */}
            <section className="rounded-xl bg-obsidian-900 border border-white/10 overflow-hidden">
              <header className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
                <div>
                  <h2 className="font-headline text-[18px] font-bold text-stone-100">
                    Caste &amp; Division of Labor
                  </h2>
                  <p className="text-[12px] text-stone-400">{focusInfo.note}</p>
                </div>
                <span className="font-mono text-[11px] text-stone-400 tabular-nums">
                  {snapshot.adultCount} Active Adults
                </span>
              </header>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[13px]">
                  <thead>
                    <tr className="border-b border-white/10 bg-obsidian-950/50 font-mono text-[11px] text-stone-400 uppercase">
                      <th className="px-5 py-2.5">Role / Caste</th>
                      <th className="px-4 py-2.5">Count</th>
                      <th className="px-4 py-2.5">Primary Behavior</th>
                      <th className="px-5 py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.08]">
                    <tr>
                      <td className="px-5 py-2.5 font-semibold text-stone-100">Royal Queen</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">1</td>
                      <td className="px-4 py-2.5 text-stone-400">Oviposition &amp; pheromone regulation</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[12px] text-emerald-400 tabular-nums">
                        {snapshot.queenVitality}% Vitality
                      </td>
                    </tr>
                    <tr>
                      <td className="px-5 py-2.5 font-semibold text-stone-100">Forager Workers</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">{snapshot.roleCounts.forager}</td>
                      <td className="px-4 py-2.5 text-stone-400">Trail laying, surface harvesting, trophallaxis</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[12px] text-amber-300">
                        Active
                      </td>
                    </tr>
                    <tr>
                      <td className="px-5 py-2.5 font-semibold text-stone-100">Excavator Workers</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">{snapshot.roleCounts.excavator}</td>
                      <td className="px-4 py-2.5 text-stone-400">Gallery carving &amp; surface crater mounding</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[12px] text-orange-300">
                        Tunneling
                      </td>
                    </tr>
                    <tr>
                      <td className="px-5 py-2.5 font-semibold text-stone-100">Nurse Workers</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">{snapshot.roleCounts.nurse}</td>
                      <td className="px-4 py-2.5 text-stone-400">Brood transport, larval feeding, queen grooming</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[12px] text-sky-300">
                        Tending
                      </td>
                    </tr>
                    <tr>
                      <td className="px-5 py-2.5 font-semibold text-stone-100">Major Soldiers</td>
                      <td className="px-4 py-2.5 font-mono tabular-nums">{snapshot.majorCount}</td>
                      <td className="px-4 py-2.5 text-stone-400">Entrance defense &amp; alarm pheromone response</td>
                      <td className="px-5 py-2.5 text-right font-mono text-[12px] text-indigo-300">
                        Patrolling
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Right 4 Columns: Chambers + Categorized Field Log */}
          <div className="lg:col-span-4 flex flex-col gap-6">
            <section className="rounded-xl bg-obsidian-900 border border-white/10 p-5 flex flex-col gap-3">
              <header className="flex items-center justify-between pb-2.5 border-b border-white/10">
                <h2 className="font-headline text-[18px] font-bold text-stone-100">
                  Subterranean Vaults
                </h2>
                <span className="font-mono text-[11px] text-stone-400 tabular-nums">
                  {snapshot.chambers.length} Chambers
                </span>
              </header>

              <ul className="flex flex-col gap-2 max-h-60 overflow-y-auto lab-scroller pr-1">
                {snapshot.chambers.map((ch) => (
                  <li
                    key={ch.id}
                    className="flex items-center justify-between py-1.5 border-b border-white/[0.08] last:border-b-0"
                  >
                    <div className="flex flex-col">
                      <span className="text-[13px] font-semibold text-stone-100">{ch.name}</span>
                      <span className="font-mono text-[11px] text-stone-400 tabular-nums">
                        Depth -{ch.depthCm.toFixed(1)} cm
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-amber-300/90 capitalize">
                      {ch.kind}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="rounded-xl bg-obsidian-900 border border-white/10 p-5 flex flex-col gap-3">
              <header className="flex items-center justify-between pb-2.5 border-b border-white/10">
                <h2 className="font-headline text-[18px] font-bold text-stone-100">Field Log</h2>
                <span className="material-symbols-outlined text-[19px] text-amber-400" aria-hidden="true">
                  menu_book
                </span>
              </header>

              <ul className="flex flex-col gap-2.5 max-h-64 overflow-y-auto lab-scroller pr-1">
                {snapshot.fieldLog.slice(0, 8).map((entry, idx) => (
                  <li
                    key={entry.id}
                    className="pb-2 border-b border-white/[0.08] last:border-b-0 flex flex-col gap-0.5"
                  >
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        idx === 0 ? 'text-amber-300' : 'text-stone-400'
                      }`}
                    >
                      Day {entry.day} · {entry.timeStr} · {entry.category.toUpperCase()}
                    </span>
                    <p className="text-[12px] text-stone-200 leading-snug">{entry.message}</p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>

        {/* Field Notebook Research Milestones & Colony Persistence */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section
            aria-label="Field Notebook Research Milestones"
            className="lg:col-span-8 rounded-xl bg-obsidian-900 border border-white/10 p-5 flex flex-col gap-4"
          >
            <header className="flex items-center justify-between pb-3 border-b border-white/10">
              <div>
                <h2 className="font-headline text-[18px] font-bold text-stone-100">
                  Field Notebook Research Milestones
                </h2>
                <p className="text-[12px] text-stone-400">
                  Non-intrusive longitudinal observation benchmarks for your colony.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded bg-amber-500/15 border border-amber-400/35 font-mono text-[11px] text-amber-300 tabular-nums">
                {completedCount}/{milestones.length} Complete
              </span>
            </header>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {milestones.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-lg border p-3 flex flex-col gap-1.5 ${
                    m.completed
                      ? 'bg-emerald-500/[0.08] border-emerald-400/35'
                      : 'bg-obsidian-950/60 border-white/10'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`flex items-center gap-1.5 text-[13px] font-semibold ${
                        m.completed ? 'text-emerald-300' : 'text-stone-100'
                      }`}
                    >
                      <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                        {m.completed ? 'check_circle' : m.icon}
                      </span>
                      {m.title}
                    </span>
                    <span className="font-mono text-[11px] text-stone-400 tabular-nums">
                      {m.progressLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-400 leading-snug">{m.description}</p>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden mt-0.5">
                    <div
                      className={`h-full rounded-full ${
                        m.completed ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                      style={{ width: `${m.progressPct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>

          <ColonyArchiveCard
            engine={engine}
            snapshot={snapshot}
            onManualSave={onManualSave}
            onImportJson={onImportJson}
            onResetAutosave={onResetAutosave}
          />
        </div>
      </main>
    </div>
  );
};
