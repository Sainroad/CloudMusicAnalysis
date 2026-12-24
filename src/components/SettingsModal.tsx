import { useEffect, useState } from 'react';
import { Check, LoaderCircle, PlugZap, Sparkles, X } from 'lucide-react';
import { errorMessage } from '../lib/format';
import { LIGHT_STYLE_DESC, LIGHT_STYLE_LABELS } from '../lib/sectionMeta';
import type { AITestResult, AppSettings, LightStyle } from '../types';

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<AppSettings>;
  onTestAI: (draft: { baseUrl?: string; model?: string; apiKey?: string }) => Promise<AITestResult>;
}

const STYLES: LightStyle[] = ['led', 'neon', 'soft'];

export function SettingsModal({ settings, onClose, onSave, onTestAI }: SettingsModalProps) {
  const [aiEnabled, setAiEnabled] = useState(settings.ai.enabled);
  const [baseUrl, setBaseUrl] = useState(settings.ai.baseUrl);
  const [model, setModel] = useState(settings.ai.model);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [style, setStyle] = useState<LightStyle>(settings.light.style);
  const [intensity, setIntensity] = useState(settings.light.intensity);
  const [sensitivity, setSensitivity] = useState(settings.light.sensitivity);
  const [autoCapture, setAutoCapture] = useState(settings.audio.autoCapture);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testState, setTestState] = useState<{ status: 'idle' | 'testing' | 'ok' | 'error'; message?: string }>({
    status: 'idle',
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const hasStoredKey = settings.ai.hasApiKey && !clearKey;
  const effectiveKeyAvailable = hasStoredKey || Boolean(apiKey.trim());

  const handleTest = async () => {
    if (!apiKey.trim() && !hasStoredKey) {
      setTestState({ status: 'error', message: '请先填写 API Key 再测试连接' });
      return;
    }
    setTestState({ status: 'testing' });
    try {
      const draft: { baseUrl?: string; model?: string; apiKey?: string } = {
        baseUrl: baseUrl.trim(),
        model: model.trim(),
      };
      if (apiKey.trim()) draft.apiKey = apiKey.trim();
      const result = await onTestAI(draft);
      if (result.ok) {
        setTestState({
          status: 'ok',
          message: `连接成功 · ${result.latencyMs ?? 0} ms · ${result.model || model || '模型已响应'}`,
        });
      } else {
        setTestState({ status: 'error', message: result.error || '连接失败' });
      }
    } catch (err) {
      setTestState({ status: 'error', message: errorMessage(err) });
    }
  };

  const handleSave = async () => {
    setError(null);
    if (aiEnabled && !effectiveKeyAvailable) {
      setError('启用大模型分段需要填写 API Key；也可以关闭开关，继续使用本地智能引擎。');
      return;
    }
    if (aiEnabled) {
      try {
        const parsed = new URL(baseUrl.trim());
        if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad protocol');
      } catch {
        setError('Base URL 需要是合法的 http(s) 地址，例如 https://api.deepseek.com/v1。');
        return;
      }
      if (!model.trim()) {
        setError('请填写模型名称，例如 deepseek-chat。');
        return;
      }
    }
    const patch: Record<string, unknown> = {
      ai: {
        enabled: aiEnabled,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(clearKey ? { clearApiKey: true } : {}),
      },
      light: { style, intensity, sensitivity },
      audio: { autoCapture },
    };
    setSaving(true);
    try {
      await onSave(patch);
      onClose();
    } catch (err) {
      setError(`保存失败：${errorMessage(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="modal settings-modal no-drag" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <div className="modal-head">
          <div>
            <p className="eyebrow">PREFERENCES</p>
            <h2 id="settings-title">设置</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="关闭设置" onClick={onClose} disabled={saving}>
            <X size={17} />
          </button>
        </div>

        <div className="modal-body">
          <section className="settings-section">
            <div className="settings-section-head">
              <div>
                <h3>
                  <Sparkles size={15} />
                  AI 段落识别
                </h3>
                <p>配置任意 OpenAI 兼容接口（DeepSeek、通义千问、OpenAI 等）。未启用或调用失败时，自动使用本地智能引擎。</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={aiEnabled}
                aria-label="启用大模型分段"
                className={`switch ${aiEnabled ? 'is-on' : ''}`}
                onClick={() => setAiEnabled((v) => !v)}
              >
                <span />
              </button>
            </div>

            <div className="field-grid">
              <label className="field">
                <span>Base URL</span>
                <input
                  type="url"
                  value={baseUrl}
                  spellCheck={false}
                  placeholder="https://api.deepseek.com/v1"
                  onChange={(event) => setBaseUrl(event.target.value)}
                />
              </label>
              <label className="field">
                <span>模型名称</span>
                <input
                  type="text"
                  value={model}
                  spellCheck={false}
                  placeholder="deepseek-chat"
                  onChange={(event) => setModel(event.target.value)}
                />
              </label>
              <label className="field field-wide">
                <span>
                  API Key
                  {hasStoredKey && <em className="field-hint">已加密保存在本机</em>}
                </span>
                <input
                  type="password"
                  value={apiKey}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={hasStoredKey ? '••••••••••••••••（留空保持不变）' : 'sk-...'}
                  onChange={(event) => {
                    setApiKey(event.target.value);
                    setClearKey(false);
                  }}
                />
              </label>
            </div>

            <div className="key-row">
              {settings.ai.hasApiKey && (
                <button
                  type="button"
                  className="text-btn subtle"
                  onClick={() => {
                    setClearKey((v) => !v);
                    if (!clearKey) setApiKey('');
                  }}
                >
                  {clearKey ? '撤销清除' : '清除已保存的 Key'}
                </button>
              )}
              {clearKey && <span className="key-warning">保存后将删除本机 API Key</span>}
            </div>

            <div className="test-row">
              <button
                type="button"
                className="btn btn-small btn-ghost"
                onClick={handleTest}
                disabled={testState.status === 'testing' || !effectiveKeyAvailable}
              >
                {testState.status === 'testing' ? <LoaderCircle size={13} className="spin" /> : <PlugZap size={13} />}
                {testState.status === 'testing' ? '测试中…' : '测试连接'}
              </button>
              {testState.status === 'ok' && (
                <span className="test-result is-ok">
                  <Check size={13} />
                  {testState.message}
                </span>
              )}
              {testState.status === 'error' && <span className="test-result is-error">{testState.message}</span>}
              {testState.status === 'idle' && <span className="test-result is-muted">Key 仅保存在本机，不会随歌曲或日志上传。</span>}
            </div>
          </section>

          <section className="settings-section">
            <div className="settings-section-head">
              <div>
                <h3>光效风格</h3>
                <p>窗口四边随低频、节拍与高频律动；实际效果受下方强度与灵敏度影响。</p>
              </div>
            </div>

            <div className="style-grid" role="radiogroup" aria-label="光效风格">
              {STYLES.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={style === item}
                  className={`style-card style-${item} ${style === item ? 'is-active' : ''}`}
                  onClick={() => setStyle(item)}
                >
                  <span className="style-preview" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                  <strong>{LIGHT_STYLE_LABELS[item]}</strong>
                  <span>{LIGHT_STYLE_DESC[item]}</span>
                </button>
              ))}
            </div>

            <div className="slider-list">
              <label className="slider-row">
                <span className="slider-label">
                  光效强度 <em>{Math.round(intensity * 100)}%</em>
                </span>
                <input
                  type="range"
                  min="0.2"
                  max="1"
                  step="0.01"
                  value={intensity}
                  onChange={(event) => setIntensity(Number(event.target.value))}
                />
              </label>
              <label className="slider-row">
                <span className="slider-label">
                  声纹灵敏度 <em>{sensitivity.toFixed(2)}×</em>
                </span>
                <input
                  type="range"
                  min="0.3"
                  max="1.5"
                  step="0.01"
                  value={sensitivity}
                  onChange={(event) => setSensitivity(Number(event.target.value))}
                />
              </label>
            </div>
          </section>

          <section className="settings-section settings-section-compact">
            <div className="settings-section-head">
              <div>
                <h3>声纹采集</h3>
                <p>启动时自动请求 Windows 系统输出回环，用于节拍估算与光效，不需要麦克风权限。</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoCapture}
                aria-label="启动时自动开启系统声纹"
                className={`switch ${autoCapture ? 'is-on' : ''}`}
                onClick={() => setAutoCapture((v) => !v)}
              >
                <span />
              </button>
            </div>
          </section>

          {error && <p className="form-error">{error}</p>}
        </div>

        <div className="modal-foot">
          <span className="modal-foot-note">设置修改后立即生效；AI 配置变化会自动重新解析当前歌曲。</span>
          <div className="modal-foot-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? '保存中…' : '保存设置'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
