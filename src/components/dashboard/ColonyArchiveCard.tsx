import React, { useEffect, useRef, useState } from 'react';
import { AntColonyEngine } from '../../sim/AntColonyEngine';
import { encodeSeedCode, serializeColony } from '../../sim/persistence';
import { ColonySnapshot } from '../../sim/types';

export interface ColonyArchiveCardProps {
  engine: AntColonyEngine;
  snapshot: ColonySnapshot;
  onManualSave: () => boolean;
  onImportJson: (payload: unknown) => { ok: true } | { ok: false; error: string };
  onResetAutosave: () => void;
}

export const ColonyArchiveCard: React.FC<ColonyArchiveCardProps> = ({
  engine,
  snapshot,
  onManualSave,
  onImportJson,
  onResetAutosave,
}) => {
  const seedCode = encodeSeedCode(
    { speciesId: snapshot.speciesId, substrateId: snapshot.substrateId },
    snapshot.seed
  );
  const [persistNotice, setPersistNotice] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const resetTimerRef = useRef<number | null>(null);
  const importInputRef = useRef<HTMLInputElement>(null);

  const clearResetTimer = () => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  };

  useEffect(() => clearResetTimer, []);

  const handleResetClick = () => {
    if (!confirmingReset) {
      setConfirmingReset(true);
      clearResetTimer();
      resetTimerRef.current = window.setTimeout(() => {
        setConfirmingReset(false);
        resetTimerRef.current = null;
      }, 4000);
      return;
    }
    clearResetTimer();
    setConfirmingReset(false);
    onResetAutosave();
    setPersistNotice('Cleared autosave and reset colony.');
  };

  const handleCancelReset = () => {
    clearResetTimer();
    setConfirmingReset(false);
  };

  const handleExportJson = () => {
    const data = serializeColony(engine);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = snapshot.colonyName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'colony';
    a.href = url;
    a.download = `${slug}-day${snapshot.day}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setPersistNotice('Exported colony JSON snapshot.');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const res = onImportJson(parsed);
      setPersistNotice(res.ok ? 'Imported colony snapshot successfully.' : res.error);
    } catch {
      setPersistNotice('Invalid JSON file.');
    }
  };

  const handleCopySeed = async () => {
    try {
      await navigator.clipboard.writeText(seedCode);
      setPersistNotice(`Copied seed code ${seedCode}.`);
    } catch {
      setPersistNotice(`Seed code: ${seedCode}`);
    }
  };

  return (
    <section
      aria-label="Colony Persistence and Snapshot Export"
      className="lg:col-span-4 rounded-xl bg-obsidian-900 border border-white/10 p-5 flex flex-col gap-3.5"
    >
      <header className="flex items-center justify-between pb-2.5 border-b border-white/10">
        <h2 className="font-headline text-[18px] font-bold text-stone-100">Colony Archive</h2>
        <span className="font-mono text-[10px] text-emerald-300">Autosave ON</span>
      </header>

      <div className="flex items-center justify-between gap-2 rounded-lg bg-obsidian-950/70 border border-white/10 px-3 py-2">
        <div className="flex flex-col">
          <span className="font-mono text-[10px] text-stone-400 uppercase">Seed Code</span>
          <span className="font-mono text-[12px] text-amber-300">{seedCode}</span>
        </div>
        <button
          type="button"
          onClick={() => void handleCopySeed()}
          className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/15 text-[11px] font-label text-stone-200 transition-colors"
        >
          Copy
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            const ok = onManualSave();
            setPersistNotice(ok ? 'Saved colony to browser storage.' : 'Storage unavailable.');
          }}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 text-[12px] font-label transition-colors"
        >
          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
            save
          </span>
          Save Now
        </button>
        <button
          type="button"
          onClick={handleExportJson}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-stone-100 text-[12px] font-label transition-colors"
        >
          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
            download
          </span>
          Export JSON
        </button>
        <button
          type="button"
          onClick={() => importInputRef.current?.click()}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-stone-100 text-[12px] font-label transition-colors"
        >
          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
            upload
          </span>
          Import JSON
        </button>
        {confirmingReset ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleResetClick}
              className="flex-1 inline-flex items-center justify-center gap-1 px-2 py-2 rounded-md bg-rose-500 hover:bg-rose-400 text-obsidian-950 font-bold text-[11px] font-label transition-colors"
            >
              Confirm Reset?
            </button>
            <button
              type="button"
              onClick={handleCancelReset}
              className="px-2 py-2 rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-stone-200 text-[11px] font-label transition-colors"
            >
              Cancel
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={handleResetClick}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/35 text-rose-200 text-[12px] font-label transition-colors"
          >
            <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
              restart_alt
            </span>
            Reset Save
          </button>
        )}
        <input
          ref={importInputRef}
          type="file"
          accept="application/json,.json"
          onChange={(e) => void handleImportFile(e)}
          className="hidden"
        />
      </div>

      {persistNotice && (
        <p role="status" className="font-mono text-[11px] text-amber-300">
          {persistNotice}
        </p>
      )}
    </section>
  );
};
