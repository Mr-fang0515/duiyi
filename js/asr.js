// asr.js —— 语音识别封装。
// 两种模式：
//   single     ：点一次说一句，说完停顿自动收尾（面对面翻译用）
//   continuous ：一直听，每句话一成型就往外吐一个片段（连续听译用）
//
// iOS 上的怪脾气：
//   1. continuous 属性不可靠，说完一段可能自己 onend —— 要能自动续听
//   2. 非手势重启可能抛错误 —— 要能降级成"点一下继续"
//   3. 点在麦克风后用户可能还在酝酿，不能一上来就算"静音"
//   4. 每次 start() 系统会响一声 —— 续听要有节制

const SR = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

export const asrSupported = Boolean(SR);

const MAX_SESSION_MS = 45000;    // 单次最长录制
const SILENCE_MS = 1500;         // 单句模式下，说过话之后停顿多久出结果
const FIRST_SPEECH_MS = 12000;   // 单句模式下，点完麦克风允许多久犹豫
const MAX_RESTARTS = 40;         // 单句模式：防止无限重启
const MAX_SILENT_RESTARTS = 3;   // 单句模式：还没开口时的重连次数上限（每次重连 iOS 会响一声）
const LIVE_MAX_RESTARTS = 400;   // 连续模式：允许频繁续接
const LIVE_QUICK_END_LIMIT = 5;  // 连续模式：连续多次"还没开起来就断"才认为被系统拦了

export class SpeechEngine {
  constructor() {
    this.rec = null;
    this.state = 'idle';           // idle | listening
    this.mode = 'single';
    this.lang = null;
    this.finals = '';
    this.interim = '';
    this.restarts = 0;
    this.quickEnds = 0;
    this.userStop = false;
    this.stopReason = '';
    this.heardSpeech = false;
    this.onInterim = null;
    this.onFinal = null;
    this.onSegment = null;
    this.onState = null;
    this.onError = null;
    this.silenceTimer = null;
    this.firstSpeechTimer = null;
    this.sessionTimer = null;
    this.restartTimer = null;
    this.startedAt = 0;
    this.spawnedAt = 0;
    this.session = 0;              // 会话令牌：旧会话的迟到回调一律丢弃
    this.onTrace = null;           // 调试用：记录每一次引擎动作
  }

  _trace(event, detail = '') {
    try {
      this.onTrace?.(event, detail);
    } catch { /* 调试逻辑不许影响主流程 */ }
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
    clearTimeout(this.firstSpeechTimer);
    clearTimeout(this.sessionTimer);
    clearTimeout(this.restartTimer);
    this.silenceTimer = null;
    this.firstSpeechTimer = null;
    this.sessionTimer = null;
    this.restartTimer = null;
  }

