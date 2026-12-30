import React, { useEffect, useRef, useState } from 'react';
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
  tapGlassNonce = 0,
  previewMode = false,
  onInteract,
  onExitFollow,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<TerrariumSceneController | null>(null);
  const [chamberPins, setChamberPins] = useState<ProjectedChamberPin[]>([]);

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

    const controller = new TerrariumSceneController(container, {
      ...latestPropsRef.current,
      previewMode,
      onChamberPinsChange: setChamberPins,
    });
    controllerRef.current = controller;

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, [previewMode]);

  useEffect(() => {
    controllerRef.current?.applyCameraPreset(cameraPreset);
  }, [cameraPreset, cameraPresetNonce, previewMode, engine]);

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
    </div>
  );
});

Terrarium3D.displayName = 'Terrarium3D';
