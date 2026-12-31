import React from 'react';
import { CameraPreset } from '../../sim/types';

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string; icon: string }> = [
  { id: 'diorama', label: '3D Diorama', icon: 'view_in_ar' },
  { id: 'cutaway', label: 'Front', icon: 'crop_landscape' },
  { id: 'surface', label: 'Surface', icon: 'forest' },
  { id: 'queen', label: 'Royal Vault', icon: 'crown' },
  { id: 'follow', label: 'Macro Follow', icon: 'center_focus_strong' },
];

interface CameraPresetDockProps {
  cameraPreset: CameraPreset;
  cutawaySlice: number;
  xrayEarth: boolean;
  clipFrontEntities: boolean;
  onSelectPreset: (preset: CameraPreset) => void;
  onChangeCutawaySlice: (slice: number) => void;
  onToggleXrayEarth: () => void;
  onToggleClipFrontEntities: () => void;
}

export const CameraPresetDock: React.FC<CameraPresetDockProps> = ({
  cameraPreset,
  cutawaySlice,
  xrayEarth,
  clipFrontEntities,
  onSelectPreset,
  onChangeCutawaySlice,
  onToggleXrayEarth,
  onToggleClipFrontEntities,
}) => {
  const slicePct = Math.round(cutawaySlice * 100);
  const canClipEntities = cutawaySlice < 0.992 && !xrayEarth;
  return (
    <nav
      aria-label="Camera presets and 3D cutaway controls"
      className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5"
    >
      {/* Compact 3D Cutaway Slice & X-Ray Pill (never collides with Milestones on narrow viewports) */}
      <div className="px-2.5 py-1 rounded-full bg-obsidian-900/92 backdrop-blur-md border border-white/15 flex items-center gap-2 shadow-xl">
        <label className="inline-flex items-center gap-1.5 text-[11px] text-stone-300 whitespace-nowrap">
          <span className="material-symbols-outlined text-[14px] text-amber-400" aria-hidden="true">
            layers
          </span>
          <span className="font-label">3D Slice</span>
          <input
            type="range"
            min={15}
            max={100}
            step={1}
            value={slicePct}
            aria-label="3D Cross-section depth slice"
            onChange={(e) => onChangeCutawaySlice(Number(e.target.value) / 100)}
            className="w-20 sm:w-24 accent-amber-400 cursor-pointer"
          />
          <span className="font-mono text-[10px] text-stone-200 tabular-nums w-7 text-right">
            {slicePct}%
          </span>
        </label>

        {canClipEntities && (
          <>
            <span className="w-px h-3.5 bg-white/15" aria-hidden="true" />
            <button
              type="button"
              aria-pressed={clipFrontEntities}
              title="Clip ants, brood, food, and pheromone motes in front of the cutaway slice plane"
              onClick={onToggleClipFrontEntities}
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-label whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                clipFrontEntities
                  ? 'bg-amber-500 text-obsidian-950 font-semibold'
                  : 'text-stone-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
                content_cut
              </span>
              <span>Clip</span>
            </button>
          </>
        )}

        <span className="w-px h-3.5 bg-white/15" aria-hidden="true" />

        <button
          type="button"
          aria-pressed={xrayEarth}
          title="Toggle translucent X-Ray earth to see all 3D tunnels inside the glass container (X)"
          onClick={onToggleXrayEarth}
          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-label whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
            xrayEarth
              ? 'bg-sky-400 text-obsidian-950 font-semibold'
              : 'text-stone-300 hover:bg-white/10 hover:text-white'
          }`}
        >
          <span className="material-symbols-outlined text-[14px]" aria-hidden="true">
            visibility
          </span>
          <span>X-Ray</span>
        </button>
      </div>

      {/* Camera Preset Pill */}
      <div className="px-1.5 py-1 rounded-full bg-obsidian-900/90 backdrop-blur-md border border-white/15 flex items-center gap-1 shadow-xl">
        {CAMERA_PRESETS.map((cam) => {
          const active = cameraPreset === cam.id;
          return (
            <button
              key={cam.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectPreset(cam.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-label whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                active
                  ? 'bg-amber-500 text-obsidian-950 font-semibold'
                  : 'text-stone-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                {cam.icon}
              </span>
              <span className="sr-only sm:not-sr-only">{cam.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