  /** 单句模式：只有已经听到过内容，才开始算"说完了没有"。 */
  _bumpSilence() {
    if (!this.heardSpeech || this.mode !== 'single') return;
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (this.state !== 'listening') return;
      this.stop('auto');
    }, SILENCE_MS);
  }

  _hasText() {
    return Boolean((this.finals + this.interim).trim());
  }

  start({ lang, mode = 'single', onInterim, onFinal, onSegment, onState, onError }) {
    if (!SR) throw new Error('这个浏览器不支持语音识别');
    this.abort();

    this.mode = mode;
    this.lang = lang;
    this.finals = '';
    this.interim = '';
    this.restarts = 0;
    this.quickEnds = 0;
    this.userStop = false;
    this.stopReason = '';
    this.heardSpeech = false;
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onSegment = onSegment;
    this.onState = onState;
    this.onError = onError;
    this.startedAt = Date.now();
    this._trace('start', `${lang} ${mode}`);

    this._setState('listening');
    this._spawn();

    if (mode === 'single') {
      // 还没开口的宽限期：慢慢等，等他酝酿好
      this.firstSpeechTimer = setTimeout(() => {
        if (this.state === 'listening' && !this.heardSpeech) this.stop('silence');
      }, FIRST_SPEECH_MS);
    }

    // 单次会话上限：单句模式到点就收；连续模式到点无缝续接
    this.sessionTimer = setTimeout(() => {
      if (this.state !== 'listening') return;
      if (this.mode === 'continuous') {
        this._trace('recycle', 'continuous');
        this._recycle();
      } else {
        this.stop('timeout');
      }
    }, MAX_SESSION_MS);
  }

  /** 每段识别用一个新实例，避免 Safari 复用实例后的各种怪状态。 */
  _spawn() {
    const token = ++this.session;
    const stale = () => token !== this.session;
    this._trace('spawn', `#${token} ${this.mode}`);
    this.spawnedAt = Date.now();
    this.spawnStarted = false;

    let rec;
    try {
      rec = new SR();
    } catch {
      this._fail('无法启动语音识别', 'fatal');
      return;
    }

    rec.lang = this.lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      if (stale()) return;

      if (this.mode === 'continuous') {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = (result[0]?.transcript ?? '').trim();
          if (!result.isFinal) {
            interim += result[0]?.transcript ?? '';
            continue;
          }
          if (!text) continue;
          this.heardSpeech = true;
          this.quickEnds = 0;
          this._trace('segment', text.slice(0, 16));
          this.onSegment?.(text);
        }
        this.interim = interim;
        if (interim) this.onInterim?.(interim.trim());
        return;
      }

      // ---- 单句模式 ----
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) this.finals += text;
        else interim += text;
      }
      this.interim = interim;

      const shown = (this.finals + this.interim).trim();
      if (!shown) return;

      if (!this.heardSpeech) {
        this.heardSpeech = true;
        clearTimeout(this.firstSpeechTimer);
        this.firstSpeechTimer = null;
      }
      this._bumpSilence();
      this.onInterim?.(shown);
    };

    rec.onerror = (event) => {
      if (stale()) return;
      const code = event?.error || 'unknown';
      this._trace('error', code);
      if (code === 'aborted') return;               // 我们自己关的
      if (code === 'no-speech') return;              // 没听到，交给宽限/看门狗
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
      if (stale()) return;
      this._trace('onend', `+${Date.now() - this.startedAt}ms text=${this._hasText()}`);
      if (this.state !== 'listening') return;

      if (this.userStop) { this._finish(this.stopReason); return; }

      // 连续模式：被系统断流就接着听，不产出任何结果
      if (this.mode === 'continuous') {
        const lived = Date.now() - this.spawnedAt;
        // 只有"根本没开起来"才计秒断；正常说过一段再断的，不算异常
        if (!this.spawnStarted && lived < 900) {
          this.quickEnds += 1;
          this._trace('quick-end', `n=${this.quickEnds}`);
          if (this.quickEnds >= LIVE_QUICK_END_LIMIT) {
            this._fail('麦克风被系统收回了，请点「开始听译」重试', 'needrestart');
            return;
          }
        } else {
          this.quickEnds = 0;
        }
        this._respawn();
        return;
      }

      if (this._hasText()) { this._finish('auto'); return; }

      const waited = Date.now() - this.startedAt;
      if (!this.heardSpeech && waited < FIRST_SPEECH_MS) {
        this._respawn();
        return;
      }
      this._finish('silence');
    };

    rec.onstart = () => {
      if (stale()) return;
      this._trace('onstart');
      this.spawnStarted = true;
      this.quickEnds = 0;          // 这一轮真的开起来了，把"秒断"计数清零
      this._setState('listening');
    };

    this.rec = rec;
    try {
      rec.start();
    } catch {
      if (this._hasText()) this._finish('auto');
      else this._fail('请再点一下麦克风继续', 'needtap');
    }
  }

  /** 被系统断流后接着听。 */
  _respawn() {
    const limit = this.mode === 'continuous' ? LIVE_MAX_RESTARTS : MAX_RESTARTS;
    if (!this.heardSpeech && this.mode === 'single' && this.restarts >= MAX_SILENT_RESTARTS) {
      this._finish('silence');
      return;
    }
    if (this.restarts >= limit) {
      this._finish('silence');
      return;
    }
    this.restarts += 1;
    const delay = this.mode === 'continuous' ? 400 : Math.min(600, 300 + this.restarts * 50);
    this._trace('respawn', `n=${this.restarts} delay=${delay}ms`);
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      if (this.state !== 'listening') return;
      this._spawn();
    }, delay);
  }

  /** 连续模式：到时长了，静默换一个新会话，不断流。 */
  _recycle() {
    clearTimeout(this.restartTimer);
    this.session += 1;          // 旧回调作废
    try {
      this.rec?.abort();
    } catch { /* 忽略 */ }
    this.rec = null;
    clearTimeout(this.sessionTimer);
    this.sessionTimer = setTimeout(() => {
      if (this.state === 'listening' && this.mode === 'continuous') this._recycle();
    }, MAX_SESSION_MS);
    this._spawn();
  }

  /** 用户主动停，或看门狗判定说完。 */
  stop(reason = 'user') {
    if (this.state !== 'listening') return;
    this._trace('stop', reason);
    this.stopReason = reason;
    this.userStop = true;
    this._clearTimers();
    try {
      this.rec?.stop();
    } catch {
      this._finish(reason);
      return;
    }
    this.restartTimer = setTimeout(() => {
      if (this.state === 'listening') this._finish(reason);
    }, 700);
  }

  /** 直接放弃本次结果（切页面、切换语言时用）。 */
  abort() {
    this._clearTimers();
    this.session += 1;
    this._trace('abort');
    this.userStop = true;
    if (this.state === 'listening') this._setState('idle');
    try {
      this.rec?.abort();
    } catch { /* 忽略 */ }
    this.rec = null;
    this.finals = '';
    this.interim = '';
    this.heardSpeech = false;
  }

  _finish(reason = 'user') {
    if (this.state === 'idle') return;
    const text = (this.finals + this.interim).trim();
    const heard = this.heardSpeech;
    this._trace('finish', `${reason} chars=${text.length}`);

    this.session += 1;
    this._clearTimers();
    this._setState('idle');
    this.rec = null;
    this.finals = '';
    this.interim = '';
    this.heardSpeech = false;

    if (this.mode === 'continuous') return;   // 连续模式没有"单句结果"

    if (text) {
      this.onFinal?.(text);
      return;
    }
    const message = reason === 'silence'
      ? '没听到声音，再点一次麦克风'
      : '没有识别到内容，请再说一次';
    const err = new Error(message);
    err.code = 'no-speech';
    err.heard = heard;
    this.onError?.(err, 'no-speech');
  }

  _fail(message, code) {
    this.session += 1;
    this._trace('fail', `${code}: ${message}`);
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
