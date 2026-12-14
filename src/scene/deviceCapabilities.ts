import type { GraphicsQuality, GraphicsQualityPreference } from './types.ts';

export type { GraphicsQuality, GraphicsQualityPreference };

/**
 * Pure, zero-Three.js device capability & adaptive quality tier helpers.
 * Kept strictly separate from Three.js/R3F modules so No-WebGL sessions
 * (including `?mode=showcase`) NEVER pull `vendor-three` into their chunk graph.
 */
export interface DeviceCapabilitySnapshot {
  readonly isCoarsePointer: boolean;
  readonly isNarrowViewport: boolean;
  readonly deviceMemoryGb: number | null;
  readonly hardwareConcurrency: number | null;
}

/**
 * Identifies software-emulated WebGL renderer strings (`SwiftShader`, `llvmpipe`, `softpipe`,
 * `swrast`, software `Mesa`, `Microsoft Basic Render`) while preserving real hardware Mesa
 * Intel / AMD / NVIDIA / Apple / mobile GPUs.
 */
export function isSoftwareWebGLRendererString(raw: string): boolean {
  const s = raw.toLowerCase();
  if (
    s.includes('swiftshader') ||
    s.includes('llvmpipe') ||
    s.includes('softpipe') ||
    s.includes('swrast') ||
    s.includes('software') ||
    s.includes('microsoft basic render') ||
    s.includes('subzero')
  ) {
    return true;
  }
  if (
    s.includes('mesa') &&
    !s.includes('intel') &&
    !s.includes('amd') &&
    !s.includes('radeon') &&
    !s.includes('nvidia') &&
    !s.includes('apple') &&
    !s.includes('adreno') &&
    !s.includes('mali') &&
    !s.includes('powervr')
  ) {
    return true;
  }
  return false;
}

export function detectDeviceCapabilities(): DeviceCapabilitySnapshot {
  if (typeof window === 'undefined') {
    return {
      isCoarsePointer: false,
      isNarrowViewport: false,
      deviceMemoryGb: null,
      hardwareConcurrency: null,
    };
  }
  const isCoarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const isNarrowViewport = window.innerWidth <= 899;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const deviceMemoryGb =
    typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
      ? nav.deviceMemory
      : null;
  const hardwareConcurrency =
    typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
      ? nav.hardwareConcurrency
      : null;
  return {
    isCoarsePointer,
    isNarrowViewport,
    deviceMemoryGb,
    hardwareConcurrency,
  };
}

/**
 * Selects the smart initial `'auto'` quality tier from device memory, CPU threads,
 * and pointer/viewport class before WebGL renderer inspection.
 */
export function resolveInitialAutoQuality(caps: DeviceCapabilitySnapshot): GraphicsQuality {
  if (caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 2) {
    return 'eco';
  }
  if (caps.isCoarsePointer || caps.isNarrowViewport) {
    if (
      (caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 4) ||
      (caps.hardwareConcurrency !== null && caps.hardwareConcurrency <= 4)
    ) {
      return 'eco';
    }
    return 'balanced';
  }
  if (
    (caps.deviceMemoryGb !== null && caps.deviceMemoryGb <= 4) ||
    (caps.hardwareConcurrency !== null && caps.hardwareConcurrency <= 2)
  ) {
    return 'balanced';
  }
  return 'high';
}

export function stepDownQuality(q: GraphicsQuality): GraphicsQuality {
  if (q === 'high') return 'balanced';
  return 'eco';
}
