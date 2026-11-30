// asr.js —— 语音识别封装。
// 重点处理 Safari / iOS 的怪脾气：
//   1. continuous 经常被忽略，说完一段自己 onend —— 要能自动续听
//   2. 自动续听若不在用户手势里，可能抛错误 —— 要能降级成"点一下继续"
//   3. 静音不会自己停 —— 自己加静音看门狗
//   4. 单次会话有上限 —— 加最长录制时间兜底

const SR = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

export const asrSupported = Boolean(SR);

const MAX_SESSION_MS = 45000;   // 单次最长录制
const SILENCE_MS = 1400;        // 说完多久自动出结果
const MAX_RESTARTS = 40;        // 防止无限重启

export class SpeechEngine {
  constructor() {
    this.rec = null;
    this.state = 'idle';          // idle | listening | error
    this.lang = null;
    this.finals = '';
    this.interim = '';
    this.restarts = 0;
    this.userStop = false;
    this.onInterim = null;
    this.onFinal = null;
    this.onState = null;
    this.onError = null;
    this.silenceTimer = null;
    this.sessionTimer = null;
    this.startedAt = 0;
    this.restartTimer = null;
  }

  get listening() {
    return this.state === 'listening';
  }

  _setState(s) {
    this.state = s;
    this.onState?.(s);
  }

  _clearTimers() {
    clearTimeout(this.silenceTimer);
    clearTimeout(this.sessionTimer);
    clearTimeout(this.restartTimer);
    this.silenceTimer = this.sessionTimer = this.restartTimer = null;
  }

  _bumpSilence() {
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (this.state !== 'listening') return;
      if (this._hasText()) this.stop('auto');
      else this.stop('silence');
    }, SILENCE_MS);
  }

  _hasText() {
    return Boolean((this.finals + this.interim).trim());
  }

  start({ lang, onInterim, onFinal, onState, onError }) {
    if (!SR) throw new Error('这个浏览器不支持语音识别');
    this.abort();
    this.lang = lang;
    this.finals = '';
    this.interim = '';
    this.restarts = 0;
    this.userStop = false;
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onState = onState;
    this.onError = onError;
    this.startedAt = Date.now();
    this._setState('listening');
    this._spawn();

    this.sessionTimer = setTimeout(() => {
      if (this.state === 'listening') this.stop('timeout');
    }, MAX_SESSION_MS);
  }

  /** 每段识别用一个新实例，避免 Safari 复用实例后的各种怪状态。 */
  _spawn() {
    let rec;
    try {
      rec = new SR();
    } catch (err) {
      this._fail('无法启动语音识别', 'fatal');
      return;
    }
    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) this.finals += text;
        else interim += text;
      }
      this.interim = interim;
      this._bumpSilence();
      const shown = (this.finals + this.interim).trim();
      if (shown) this.onInterim?.(shown);
    };

    rec.onerror = (event) => {
      const code = event?.error || 'unknown';
      if (code === 'aborted') return;               // 我们自己关的
      if (code === 'no-speech') return;              // 没听到，等看门狗处理
      if (code === 'network') { this._fail('语音识别需要联网，请检查网络', 'network'); return; }
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        this._fail('没有麦克风权限：请在 Safari 地址栏左边允许麦克风', 'permission');
        return;
      }
      if (code === 'audio-capture') { this._fail('没有检测到麦克风', 'capture'); return; }
      if (code === 'language-not-supported') { this._fail('该语言暂不支持语音识别', 'lang'); return; }
      this._fail(`语音识别出错（${code}）`, 'fatal');
    };

    rec.onend = () => {
      if (this.state !== 'listening') return;
      if (this.userStop) { this._finish(); return; }
      if (this._hasText()) { this._finish(); return; }   // 说完一段，直接出结果
      // 什么都没听到，可能是系统自动断流：给几次续听机会
      if (this.restarts < 3) { this._respawn(); return; }
      this._finish();
    };

    rec.onstart = () => {
      this._setState('listening');
      this._bumpSilence();
    };

    this.rec = rec;
    try {
      rec.start();
    } catch (err) {
      // iOS 上非手势重启会抛 InvalidStateError / NotAllowedError
      if (this._hasText()) this._finish();
      else this._fail('请再点一下麦克风继续', 'needtap');
    }
  }

  _respawn() {
    this.restarts += 1;
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      if (this.state !== 'listening') return;
      this._spawn();
      if (this.restarts > MAX_RESTARTS) this.stop('limit');
    }, 260);
  }

  /** 用户主动停，或看门狗判定说完。 */
  stop(reason = 'user') {
    if (this.state !== 'listening') return;
    this.userStop = true;
    this._clearTimers();
    try {
      this.rec?.stop();
    } catch {
      this._finish();
      return;
    }
    // 有的浏览器 onend 迟迟不来，兜底
    this.restartTimer = setTimeout(() => {
      if (this.state === 'listening') this._finish();
    }, 700);
  }

  /** 直接放弃本次结果（切页面、切换语言时用）。 */
  abort() {
    this._clearTimers();
    this.userStop = true;
    if (this.state === 'listening') this._setState('idle');
    try {
      this.rec?.abort();
    } catch { /* 忽略 */ }
    this.rec = null;
    this.finals = '';
    this.interim = '';
  }

  _finish() {
    if (this.state === 'idle') return;
    const text = (this.finals + this.interim).trim();
    this._clearTimers();
    this._setState('idle');
    this.rec = null;
    this.finals = '';
    this.interim = '';
    if (text) this.onFinal?.(text);
    else this.onError?.(new Error('没听到声音，请再说一次'), 'no-speech');
  }

  _fail(message, code) {
    this._clearTimers();
    this._setState('idle');
    try {
      this.rec?.abort();
    } catch { /* 忽略 */ }
    this.rec = null;
    const err = new Error(message);
    err.code = code;
    this.onError?.(err, code);
  }
}

/** 页面切后台就停，避免 iOS 音频会话卡死。 */
export function bindVisibilityStop(engine) {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && engine.listening) engine.abort();
  });
}
