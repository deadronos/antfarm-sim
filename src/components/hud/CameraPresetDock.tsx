import React from 'react';
import { CameraPreset } from '../../sim/types';

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string; icon: string }> = [
  { id: 'diorama', label: '3D Diorama', icon: 'view_in_ar' },
  { id: 'cutaway', label: 'Cutaway', icon: 'crop_landscape' },
  { id: 'surface', label: 'Surface', icon: 'forest' },
  { id: 'queen', label: 'Royal Vault', icon: 'crown' },
  { id: 'follow', label: 'Macro Follow', icon: 'center_focus_strong' },
];

interface CameraPresetDockProps {
  cameraPreset: CameraPreset;
  onSelectPreset: (preset: CameraPreset) => void;
}

export const CameraPresetDock: React.FC<CameraPresetDockProps> = ({
  cameraPreset,
  onSelectPreset,
}) => {
  return (
    <nav
      aria-label="Camera presets"
      className="absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 px-1.5 py-1 rounded-full bg-obsidian-900/90 backdrop-blur-md border border-white/15 flex items-center gap-1 shadow-xl"
    >
      {CAMERA_PRESETS.map((cam) => {
        const active = cameraPreset === cam.id;
        return (
          <button
            key={cam.id}
            type="button"
            aria-pressed={active}
            onClick={() => onSelectPreset(cam.id)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-label whitespace-nowrap transition-colors ${
              active
                ? 'bg-amber-500 text-obsidian-950 font-semibold'
                : 'text-stone-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              {cam.icon}
            </span>
            <span className="hidden sm:inline">{cam.label}</span>
          </button>
        );
      })}
    </nav>
  );
};
