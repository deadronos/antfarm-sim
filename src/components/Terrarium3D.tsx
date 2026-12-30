import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ProjectedChamberPin,
  TerrariumSceneController,
} from '../scene/TerrariumSceneController';
import { AntColonyEngine } from '../sim/AntColonyEngine';
import {
  CameraPreset,
  DigBrushSize,
  FoodKind,
  OverlayMode,
  SimSpeed,
  ToolMode,
} from '../sim/types';

interface Terrarium3DProps {
  engine: AntColonyEngine;
  speed: SimSpeed;
  activeTool: ToolMode;
  digBrush: DigBrushSize;
  foodKind: FoodKind;
  overlayMode: OverlayMode;
  redLightMode: boolean;
  showChamberLabels: boolean;
  cameraPreset: CameraPreset;
  cameraPresetNonce: number;
  cutawaySlice?: number;
  xrayEarth?: boolean;
  clipFrontEntities?: boolean;
  tapGlassNonce?: number;
  previewMode?: boolean;
  onInteract?: () => void;
  onExitFollow?: () => void;
}

export const Terrarium3D: React.FC<Terrarium3DProps> = React.memo(({
  engine,
  speed,
  activeTool,
  digBrush,
  foodKind,
  overlayMode,
  redLightMode,
  showChamberLabels,
  cameraPreset,
  cameraPresetNonce,
  cutawaySlice = 1.0,
  xrayEarth = false,
  clipFrontEntities = false,
  tapGlassNonce = 0,
  previewMode = false,
  onInteract,
  onExitFollow,
}) => {
  // TODO(merge): forward clipFrontEntities into latestPropsRef & nextState once TerrariumSceneState includes it
  void clipFrontEntities;
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<TerrariumSceneController | null>(null);
  const [chamberPins, setChamberPins] = useState<ProjectedChamberPin[]>([]);
  const [contextLost, setContextLost] = useState(false);
  const [initError, setInitError] = useState<string | null>(null);
  const [viewportNonce, setViewportNonce] = useState(0);

  const handleReloadViewport = useCallback(() => {
    setInitError(null);
    setContextLost(false);
    setViewportNonce((n) => n + 1);
  }, []);

  const latestPropsRef = useRef({
    engine,
    speed,
    activeTool,
    digBrush,
    foodKind,
    overlayMode,
    redLightMode,
    showChamberLabels,
    cameraPreset,
    cutawaySlice,
    xrayEarth,
    previewMode,
    onInteract,
    onExitFollow,
  });

  useEffect(() => {
    const nextState = {
      engine,
      speed,
      activeTool,
      digBrush,
      foodKind,
      overlayMode,
      redLightMode,
      showChamberLabels,
      cameraPreset,
      cutawaySlice,
      xrayEarth,
      previewMode,
      onInteract,
      onExitFollow,
      onChamberPinsChange: setChamberPins,
      onContextLossChange: setContextLost,
    };
    latestPropsRef.current = nextState;
    controllerRef.current?.updateState(nextState);
  }, [
    engine,
    speed,
    activeTool,
    digBrush,
    foodKind,
    overlayMode,
    redLightMode,
    showChamberLabels,
    cameraPreset,
    cutawaySlice,
    xrayEarth,
    previewMode,
    onInteract,
    onExitFollow,
  ]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let controller: TerrariumSceneController;
    try {
      controller = new TerrariumSceneController(container, {
        ...latestPropsRef.current,
        previewMode,
        onChamberPinsChange: setChamberPins,
        onContextLossChange: setContextLost,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to initialize the 3D WebGL renderer.';
      setInitError(message);
      setContextLost(false);
      return;
    }

    controllerRef.current = controller;

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [previewMode, viewportNonce]);

  useEffect(() => {
    controllerRef.current?.applyCameraPreset(cameraPreset);
  }, [cameraPreset, cameraPresetNonce, previewMode, engine, viewportNonce]);

  useEffect(() => {
    if (tapGlassNonce > 0) {
      controllerRef.current?.triggerGlassTap();
    }
  }, [tapGlassNonce]);

  return (
    <div ref={containerRef} className="w-full h-full relative select-none overflow-hidden">
      {/* Subtle darkroom crimson rim vignette when Red Lab Lamp is active */}
      {!previewMode && redLightMode && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 shadow-[inset_0_0_95px_rgba(220,38,38,0.32)] transition-opacity duration-300"
        />
      )}
      {/* 3D-Projected Chamber Micro-Pins */}
      {!previewMode && showChamberLabels && chamberPins.length > 0 && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden z-10">
          {chamberPins.map(
            (pin) =>
              pin.visible && (
                <div
                  key={pin.id}
                  style={{
                    transform: `translate3d(${pin.x}px, ${pin.y}px, 0) translate(-50%, -100%)`,
                  }}
                  className="absolute top-0 left-0 px-2 py-0.5 rounded bg-obsidian-950/75 backdrop-blur-md border border-white/15 flex items-center gap-1.5 shadow-lg"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400/90" />
                  <span className="font-label text-[11px] text-stone-100 whitespace-nowrap">
                    {pin.name}
                  </span>
                  <span className="font-mono text-[10px] text-stone-400 tabular-nums">
                    -{pin.depthCm.toFixed(0)}cm
                  </span>
                </div>
              )
          )}
        </div>
      )}
      {/* WebGL Context Loss / Initialization Failure Recovery Banner */}
      {(contextLost || initError) && (
        <div
          role="alert"
          aria-live="assertive"
          className="absolute inset-0 z-30 flex items-center justify-center bg-obsidian-950/88 backdrop-blur-md p-4"
        >
          <div className="max-w-sm w-full rounded-xl bg-obsidian-900/95 border border-amber-500/35 shadow-2xl p-4 flex flex-col gap-3">
            <div className="flex items-start gap-2.5">
              <span
                className="material-symbols-outlined text-[20px] text-amber-400 shrink-0 mt-0.5"
                aria-hidden="true"
              >
                {initError ? 'videocam_off' : 'warning'}
              </span>
              <div className="min-w-0">
                <h2 className="font-title text-sm font-bold text-stone-100">
                  {initError ? 'WebGL Viewport Unavailable' : 'WebGL Context Lost'}
                </h2>
                <p className="text-[12px] text-stone-400 mt-1 leading-relaxed">
                  {initError
                    ? 'The 3D terrarium renderer could not initialize. Your colony simulation remains intact.'
                    : 'The GPU rendering context was interrupted. Waiting for automatic recovery, or reload the viewport now.'}
                </p>
              </div>
            </div>
            {initError && (
              <p className="rounded-lg bg-obsidian-950/90 border border-white/10 px-2.5 py-1.5 font-mono text-[10px] text-amber-200/90 break-words">
                {initError}
              </p>
            )}
            <div className="flex items-center justify-end">
              <button
                type="button"
                onClick={handleReloadViewport}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-obsidian-950 text-xs font-label font-semibold transition-colors flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  refresh
                </span>
                Reload Viewport
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

Terrarium3D.displayName = 'Terrarium3D';
