import { useEffect, useRef, useState } from 'react';
import { Check, Link2, LoaderCircle, Music2, RefreshCw, Search, X } from 'lucide-react';
import { errorMessage, formatTime } from '../lib/format';
import type { MediaInfo, NetEaseSearchResult, NetEaseSong } from '../types';

interface MatchModalProps {
  track: MediaInfo;
  currentSong: NetEaseSong | null;
  binding: 'auto' | 'manual';
  onClose: () => void;
  onSearch: (query: string) => Promise<NetEaseSearchResult[]>;
  onBind: (songId: string | null) => Promise<void>;
}

export function MatchModal({ track, currentSong, binding, onClose, onSearch, onBind }: MatchModalProps) {
  const initialQuery = `${track.title} ${track.artist}`.trim();
  const [query, setQuery] = useState(initialQuery);
  const [results, setResults] = useState<NetEaseSearchResult[]>([]);
  const [searching, setSearching] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const seqRef = useRef(0);

  const runSearch = async (raw: string) => {
    const q = raw.trim();
    if (!q) {
      setError('请输入歌名、歌手，或粘贴网易云歌曲链接 / ID。');
      return;
    }
    const seq = ++seqRef.current;
    setSearching(true);
    setError(null);
    try {
      const list = await onSearch(q);
      if (seq !== seqRef.current) return;
      setResults(list);
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(`搜索失败：${errorMessage(err)}`);
      setResults([]);
    } finally {
      if (seq === seqRef.current) setSearching(false);
    }
  };

  useEffect(() => {
    void runSearch(initialQuery);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyId) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, busyId]);

  const handleBind = async (songId: string | null) => {
    if (busyId) return;
    setBusyId(songId ?? 'auto');
    setError(null);
    try {
      await onBind(songId);
      onClose();
    } catch (err) {
      setError(`绑定失败：${errorMessage(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busyId) onClose();
      }}
    >
      <div className="modal match-modal no-drag" role="dialog" aria-modal="true" aria-labelledby="match-title">
        <div className="modal-head">
          <div>
            <p className="eyebrow">NETEASE MATCH</p>
            <h2 id="match-title">更换网易云匹配</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭匹配面板" onClick={onClose} disabled={Boolean(busyId)}>
            <X size={17} />
          </button>
        </div>

        <div className="match-current">
          <div className="match-current-track">
            <span className="mini-label">当前播放</span>
            <strong>
              {track.title} <i>·</i> {track.artist || '未知歌手'}
            </strong>
          </div>
          <div className="match-current-song">
            <span className="mini-label">当前歌词来源</span>
            {currentSong ? (
              <span className="is-matched">
                <Check size={12} />
                网易云 #{currentSong.id} · {currentSong.title} / {currentSong.artist}
              </span>
            ) : (
              <span className="is-missing">{binding === 'manual' ? '手动绑定曲目不可用' : '尚未匹配'}</span>
            )}
          </div>
        </div>

        <form
          className="match-search"
          onSubmit={(event) => {
            event.preventDefault();
            void runSearch(query);
          }}
        >
          <Search size={15} className="match-search-icon" />
          <input
            type="text"
            value={query}
            spellCheck={false}
            placeholder="输入歌名 / 歌手，或粘贴网易云链接 / 歌曲 ID"
            onChange={(event) => setQuery(event.target.value)}
            autoFocus
          />
          <button type="submit" className="btn btn-small btn-primary" disabled={searching}>
            {searching ? <LoaderCircle size={13} className="spin" /> : <Search size={13} />}
            搜索
          </button>
        </form>

        <div className="match-hint">
          <Link2 size={12} />
          <span>网易云曲库未收录的原唱（如部分版权歌曲），可直接粘贴桌面端「复制歌曲链接」得到的链接或纯数字 ID。</span>
        </div>

        <div className="match-results" aria-live="polite">
          {searching ? (
            <div className="match-state">
              <LoaderCircle size={18} className="spin" />
              <span>正在搜索网易云曲库与全网索引…</span>
            </div>
          ) : error ? (
            <div className="match-state is-error">{error}</div>
          ) : results.length === 0 ? (
            <div className="match-state">
              <Music2 size={18} />
              <span>没有找到结果。换一个关键词，或粘贴网易云歌曲链接 / ID 再试。</span>
            </div>
          ) : (
            results.map((song, index) => {
              const isCurrent = currentSong?.id === String(song.id);
              const busy = busyId === String(song.id);
              return (
                <div key={`${song.id}-${index}`} className={`result-row ${isCurrent ? 'is-current' : ''}`}>
                  <span className="result-index">{String(index + 1).padStart(2, '0')}</span>
                  <div className="result-cover">
                    <Music2 size={15} />
                    {song.coverUrl && (
                      <img
                        src={song.coverUrl}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={(event) => {
                          event.currentTarget.style.opacity = '0';
                        }}
                      />
                    )}
                  </div>
                  <div className="result-text">
                    <div className="result-title-line">
                      <strong title={song.title}>{song.title}</strong>
                      {song.sourceLabel && <em>{song.sourceLabel}</em>}
                    </div>
                    <span className="result-artist">
                      {song.artist || '未知歌手'} <i>·</i> {song.album || '未知专辑'}
                    </span>
                  </div>
                  <span className="result-duration">{formatTime(song.durationMs)}</span>
                  <button
                    type="button"
                    className={`btn btn-small ${isCurrent ? 'btn-current' : 'btn-ghost'}`}
                    disabled={Boolean(busyId) || isCurrent}
                    onClick={() => void handleBind(String(song.id))}
                  >
                    {busy ? <LoaderCircle size={13} className="spin" /> : isCurrent ? <Check size={13} /> : null}
                    {busy ? '绑定中' : isCurrent ? '当前' : '选用'}
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="modal-foot">
          <div className="match-foot-left">
            {binding === 'manual' && (
              <button
                type="button"
                className="btn btn-small btn-ghost"
                disabled={Boolean(busyId)}
                onClick={() => void handleBind(null)}
              >
                {busyId === 'auto' ? <LoaderCircle size={13} className="spin" /> : <RefreshCw size={13} />}
                恢复自动匹配
              </button>
            )}
            <span className="modal-foot-note">匹配依据：歌名、歌手、版本与时长相似度。{currentSong ? ` ID ${currentSong.id}` : ''}</span>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={Boolean(busyId)}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
