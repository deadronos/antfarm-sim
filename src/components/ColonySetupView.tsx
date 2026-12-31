import React, { useMemo, useRef, useState } from 'react';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import {
  SPECIES_LIST,
  SPECIES_MAP,
  SUBSTRATE_LIST,
  SUBSTRATE_MAP,
  TERRARIUM_DEPTH_CM,
  TERRARIUM_HEIGHT_CM,
  TERRARIUM_WIDTH_CM,
} from '../sim/config';
import { encodeSeedCode } from '../sim/persistence';
import { ColonyConfig, SpeciesId, SubstrateId } from '../sim/types';
import { Terrarium3D } from './Terrarium3D';

interface ColonySetupViewProps {
  config: ColonyConfig;
  activeSeed: number;
  onLaunchYoung: (draftConfig: ColonyConfig) => void;
  onLaunchMature: (draftConfig: ColonyConfig) => void;
  onApplySeedCode: (code: string) => boolean;
  onImportJson: (payload: unknown) => { ok: true } | { ok: false; error: string };
  onReturnToSim: () => void;
}

export const ColonySetupView: React.FC<ColonySetupViewProps> = ({
  config,
  activeSeed,
  onLaunchYoung,
  onLaunchMature,
  onApplySeedCode,
  onImportJson,
  onReturnToSim,
}) => {
  const [draftConfig, setDraftConfig] = useState<ColonyConfig>(() => ({ ...config }));
  const [seedInput, setSeedInput] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const substrateRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const currentSeedCode = encodeSeedCode(draftConfig, activeSeed);
  const selectedSpecies = SPECIES_MAP[draftConfig.speciesId];
  const selectedSubstrate = SUBSTRATE_MAP[draftConfig.substrateId];

  const previewEngine = useMemo(() => {
    return new AntColonyEngine(draftConfig, true, activeSeed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lastPreviewRef = useRef({
    speciesId: draftConfig.speciesId,
    substrateId: draftConfig.substrateId,
    seed: activeSeed,
  });

  React.useEffect(() => {
    const prev = lastPreviewRef.current;
    if (
      prev.speciesId !== draftConfig.speciesId ||
      prev.substrateId !== draftConfig.substrateId ||
      prev.seed !== activeSeed
    ) {
      lastPreviewRef.current = {
        speciesId: draftConfig.speciesId,
        substrateId: draftConfig.substrateId,
        seed: activeSeed,
      };
      previewEngine.reset(draftConfig, true, activeSeed);
    }
  }, [draftConfig, activeSeed, previewEngine]);

  const handleSpeciesSelect = (speciesId: SpeciesId) => {
    setDraftConfig((prev) => ({ ...prev, speciesId }));
  };

  const handleSubstrateSelect = (substrateId: SubstrateId) => {
    setDraftConfig((prev) => ({ ...prev, substrateId }));
  };

  const handleSubstrateKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % SUBSTRATE_LIST.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + SUBSTRATE_LIST.length) % SUBSTRATE_LIST.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = SUBSTRATE_LIST.length - 1;
    }
    if (nextIdx !== -1) {
      e.preventDefault();
      handleSubstrateSelect(SUBSTRATE_LIST[nextIdx].id);
      substrateRefs.current[nextIdx]?.focus();
    }
  };

  const handleCopySeed = async () => {
    try {
      await navigator.clipboard.writeText(currentSeedCode);
      setStatusMsg(`Copied seed ${currentSeedCode}`);
    } catch {
      setStatusMsg(`Seed code: ${currentSeedCode}`);
    }
  };

  const handleSeedSubmit = () => {
    if (!seedInput.trim()) return;
    const ok = onApplySeedCode(seedInput);
    if (!ok) {
      setStatusMsg('Invalid seed code. Expected format FL2-LN-SL-1A2B3C4D.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const res = onImportJson(parsed);
      if (!res.ok) {
        setStatusMsg(res.error);
      }
    } catch {
      setStatusMsg('Could not parse JSON snapshot file.');
    }
  };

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
              <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[11px] text-amber-300">
                v3.0 · Volumetric 3D
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onReturnToSim}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/[0.12] text-stone-200 text-[13px] font-label transition-colors"
          >
            <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
              arrow_back
            </span>
            Return to Active Terrarium
          </button>
        </div>
      </header>

      {/* Main Split-Screen Diorama & Setup */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-6 py-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Left: Live Rotating 3D Volumetric Preview */}
        <section className="md:col-span-7 flex flex-col gap-4" aria-label="Live 3D Terrarium Preview">
          <div className="flex flex-col gap-1.5">
            <h1 className="font-display text-[32px] lg:text-[40px] leading-tight font-bold text-stone-50 tracking-tight">
              Configure a living 3D formicarium.
            </h1>
            <p className="text-[14px] text-stone-400 max-w-prose">
              Watch articulated 6-legged ants excavate volumetric tunnels, build crater mounds,
              share honeydew via trophallaxis, and cultivate subterranean chambers.
            </p>
          </div>

          <div className="rounded-xl bg-obsidian-900 border border-white/[0.12] overflow-hidden flex flex-col shadow-2xl">
            <div className="relative h-[440px]">
              <Terrarium3D
                engine={previewEngine}
                speed={1}
                activeTool="inspect"
                digBrush="tunnel"
                foodKind="honeydew"
                overlayMode="none"
                redLightMode={false}
                showChamberLabels={false}
                cameraPreset="diorama"
                cameraPresetNonce={0}
                previewMode
              />

              <div className="absolute top-3.5 left-3.5 flex flex-wrap items-center gap-2 pointer-events-none">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-obsidian-950/80 backdrop-blur-md border border-white/[0.12] font-mono text-[11px] text-stone-200 tabular-nums">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  {selectedSubstrate.badgeText}
                </span>
                <span className="inline-flex items-center px-2.5 py-1 rounded bg-obsidian-950/80 backdrop-blur-md border border-amber-400/30 font-mono text-[11px] text-amber-300">
                  Sculpted GLB + 3D Marching Cubes
                </span>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-white/10 bg-obsidian-950/60 flex flex-wrap items-center justify-between gap-3 text-[12px]">
              <div className="flex flex-wrap items-center gap-4 text-stone-300">
                <span className="inline-flex items-center gap-1.5 font-mono text-[11px]">
                  <span className="material-symbols-outlined text-[16px] text-amber-400" aria-hidden="true">
                    thermostat
                  </span>
                  23.4°C
                </span>
                <span className="inline-flex items-center gap-1.5 text-stone-300">
                  <span className="material-symbols-outlined text-[16px] text-emerald-400" aria-hidden="true">
                    eco
                  </span>
                  {selectedSpecies.shortNote}
                </span>
              </div>
              <span className="font-mono text-[11px] text-stone-400 tabular-nums">
                {TERRARIUM_WIDTH_CM} × {TERRARIUM_HEIGHT_CM} × {TERRARIUM_DEPTH_CM} cm
              </span>
            </div>
          </div>
        </section>

        {/* Right: Colony Configuration Panel */}
        <section className="md:col-span-5" aria-label="Colony Configuration">
          <article className="rounded-xl bg-obsidian-900 border border-white/15 p-5 flex flex-col gap-4 shadow-2xl">
            <header className="flex items-center justify-between pb-3.5 border-b border-white/10">
              <div>
                <h2 className="font-headline text-[20px] font-bold text-stone-100">Colony Setup</h2>
                <p className="text-[12px] text-stone-400">
                  Select species morphology and geological substrate.
                </p>
              </div>
              <span className="material-symbols-outlined text-[24px] text-amber-400" aria-hidden="true">
                science
              </span>
            </header>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="colony-name"
                className="font-mono text-[11px] text-stone-400 uppercase tracking-wider"
              >
                Terrarium Name
              </label>
              <input
                id="colony-name"
                type="text"
                value={draftConfig.colonyName}
                onChange={(e) =>
                  setDraftConfig((prev) => ({ ...prev, colonyName: e.target.value }))
                }
                placeholder="Oakwood Formicarium"
                className="w-full rounded-lg border border-white/15 bg-obsidian-950/80 px-3.5 py-2 text-[14px] text-stone-100 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-2">
              <span className="font-mono text-[11px] text-stone-400 uppercase tracking-wider">
                Ant Species
              </span>
              <div className="flex flex-col gap-2">
                {SPECIES_LIST.map((sp) => {
                  const active = sp.id === draftConfig.speciesId;
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => handleSpeciesSelect(sp.id)}
                      aria-pressed={active}
                      className={`text-left rounded-lg border p-3 flex flex-col gap-1 transition-colors ${
                        active
                          ? 'bg-amber-500/[0.12] border-amber-400/70'
                          : 'bg-obsidian-950/50 border-white/10 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-title text-[14px] font-bold text-stone-100 italic">
                          {sp.name}
                        </span>
                        <span className="font-mono text-[11px] text-amber-300">{sp.tag}</span>
                      </div>
                      <span className="text-[12px] text-stone-400 leading-snug">
                        {sp.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="font-mono text-[11px] text-stone-400 uppercase tracking-wider">
                Soil Substrate
              </span>
              <div
                role="radiogroup"
                aria-label="Soil substrate"
                className="grid grid-cols-3 p-1 rounded-lg bg-obsidian-950/80 border border-white/10 gap-1"
              >
                {SUBSTRATE_LIST.map((sub, idx) => {
                  const active = sub.id === draftConfig.substrateId;
                  return (
                    <button
                      key={sub.id}
                      ref={(el) => {
                        substrateRefs.current[idx] = el;
                      }}
                      role="radio"
                      type="button"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      onClick={() => handleSubstrateSelect(sub.id)}
                      onKeyDown={(e) => handleSubstrateKeyDown(e, idx)}
                      className={`px-2 py-1.5 rounded-md text-[12px] font-label transition-colors ${
                        active
                          ? 'bg-amber-500 text-obsidian-950 font-semibold'
                          : 'text-stone-400 hover:text-stone-100 hover:bg-white/5'
                      }`}
                    >
                      {sub.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Shareable Seed Code & JSON Snapshot Import */}
            <div className="pt-2 border-t border-white/10 flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-stone-400 uppercase tracking-wider">
                  Shareable Seed &amp; Snapshot
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopySeed()}
                  className="font-mono text-[11px] text-amber-300 hover:text-amber-200 underline underline-offset-2"
                  title="Copy current seed code"
                >
                  {currentSeedCode}
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={seedInput}
                  onChange={(e) => setSeedInput(e.target.value)}
                  placeholder="Paste FL2-... seed code"
                  aria-label="Shareable seed code"
                  className="flex-1 min-w-0 rounded-md border border-white/15 bg-obsidian-950/80 px-2.5 py-1.5 font-mono text-[11px] text-stone-100 focus:border-amber-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleSeedSubmit}
                  className="px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-label text-stone-200 transition-colors"
                >
                  Load Seed
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-label text-stone-200 transition-colors"
                >
                  Import JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json,.json"
                  onChange={(e) => void handleImportFile(e)}
                  className="hidden"
                />
              </div>
              {statusMsg && (
                <p role="status" className="font-mono text-[11px] text-amber-300">
                  {statusMsg}
                </p>
              )}
            </div>

            <footer className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => onLaunchYoung(draftConfig)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-stone-100 text-[13px] font-label transition-colors"
              >
                <span className="material-symbols-outlined text-[17px]" aria-hidden="true">
                  eco
                </span>
                Young Colony (33)
              </button>
              <button
                type="button"
                onClick={() => onLaunchMature(draftConfig)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-obsidian-950 font-bold text-[13px] font-label transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  play_arrow
                </span>
                Mature Colony (93)
              </button>
            </footer>
          </article>
        </section>
      </main>
    </div>
  );
};
