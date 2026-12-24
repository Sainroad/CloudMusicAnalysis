import type { RhythmFeatures } from '../audio/RhythmEngine';

type FrameListener = (features: RhythmFeatures, now: number) => void;

const listeners = new Set<FrameListener>();

export function emitFrame(features: RhythmFeatures, now: number): void {
  for (const listener of listeners) listener(features, now);
}

export function subscribeFrame(listener: FrameListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
