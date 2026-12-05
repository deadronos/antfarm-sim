import React, { useMemo } from 'react';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import { SPECIES_LIST, SPECIES_MAP, SUBSTRATE_LIST, SUBSTRATE_MAP } from '../sim/config';
import { ColonyConfig, SpeciesId, SubstrateId } from '../sim/types';
import { Terrarium3D } from './Terrarium3D';

interface ColonySetupViewProps {
  config: ColonyConfig;
  onChangeConfig: (next: ColonyConfig) => void;
  onLaunchColony: () => void;
  onQuickDemo: () => void;
  onOpenDashboard: () => void;
}

export const ColonySetupView: React.FC<ColonySetupViewProps> = ({
  config,
  onChangeConfig,
  onLaunchColony,
  onQuickDemo,
  onOpenDashboard,
}) => {
  const selectedSpecies = SPECIES_MAP[config.speciesId];
  const selectedSubstrate = SUBSTRATE_MAP[config.substrateId];

  // Live 3D preview engine synced with selected species & substrate
  const previewEngine = useMemo(() => {
    return new AntColonyEngine(config, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update preview engine whenever species or substrate changes
  React.useEffect(() => {
    if (
      previewEngine.speciesId !== config.speciesId ||
      previewEngine.substrateId !== config.substrateId
    ) {
      previewEngine.reset(config, true);
    }
  }, [config, previewEngine]);

  const handleSpeciesSelect = (speciesId: SpeciesId) => {
    onChangeConfig({ ...config, speciesId });
  };

  const handleSubstrateSelect = (substrateId: SubstrateId) => {
    onChangeConfig({ ...config, substrateId });
  };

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

          <nav className="flex items-center gap-gutter-sm" aria-label="Primary actions">
            <button
              type="button"
              onClick={onOpenDashboard}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-light-surface-container-lowest text-light-on-surface border-[1.5px] border-light-outline-variant hover:bg-light-surface-container-low hover:border-light-outline transition-colors duration-state-change ease-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                analytics
              </span>
              <span className="font-label text-label-lg">Resource Dashboard</span>
            </button>

            <button
              type="button"
              onClick={onQuickDemo}
              className="inline-flex items-center justify-center gap-gutter-xs px-gutter-md py-gutter-xs rounded bg-light-surface-container-lowest text-light-on-surface border-[1.5px] border-light-outline-variant hover:bg-light-surface-container-low hover:border-light-outline transition-colors duration-state-change ease-state-change"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                visibility
              </span>
              <span className="font-label text-label-lg">Quick Demo</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Main Split-Screen Showcase */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-gutter-lg py-gutter-xl grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left Column: 3D Terrarium Preview Diorama */}
        <section className="lg:col-span-7 flex flex-col gap-gutter-md" aria-label="3D Terrarium Preview">
          <div className="flex flex-col gap-gutter-xs">
            <h1 className="font-display text-display-lg-mobile lg:text-display-lg text-light-on-surface">
              Build a living 3D ant colony.
            </h1>
            <p className="font-body text-body-md text-light-on-surface-variant max-w-prose">
              Sculpt subterranean chambers, balance terrarium moisture, and observe real-time foraging
              behavior in a relaxed biology sandbox.
            </p>
          </div>

          {/* Live 3D Diorama Frame */}
          <div className="rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant overflow-hidden flex flex-col">
            <div className="relative bg-light-surface-container-low h-[420px]">
              <Terrarium3D
                engine={previewEngine}
                speed={1}
                activeTool="inspect"
                showPheromones={false}
                previewMode
              />

              <div className="absolute top-gutter-md left-gutter-md flex flex-wrap items-center gap-gutter-xs pointer-events-none">
                <span className="inline-flex items-center gap-1.5 px-gutter-sm py-1 rounded-sm bg-light-surface-container-lowest/95 border-[1.5px] border-light-outline-variant font-mono text-mono-sm text-light-on-surface tabular-nums">
                  <span className="w-2 h-2 rounded-full bg-success" />
                  <span>{selectedSubstrate.badgeText}</span>
                </span>
                <span className="inline-flex items-center px-gutter-sm py-1 rounded-sm bg-light-surface-container-lowest/95 border-[1.5px] border-light-outline-variant font-mono text-mono-sm text-light-primary tabular-nums">
                  3D Cutaway Ready
                </span>
              </div>
            </div>

            <div className="px-gutter-md py-gutter-sm border-t-[1.5px] border-light-outline-variant bg-light-surface-container-lowest flex flex-wrap items-center justify-between gap-gutter-md">
              <div className="flex flex-wrap items-center gap-gutter-md">
                <div className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[18px] text-light-primary" aria-hidden="true">
                    thermostat
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                    23.4°C
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[18px] text-light-tertiary" aria-hidden="true">
                    wb_sunny
                  </span>
                  <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                    Daylight Cycle
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[18px] text-success" aria-hidden="true">
                    eco
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant">
                    {selectedSpecies.shortNote}
                  </span>
                </div>
              </div>
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                45 × 30 × 12 cm
              </span>
            </div>
          </div>
        </section>

        {/* Right Column: Colony Setup Card */}
        <section className="lg:col-span-5" aria-label="Colony Configuration">
          <article className="rounded-md bg-light-surface-container-lowest border-[1.5px] border-light-outline-variant p-gutter-lg flex flex-col gap-gutter-md">
            <header className="flex items-center justify-between gap-gutter-sm pb-gutter-sm border-b-[1.5px] border-light-outline-variant">
              <div>
                <h2 className="font-headline text-headline-md text-light-on-surface">Colony Setup</h2>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Configure your glass terrarium before seeding the queen.
                </p>
              </div>
              <span className="material-symbols-outlined text-[24px] text-light-primary" aria-hidden="true">
                science
              </span>
            </header>

            {/* Colony Name */}
            <div className="flex flex-col gap-gutter-xs">
              <label
                htmlFor="colony-name"
                className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider"
              >
                Terrarium Name
              </label>
              <input
                id="colony-name"
                type="text"
                value={config.colonyName}
                onChange={(e) => onChangeConfig({ ...config, colonyName: e.target.value })}
                placeholder="Oakwood Terrarium"
                className="w-full rounded border-[1.5px] border-light-outline-variant bg-light-surface-container-lowest px-gutter-md py-gutter-sm font-body text-body-md text-light-on-surface focus:border-light-primary focus:outline-none"
              />
            </div>

            {/* Ant Species Selector */}
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                Ant Species
              </span>
              <div className="grid grid-cols-1 gap-gutter-sm">
                {SPECIES_LIST.map((sp) => {
                  const active = sp.id === config.speciesId;
                  return (
                    <button
                      key={sp.id}
                      type="button"
                      onClick={() => handleSpeciesSelect(sp.id)}
                      aria-pressed={active}
                      className={`text-left rounded-md bg-light-surface-container-lowest border-[1.5px] p-gutter-sm flex flex-col gap-0.5 transition-colors duration-state-change ease-state-change ${
                        active
                          ? 'border-light-primary ring-1 ring-light-primary'
                          : 'border-light-outline-variant hover:border-light-outline'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-gutter-sm">
                        <span className="font-title text-title-md text-light-on-surface">
                          {sp.name}
                        </span>
                        <span className={`font-mono text-mono-sm ${sp.tagColorClass}`}>
                          {sp.tag}
                        </span>
                      </div>
                      <span className="font-body text-body-sm text-light-on-surface-variant">
                        {sp.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Substrate Tabs */}
            <div className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-sm text-light-on-surface-variant uppercase tracking-wider">
                Soil Substrate
              </span>
              <div
                role="tablist"
                aria-label="Soil substrate"
                className="grid grid-cols-3 p-1 rounded bg-light-surface-container border-[1.5px] border-light-outline-variant gap-1"
              >
                {SUBSTRATE_LIST.map((sub) => {
                  const active = sub.id === config.substrateId;
                  return (
                    <button
                      key={sub.id}
                      role="tab"
                      type="button"
                      aria-selected={active}
                      onClick={() => handleSubstrateSelect(sub.id)}
                      className={`px-gutter-sm py-1.5 rounded-sm font-label text-label-sm transition-colors duration-state-change ease-state-change ${
                        active
                          ? 'bg-light-primary text-light-on-primary'
                          : 'text-light-on-surface-variant hover:bg-light-surface-container-low'
                      }`}
                    >
                      {sub.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary CTA Footer */}
            <footer className="pt-gutter-sm border-t-[1.5px] border-light-outline-variant flex items-center justify-between gap-gutter-md">
              <div className="flex flex-col">
                <span className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                  1 Queen + 24 Workers
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Sandbox mode · No predators
                </span>
              </div>
              <button
                type="button"
                onClick={onLaunchColony}
                className="inline-flex items-center justify-center gap-gutter-sm px-gutter-lg py-gutter-sm rounded bg-light-primary text-light-on-primary border-[1.5px] border-light-primary hover:bg-light-primary-container focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-light-primary transition-colors duration-state-change ease-state-change"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  play_arrow
                </span>
                <span className="font-label text-label-lg">Launch Colony</span>
              </button>
            </footer>
          </article>
        </section>
      </main>
    </div>
  );
};
