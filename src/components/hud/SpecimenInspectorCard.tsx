import React from 'react';
import { AntEntity, AntTask, CameraPreset } from '../../sim/types';

function formatTask(task: AntTask): { text: string; badgeClass: string } {
  switch (task) {
    case 'foraging':
      return {
        text: 'Foraging',
        badgeClass: 'text-emerald-300 bg-emerald-500/15 border-emerald-400/30',
      };
    case 'returning_food':
      return {
        text: 'Hauling Food',
        badgeClass: 'text-amber-300 bg-amber-500/15 border-amber-400/30',
      };
    case 'digging':
      return {
        text: 'Excavating',
        badgeClass: 'text-orange-300 bg-orange-500/15 border-orange-400/30',
      };
    case 'carrying_soil':
      return {
        text: 'Mound Building',
        badgeClass: 'text-orange-200 bg-orange-500/15 border-orange-400/30',
      };
    case 'carrying_waste':
      return {
        text: 'Necrophoresis',
        badgeClass: 'text-stone-300 bg-stone-500/20 border-stone-400/35',
      };
    case 'tending_brood':
      return {
        text: 'Brood Care',
        badgeClass: 'text-sky-300 bg-sky-500/15 border-sky-400/30',
      };
    case 'carrying_brood':
      return {
        text: 'Relocating Brood',
        badgeClass: 'text-violet-300 bg-violet-500/15 border-violet-400/30',
      };
    case 'tending_fungus':
      return {
        text: 'Fungus Farm',
        badgeClass: 'text-lime-300 bg-lime-500/15 border-lime-400/30',
      };
    case 'trophallaxis':
      return {
        text: 'Trophallaxis',
        badgeClass: 'text-amber-200 bg-amber-500/25 border-amber-300/50',
      };
    case 'alarm_response':
      return {
        text: 'Alarm Defense',
        badgeClass: 'text-rose-300 bg-rose-500/20 border-rose-400/40',
      };
    case 'patrolling':
      return {
        text: 'Patrolling',
        badgeClass: 'text-indigo-300 bg-indigo-500/15 border-indigo-400/30',
      };
    case 'laying_eggs':
      return {
        text: 'Egg Laying',
        badgeClass: 'text-emerald-200 bg-emerald-500/20 border-emerald-400/40',
      };
    default:
      return { text: 'Resting', badgeClass: 'text-stone-300 bg-white/5 border-white/10' };
  }
}

interface SpecimenInspectorCardProps {
  specimen: AntEntity | null;
  specimenDepthCm: number;
  chamberCount: number;
  trophallaxisEvents: number;
  cameraPreset: CameraPreset;
  collapsed: boolean;
  onToggleCollapsed: (collapsed: boolean) => void;
  onToggleFollow: () => void;
  onCycleSpecimen: (direction: -1 | 1) => void;
}

export const SpecimenInspectorCard: React.FC<SpecimenInspectorCardProps> = ({
  specimen,
  specimenDepthCm,
  chamberCount,
  trophallaxisEvents,
  cameraPreset,
  collapsed,
  onToggleCollapsed,
  onToggleFollow,
  onCycleSpecimen,
}) => {
  const taskMeta = specimen ? formatTask(specimen.task) : formatTask('foraging');
  const specimenTitle = specimen
    ? specimen.caste === 'queen'
      ? 'Royal Queen'
      : specimen.caste === 'major'
        ? `Soldier #${specimen.id}`
        : `Worker #${specimen.id}`
    : 'Worker #142';

  return (
    <aside className="absolute right-3.5 top-3.5 z-20" aria-label="Live Specimen Inspector">
      {collapsed ? (
        <button
          type="button"
          onClick={() => onToggleCollapsed(false)}
          className="px-3 py-2 rounded-lg bg-obsidian-900/95 backdrop-blur-md border border-white/15 text-[12px] font-label text-stone-200 flex items-center gap-1.5 hover:bg-obsidian-800 shadow-xl"
        >
          <span className="material-symbols-outlined text-[16px] text-sky-400" aria-hidden="true">
            biotech
          </span>
          {specimenTitle}
        </button>
      ) : (
        <article className="w-72 rounded-xl bg-obsidian-950/90 backdrop-blur-md border border-white/15 p-3.5 flex flex-col gap-2.5 shadow-2xl">
          <header className="flex items-start justify-between gap-2">
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="font-title text-[14px] font-bold text-stone-100">{specimenTitle}</h2>
                <span
                  className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-label ${taskMeta.badgeClass}`}
                >
                  {taskMeta.text}
                </span>
                {specimen && specimen.sclerotization < 0.8 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-400/20 border border-amber-300/40 text-amber-200 text-[10px] font-mono">
                    Callow
                  </span>
                )}
              </div>
              <p className="font-mono text-[11px] text-stone-400 tabular-nums">
                Role: <span className="text-stone-200 capitalize">{specimen?.role || 'forager'}</span>{' '}
                · Depth -{specimenDepthCm.toFixed(1)} cm
              </p>
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onCycleSpecimen(-1)}
                aria-label="Previous specimen"
                title="Previous specimen"
                className="text-stone-400 hover:text-stone-100 hover:bg-white/10 p-0.5 rounded transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  chevron_left
                </span>
              </button>
              <button
                type="button"
                onClick={() => onCycleSpecimen(1)}
                aria-label="Next specimen"
                title="Next specimen"
                className="text-stone-400 hover:text-stone-100 hover:bg-white/10 p-0.5 rounded transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  chevron_right
                </span>
              </button>
              <button
                type="button"
                onClick={() => onToggleCollapsed(true)}
                aria-label="Minimize specimen card"
                className="text-stone-400 hover:text-stone-100 p-0.5 rounded"
              >
                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                  remove
                </span>
              </button>
            </div>
          </header>

          {/* Crop (Social Stomach) & Chitin Age Biometric Bars */}
          <div className="grid grid-cols-2 gap-2.5">
            <div className="flex flex-col gap-1">
              <div className="flex justify-between font-mono text-[10px] text-stone-400">
                <span>Crop Nectar</span>
                <span className="text-amber-300 tabular-nums">
                  {Math.round((specimen?.crop ?? 0.65) * 100)}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-amber-300 rounded-full"
                  style={{ width: `${Math.round((specimen?.crop ?? 0.65) * 100)}%` }}
                />
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <div className="flex justify-between font-mono text-[10px] text-stone-400">
                <span>Chitin Age</span>
                <span className="text-sky-300 tabular-nums">
                  {Math.round((specimen?.sclerotization ?? 1) * 100)}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-sky-300 rounded-full"
                  style={{ width: `${Math.round((specimen?.sclerotization ?? 1) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <p className="text-[12px] leading-snug text-stone-300">
            {specimen?.logMessage || 'Tracking pheromone gradient across subterranean gallery.'}
          </p>

          <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-stone-400 tabular-nums">
              {chamberCount} Chambers · {trophallaxisEvents} Trophallaxis
            </span>
            <button
              type="button"
              onClick={onToggleFollow}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-label transition-colors ${
                cameraPreset === 'follow'
                  ? 'bg-sky-500 text-obsidian-950 font-semibold'
                  : 'bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/35 text-sky-200'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                center_focus_strong
              </span>
              {cameraPreset === 'follow' ? 'Following' : 'Macro Follow'}
            </button>
          </div>
        </article>
      )}
    </aside>
  );
};
