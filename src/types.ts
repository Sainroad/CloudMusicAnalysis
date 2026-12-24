export type SectionLabel =
  | 'intro'
  | 'verse'
  | 'prechorus'
  | 'chorus'
  | 'interlude'
  | 'bridge'
  | 'outro'
  | 'unknown';

export interface Section {
  id: string;
  label: SectionLabel;
  startMs: number;
  endMs: number;
  confidence: number;
  reason: string;
  occurrence: number;
  index?: number;
}

export interface LyricLine {
  timeMs: number;
  text: string;
  tr?: string;
}

export interface NetEaseSong {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  coverUrl: string;
  coverDataUrl?: string | null;
}

export interface NetEaseInfo {
  matched: boolean;
  status: 'matched' | 'unmatched' | 'error';
  matchedBy: string;
  score: number;
  binding: 'auto' | 'manual';
  error?: string | null;
  song?: NetEaseSong | null;
}

export interface AnalysisResult {
  trackKey: string;
  engine: 'llm' | 'local' | 'audio' | 'demo' | string;
  engineLabel: string;
  durationMs: number;
  sections: Section[];
  overallConfidence: number;
  summary: string;
  hasLyrics: boolean;
  lyrics: LyricLine[];
  notes: string[];
  warnings: string[];
  analyzedAt: number;
  cached?: boolean;
  netease: NetEaseInfo;
  isLiveAudio?: boolean;
}

export interface MediaInfo {
  sessionId: string;
  sourceAppId: string;
  sourceLabel: string;
  title: string;
  artist: string;
  album: string;
  status: string;
  positionMs: number;
  durationMs: number;
  hasTimeline: boolean;
  isNetEase: boolean;
  trackKey: string;
  bindKey: string;
  isPlaying: boolean;
  via?: string;
  neteaseSongId?: string;
}

export interface MediaSessionSummary {
  sessionId: string;
  sourceAppId: string;
  sourceLabel: string;
  title: string;
  artist: string;
  status: string;
  isNetEase: boolean;
  durationMs: number;
  via?: string;
}

export interface MediaSnapshot {
  ok: boolean;
  timestamp: number;
  media: MediaInfo | null;
  sessionCount: number;
  sessions: MediaSessionSummary[];
  helperError: string | null;
}

export interface AppSettings {
  ai: {
    enabled: boolean;
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
  };
  light: {
    style: LightStyle;
    intensity: number;
    sensitivity: number;
  };
  audio: {
    autoCapture: boolean;
  };
  netease: {
    bindingCount: number;
  };
}

export type LightStyle = 'led' | 'neon' | 'soft';

export interface NetEaseSearchResult {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  coverUrl: string;
  sourceLabel?: string;
}

export interface BindTrackResult {
  result: AnalysisResult;
  settings: AppSettings;
}

export interface AITestResult {
  ok: boolean;
  latencyMs?: number;
  reply?: string;
  model?: string;
  error?: string;
}

export interface PlayerControlState {
  ok: boolean;
  available: boolean;
  positionMs?: number;
  durationMs?: number;
  playing?: boolean;
  restarted?: boolean;
  error?: string;
}

export interface PlayerControlRequest {
  action: 'seek' | 'toggle' | 'play' | 'pause';
  positionMs?: number;
  resume?: { positionMs: number; playing: boolean };
}

export interface SoundLensApi {
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Record<string, unknown>): Promise<AppSettings>;
  testAI(draft: { baseUrl?: string; model?: string; apiKey?: string }): Promise<AITestResult>;
  getMediaSnapshot(): Promise<MediaSnapshot>;
  analyzeTrack(track: MediaInfo, options?: { force?: boolean }): Promise<AnalysisResult>;
  bindTrack(track: MediaInfo, songId: string | null): Promise<BindTrackResult>;
  searchNetease(query: string): Promise<NetEaseSearchResult[]>;
  getPlayerState(): Promise<PlayerControlState>;
  controlPlayer(payload: PlayerControlRequest): Promise<PlayerControlState>;
  onMediaUpdate(callback: (snapshot: MediaSnapshot) => void): () => void;
  onMaximizedChange(callback: (maximized: boolean) => void): () => void;
  windowMinimize(): Promise<void>;
  windowToggleMaximize(): Promise<boolean>;
  windowClose(): Promise<void>;
  windowIsMaximized(): Promise<boolean>;
}
