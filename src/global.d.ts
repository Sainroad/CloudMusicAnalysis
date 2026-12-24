import type { SoundLensApi } from './types';

declare global {
  interface Window {
    soundlens: SoundLensApi;
  }
}

export {};
