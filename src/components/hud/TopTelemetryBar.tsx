import React from 'react';
import { SPECIES_MAP } from '../../sim/config';
import { ColonySnapshot, SimSpeed } from '../../sim/types';

interface TopTelemetryBarProps {
  snapshot: ColonySnapshot;
  speed: SimSpeed;
  onChangeSpeed: (s: SimSpeed) => void;
  onOpenSetup: () => void;
  onOpenDashboard: () => void;
}

export const TopTelemetryBar: React.FC<TopTelemetryBarProps> = ({
  snapshot,
  speed,
  onChangeSpeed,
  onOpenSetup,
  onOpenDashboard,
}) => {
  const species = SPECIES_MAP[snapshot.speciesId];
  const healthDot =
    snapshot.healthStatus === 'Thriving'
      ? 'bg-emerald-400'
      : snapshot.healthStatus === 'Alert'
        ? 'bg-rose-400 motion-safe:animate-pulse'
        : 'bg-amber-400';

  return (
    <header className="relative z-30 w-full h-12 bg-obsidian-900/95 backdrop-blur-md border-b border-white/10 px-4 py-1.5 flex items-center justify-between gap-3">
      {/* Left: Brand & Colony Identity */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-8 h-8 rounded-md bg-gradient-to-br from-amber-500/90 to-amber-700 text-obsidian-950 flex items-center justify-center shadow-inner shrink-0">
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            pest_control
          </span>
        </div>
        <div className="flex items-baseline gap-2.5 min-w-0">
          <h1 className="font-headline text-[16px] font-bold tracking-tight text-stone-100 truncate">
            {snapshot.colonyName}
          </h1>
          <span className="hidden sm:inline font-mono text-[11px] text-amber-300/90 italic">
            {species.name}
          </span>
          <span className="hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[11px] text-stone-300 tabular-nums">
            <span className={`w-1.5 h-1.5 rounded-full ${healthDot}`} />
            {snapshot.healthStatus}
          </span>
        </div>
      </div>

      {/* Center: Live Biological Telemetry Pill */}
      <div className="hidden lg:flex items-center gap-3.5 px-3.5 py-1 rounded-md bg-obsidian-950/75 border border-white/10 font-mono text-[12px] tabular-nums">
        <div className="flex items-center gap-1.5" title="Total Colony Population (Adults + Brood)">
          <span className="text-stone-400 text-[11px]">POP</span>
          <span className="text-stone-100 font-semibold">{snapshot.population}</span>
        </div>
        <span className="text-white/15">|</span>
        <div className="flex items-center gap-1.5" title="Subsurface Relative Humidity">
          <span className="material-symbols-outlined text-[15px] text-sky-400" aria-hidden="true">
            water_drop
          </span>
          <span className="text-stone-100">{snapshot.moisturePct}%</span>
        </div>
        <span className="text-white/15">|</span>
        <div className="flex items-center gap-1.5" title="Terrarium Ambient Temperature">
          <span
            className="material-symbols-outlined text-[15px] text-amber-400"
            aria-hidden="true"
          >
            thermostat
          </span>
          <span className="text-stone-100">{snapshot.temperatureC.toFixed(1)}°C</span>
        </div>
        <span className="text-white/15">|</span>
        <div className="flex items-center gap-1.5" title="Stored Colony Nectar">
          <span className="text-stone-400 text-[11px]">NECTAR</span>
          <span className="text-amber-300">{snapshot.nectarPct}%</span>
        </div>
        <span className="text-white/15">|</span>
        <div className="flex items-center gap-1.5" title="Simulation Day & Circadian Clock">
          <span className="text-stone-400 text-[11px]">DAY {snapshot.day}</span>
          <span className="text-stone-200">
            {String(snapshot.hour).padStart(2, '0')}:{String(snapshot.minute).padStart(2, '0')}
          </span>
        </div>
      </div>

      {/* Right: Speed Selector + Navigation */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          role="radiogroup"
          aria-label="Simulation speed"
          className="inline-flex items-center p-0.5 rounded-md bg-obsidian-950/80 border border-white/10 gap-0.5"
        >
          {([0, 1, 2, 4] as SimSpeed[]).map((spd) => {
            const active = speed === spd;
            return (
              <button
                key={spd}
                role="radio"
                type="button"
                aria-checked={active}
                title={spd === 0 ? 'Pause simulation (Space)' : `Set speed to ${spd}x`}
                onClick={() => onChangeSpeed(spd)}
                className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums transition-colors ${
                  active
                    ? 'bg-amber-500 text-obsidian-950 font-semibold'
                    : 'text-stone-400 hover:text-stone-100 hover:bg-white/5'
                }`}
              >
                {spd === 0 ? '❚❚' : `${spd}x`}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onOpenSetup}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 text-[12px] font-label transition-colors"
          title="Configure Species & Substrate"
        >
          <span className="material-symbols-outlined text-[16px] text-stone-300" aria-hidden="true">
            tune
          </span>
          <span className="hidden sm:inline">Setup</span>
        </button>

        <button
          type="button"
          onClick={onOpenDashboard}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[12px] font-label transition-colors"
          title="Open Colony Analytics Dashboard"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            analytics
          </span>
          <span className="hidden sm:inline">Lab Data</span>
        </button>
      </div>
    </header>
  );
};
