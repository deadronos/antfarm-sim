import React from 'react';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { SPECIES_MAP, SUBSTRATE_MAP } from '../sim/config';
import { ColonyFocus, ColonySnapshot } from '../sim/types';

interface ColonyDashboardViewProps {
  engine: AntColonyEngine;
  snapshot: ColonySnapshot;
  onOpenSetup: () => void;
  onOpenTerrarium: () => void;
  onForceRefresh: () => void;
}

const FOCUS_COPY: Record<ColonyFocus, { label: string; note: string; workerTask: string }> = {
  balanced: {
    label: 'Balanced',
    note: 'Balanced allocation across foraging, tunneling, and brood care.',
    workerTask: 'Foraging (50%) · Digging (50%)',
  },
  excavate: {
    label: 'Excavate',
    note: 'Excavation priority: workers expanding deep subterranean galleries.',
    workerTask: 'Foraging (25%) · Digging (75%)',
  },
  forage: {
    label: 'Forage',
    note: 'Foraging priority: maximizing surface nectar and seed collection.',
    workerTask: 'Foraging (80%) · Digging (20%)',
  },
};

export const ColonyDashboardView: React.FC<ColonyDashboardViewProps> = ({
  engine,
  snapshot,
  onOpenSetup,
  onOpenTerrarium,
  onForceRefresh,
}) => {
  const species = SPECIES_MAP[snapshot.speciesId];
  const substrate = SUBSTRATE_MAP[snapshot.substrateId];
  const focusInfo = FOCUS_COPY[snapshot.focus];

  const handleSetFocus = (focus: ColonyFocus) => {
    engine.setFocus(focus);
    onForceRefresh();
  };

  const handleDropHoneydew = () => {
    const x = 24 + Math.random() * 72;
    engine.dropFoodAt(x, 12, 'honeydew');
    onForceRefresh();
  };

  const handleMistTank = () => {
    engine.mistTerrarium();
    onForceRefresh();
  };

  const healthColorClass =
    snapshot.healthStatus === 'Healthy'
      ? 'text-success'
      : snapshot.healthStatus === 'Thirsty'
        ? 'text-warning'
        : 'text-light-error';

  return (
    <div className="min-h-screen flex flex-col bg-light-surface text-light-on-surface">
      {/* Top Header */}
      <header className="w-full border-b-[1.5px] border-light-outline-variant bg-light-surface-container-lowest px-gutter-lg py-gutter-md">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <div className="w-9 h-9 rounded bg-light-primary text-light-on-primary flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                pest_control
              </span>
            </div>
            <div className="flex items-baseline gap-gutter-sm">
              <span className="font-headline text-headline-md text-light-on-surface">
                Formicarium Lab
              </span>
              <span
                role="status"
                className="inline-flex items-center px-gutter-sm py-0.5 rounded-sm bg-light-surface-container-low text-light-on-surface-variant border-[1.5px] border-light-outline-variant"
              >
                <span className="font-mono text-mono-sm">3D Sandbox · v1.4</span>
              </span>
            </div>
          </div>

          <nav className="flex items-center gap-gutter-sm" aria-label="Primary navigation">
            <button
              type="button"
              onClick={onOpenSetup}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-light-surface-container-lowest text-light-on-surface border-[1.5px] border-light-outline-variant hover:bg-light-surface-container-low hover:border-light-outline transition-colors duration-state-change ease-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                tune
              </span>
              <span className="font-label text-label-lg">Colony Setup</span>
            </button>

            <button
              type="button"
              onClick={onOpenTerrarium}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-light-primary text-light-on-primary border-[1.5px] border-light-primary hover:bg-light-primary-container transition-colors duration-state-change ease-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                3d_rotation
              </span>
              <span className="font-label text-label-lg">Open 3D Terrarium</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Main Dashboard Content */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-gutter-lg py-gutter-xl flex flex-col gap-gutter-lg">
        {/* Page Heading & Colony Focus Selector */}
        <section className="flex flex-wrap items-end justify-between gap-gutter-md">
          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center gap-gutter-sm">
              <h1 className="font-headline text-headline-lg text-light-on-surface">
                {snapshot.colonyName}
              </h1>
              <span
                role="status"
                className={`inline-flex items-center px-gutter-sm py-0.5 rounded-sm bg-light-surface-container-low ${healthColorClass} border-[1.5px] border-light-outline-variant`}
              >
                <span className="font-label text-label-sm">{snapshot.healthStatus}</span>
              </span>
            </div>
            <p className="font-body text-body-md text-light-on-surface-variant">
              {species.name} · Day {snapshot.day} · {substrate.name} Substrate
            </p>
          </div>

          {/* Colony Priority Mode */}
          <div className="flex items-center gap-gutter-sm">
            <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
              Colony Focus
            </span>
            <div
              role="tablist"
              aria-label="Colony priority focus"
              className="inline-flex items-center p-1 rounded bg-light-surface-container border-[1.5px] border-light-outline-variant gap-1"
            >
              {(['balanced', 'excavate', 'forage'] as ColonyFocus[]).map((mode) => {
                const active = snapshot.focus === mode;
                return (
                  <button
                    key={mode}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => handleSetFocus(mode)}
                    className={`px-gutter-sm py-1 rounded-sm font-label text-label-sm transition-colors duration-state-change ease-state-change ${
                      active
                        ? 'bg-light-primary text-light-on-primary'
                        : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
                    }`}
                  >
                    {FOCUS_COPY[mode].label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Top KPI Strip (4 Equal-Height Cards) */}
        <section
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md items-stretch"
          aria-label="Colony Key Metrics"
        >
          <article className="h-full rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                Population
              </span>
              <span className="material-symbols-outlined text-[20px] text-light-primary" aria-hidden="true">
                groups
              </span>
            </div>
            <div className="flex items-baseline gap-gutter-sm">
              <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
                {snapshot.population}
              </span>
              <span className="font-mono text-mono-sm text-success tabular-nums">
                +{snapshot.growthPerWeek} / wk
              </span>
            </div>
            <span className="font-body text-body-sm text-light-on-surface-variant">
              1 Queen · {snapshot.broodCount} Brood &amp; Pupae
            </span>
          </article>

          <article className="h-full rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                Honeydew Nectar
              </span>
              <span className="material-symbols-outlined text-[20px] text-light-tertiary" aria-hidden="true">
                water_drop
              </span>
            </div>
            <div className="flex items-baseline gap-gutter-sm">
              <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
                {snapshot.nectarPct}%
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                {snapshot.nectarMg} mg
              </span>
            </div>
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Stored in upper granary
            </span>
          </article>

          <article className="h-full rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                Protein &amp; Seeds
              </span>
              <span className="material-symbols-outlined text-[20px] text-light-primary" aria-hidden="true">
                grain
              </span>
            </div>
            <div className="flex items-baseline gap-gutter-sm">
              <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
                {snapshot.seedsPct}%
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                {snapshot.seedsMg} mg
              </span>
            </div>
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Foragers active on surface
            </span>
          </article>

          <article className="h-full rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-md flex flex-col justify-between gap-gutter-sm">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                Terrarium Climate
              </span>
              <span className="material-symbols-outlined text-[20px] text-success" aria-hidden="true">
                thermostat
              </span>
            </div>
            <div className="flex items-baseline gap-gutter-sm">
              <span className="font-headline text-headline-lg text-light-on-surface tabular-nums">
                {snapshot.moisturePct}%
              </span>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                {snapshot.temperatureC.toFixed(1)}°C
              </span>
            </div>
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Optimal {substrate.name.toLowerCase()} humidity
            </span>
          </article>
        </section>

        {/* Main 12-Column Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
          {/* Left 8 Columns: Resource Reserves + Caste Allocation Table */}
          <div className="lg:col-span-8 flex flex-col gap-gutter-lg">
            {/* Resource Reserves Card */}
            <section
              className="rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
              aria-label="Resource Reserves"
            >
              <header className="flex flex-wrap items-center justify-between gap-gutter-sm pb-gutter-sm border-b-[1.5px] border-light-outline-variant">
                <div>
                  <h2 className="font-headline text-headline-md text-light-on-surface">
                    Resource Reserves
                  </h2>
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    Daily colony intake versus subterranean storage capacity.
                  </p>
                </div>
                <div className="flex items-center gap-gutter-sm">
                  <button
                    type="button"
                    onClick={handleDropHoneydew}
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded bg-light-surface-container-lowest text-light-on-surface border-[1.5px] border-light-outline-variant hover:bg-light-surface-container-low hover:border-light-primary transition-colors duration-state-change ease-state-change"
                  >
                    <span className="material-symbols-outlined text-[16px] text-light-tertiary" aria-hidden="true">
                      water_drop
                    </span>
                    <span className="font-label text-label-sm">Drop Honeydew</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMistTank}
                    className="inline-flex items-center gap-gutter-xs px-gutter-md py-1.5 rounded bg-light-surface-container-lowest text-light-on-surface border-[1.5px] border-light-outline-variant hover:bg-light-surface-container-low hover:border-light-primary transition-colors duration-state-change ease-state-change"
                  >
                    <span className="material-symbols-outlined text-[16px] text-light-primary" aria-hidden="true">
                      humidity_percentage
                    </span>
                    <span className="font-label text-label-sm">Mist Terrarium</span>
                  </button>
                </div>
              </header>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-title text-title-md text-light-on-surface">
                      Honeydew Nectar
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      {snapshot.nectarPct}% · +18 mg/d
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-sm bg-light-surface-container border border-light-outline-variant overflow-hidden">
                    <div
                      className="h-full bg-accent rounded-sm transition-all duration-surface-enter"
                      style={{ width: `${snapshot.nectarPct}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-title text-title-md text-light-on-surface">
                      Crushed Seeds
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      {snapshot.seedsPct}% · +9 mg/d
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-sm bg-light-surface-container border border-light-outline-variant overflow-hidden">
                    <div
                      className="h-full bg-light-primary rounded-sm transition-all duration-surface-enter"
                      style={{ width: `${snapshot.seedsPct}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-title text-title-md text-light-on-surface">
                      Insect Protein
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      {snapshot.proteinPct}% · {snapshot.proteinPct > 45 ? '+4 mg/d' : '-4 mg/d'}
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-sm bg-light-surface-container border border-light-outline-variant overflow-hidden">
                    <div
                      className="h-full bg-light-secondary rounded-sm transition-all duration-surface-enter"
                      style={{ width: `${snapshot.proteinPct}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-title text-title-md text-light-on-surface">
                      Soil Moisture
                    </span>
                    <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                      {snapshot.moisturePct}% · {snapshot.moisturePct >= 50 ? 'Stable' : 'Low'}
                    </span>
                  </div>
                  <div className="w-full h-2.5 rounded-sm bg-light-surface-container border border-light-outline-variant overflow-hidden">
                    <div
                      className="h-full bg-success rounded-sm transition-all duration-surface-enter"
                      style={{ width: `${snapshot.moisturePct}%` }}
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* Caste Distribution & Task Assignment Table */}
            <section
              className="rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant overflow-hidden"
              aria-label="Caste Distribution"
            >
              <header className="px-gutter-lg py-gutter-md border-b-[1.5px] border-light-outline-variant flex items-center justify-between gap-gutter-sm">
                <div>
                  <h2 className="font-headline text-headline-md text-light-on-surface">
                    Caste Distribution &amp; Roles
                  </h2>
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    {focusInfo.note}
                  </p>
                </div>
                <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                  4 Castes
                </span>
              </header>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b-[1.5px] border-light-outline-variant bg-light-surface-container-low">
                      <th className="px-gutter-lg py-gutter-sm font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                        Caste
                      </th>
                      <th className="px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                        Count
                      </th>
                      <th className="px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                        Primary Task
                      </th>
                      <th className="px-gutter-md py-gutter-sm font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                        Zone
                      </th>
                      <th className="px-gutter-lg py-gutter-sm font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider text-right">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant">
                    <tr>
                      <td className="px-gutter-lg py-gutter-sm font-title text-title-md text-light-on-surface">
                        Queen
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-light-on-surface tabular-nums">
                        1
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface-variant">
                        Egg laying (12/day)
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-light-on-surface-variant">
                        Queen Chamber
                      </td>
                      <td className="px-gutter-lg py-gutter-sm text-right">
                        <span className="font-mono text-mono-sm text-success tabular-nums">
                          {snapshot.queenVitality}% Vitality
                        </span>
                      </td>
                    </tr>
                    <tr>
                      <td className="px-gutter-lg py-gutter-sm font-title text-title-md text-light-on-surface">
                        Minor Workers
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-light-on-surface tabular-nums">
                        {snapshot.minorCount}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface-variant">
                        {focusInfo.workerTask}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-light-on-surface-variant">
                        Upper Tunnels
                      </td>
                      <td className="px-gutter-lg py-gutter-sm text-right">
                        <span className="font-mono text-mono-sm text-light-primary tabular-nums">
                          Active
                        </span>
                      </td>
                    </tr>
                    <tr>
                      <td className="px-gutter-lg py-gutter-sm font-title text-title-md text-light-on-surface">
                        Major Soldiers
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-light-on-surface tabular-nums">
                        {snapshot.majorCount}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface-variant">
                        Nest perimeter patrol
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-light-on-surface-variant">
                        Entrance Shaft
                      </td>
                      <td className="px-gutter-lg py-gutter-sm text-right">
                        <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                          Patrolling
                        </span>
                      </td>
                    </tr>
                    <tr>
                      <td className="px-gutter-lg py-gutter-sm font-title text-title-md text-light-on-surface">
                        Brood &amp; Pupae
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-md text-light-on-surface tabular-nums">
                        {snapshot.broodCount}
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface-variant">
                        Larval feeding &amp; pupation
                      </td>
                      <td className="px-gutter-md py-gutter-sm font-mono text-mono-sm text-light-on-surface-variant">
                        Nursery B2
                      </td>
                      <td className="px-gutter-lg py-gutter-sm text-right">
                        <span className="font-mono text-mono-sm text-light-tertiary tabular-nums">
                          {snapshot.nextEclosionHours}h to eclosion
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Right 4 Columns: Chambers & Field Log */}
          <div className="lg:col-span-4 flex flex-col gap-gutter-lg">
            {/* Chamber Network Status */}
            <section
              className="rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
              aria-label="Chamber Network"
            >
              <header className="flex items-center justify-between pb-gutter-sm border-b-[1.5px] border-light-outline-variant">
                <h2 className="font-headline text-headline-md text-light-on-surface">Chambers</h2>
                <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                  {snapshot.chambers.length} Excavated
                </span>
              </header>

              <ul className="flex flex-col gap-gutter-sm max-h-64 overflow-y-auto pr-1">
                {snapshot.chambers.map((ch, idx) => {
                  let rightLabel = 'Active';
                  let rightColor = 'text-light-on-surface-variant';
                  if (ch.kind === 'queen') {
                    rightLabel = `${Math.min(95, snapshot.moisturePct + 4)}% Hum`;
                    rightColor = 'text-success';
                  } else if (ch.kind === 'nursery') {
                    rightLabel = `${snapshot.broodCount} Brood`;
                  } else if (ch.kind === 'granary') {
                    rightLabel = `${snapshot.nectarPct}% Full`;
                    rightColor = 'text-light-primary';
                  } else if (ch.kind === 'fungus') {
                    rightLabel = 'Thriving';
                    rightColor = 'text-success';
                  } else if (ch.kind === 'compost') {
                    rightLabel = 'Clean';
                  }
                  const isLast = idx === snapshot.chambers.length - 1;
                  return (
                    <li
                      key={ch.id}
                      className={`flex items-center justify-between gap-gutter-sm py-1 ${
                        isLast ? '' : 'border-b border-light-outline-variant'
                      }`}
                    >
                      <div className="flex flex-col">
                        <span className="font-title text-title-md text-light-on-surface">
                          {ch.name}
                        </span>
                        <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                          Depth -{ch.depthCm.toFixed(1)} cm
                        </span>
                      </div>
                      <span className={`font-mono text-mono-sm tabular-nums ${rightColor}`}>
                        {rightLabel}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Recent Colony Field Log */}
            <section
              className="rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-lg flex flex-col gap-gutter-md"
              aria-label="Colony Field Log"
            >
              <header className="flex items-center justify-between pb-gutter-sm border-b-[1.5px] border-light-outline-variant">
                <h2 className="font-headline text-headline-md text-light-on-surface">Field Log</h2>
                <span className="material-symbols-outlined text-[20px] text-light-primary" aria-hidden="true">
                  menu_book
                </span>
              </header>

              <ul className="flex flex-col gap-gutter-sm">
                {snapshot.fieldLog.slice(0, 5).map((entry, idx) => {
                  const isLast = idx === Math.min(snapshot.fieldLog.length, 5) - 1;
                  return (
                    <li
                      key={entry.id}
                      className={`flex flex-col gap-0.5 ${
                        isLast ? '' : 'pb-gutter-sm border-b border-light-outline-variant'
                      }`}
                    >
                      <span
                        className={`font-mono text-mono-sm tabular-nums ${
                          idx === 0 ? 'text-light-primary' : 'text-light-on-surface-variant'
                        }`}
                      >
                        Day {entry.day} · {entry.timeStr}
                      </span>
                      <p className="font-body text-body-sm text-light-on-surface">
                        {entry.message}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
};
