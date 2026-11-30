// asr.js —— 语音识别封装。
// 重点处理 Safari / iOS 的怪脾气：
//   1. continuous 经常被忽略，说完一段自己 onend —— 要能自动续听
//   2. 自动续听若不在用户手势里，可能抛错误 —— 要能降级成"点一下继续"
//   3. 点在麦克风后用户可能还在酝酿，不能一上来就开始算"静音"
//   4. 单次会话有上限 —— 加最长录制时间兜底
//
// 关键区分（v1.0.1 修的就是这个）：
//   「还没开口」用 FIRST_SPEECH_MS 慢慢等；
//   「已经说过话，停下来」才用 SILENCE_MS 快速断句。

const SR = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;

export const asrSupported = Boolean(SR);

const MAX_SESSION_MS = 45000;    // 单次最长录制
const SILENCE_MS = 1500;         // 说过话之后，停顿多久自动出结果
const FIRST_SPEECH_MS = 12000;   // 点完麦克风，允许犹豫多久才开口
const MAX_RESTARTS = 40;         // 防止无限重启
const MAX_SILENT_RESTARTS = 3;   // 「还没开口」时的重连次数上限（每次重连 iOS 会响一声）

export class SpeechEngine {
  constructor() {
    this.rec = null;
    this.state = 'idle';           // idle | listening
    this.lang = null;
    this.finals = '';
    this.interim = '';
    this.restarts = 0;
    this.userStop = false;
    this.stopReason = '';
    this.heardSpeech = false;      // 这一段里是否已经识别到过文字
    this.onInterim = null;
    this.onFinal = null;
    this.onState = null;
    this.onError = null;
    this.silenceTimer = null;
    this.firstSpeechTimer = null;
    this.sessionTimer = null;
    this.restartTimer = null;
    this.startedAt = 0;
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

  /** 只有已经听到过内容，才开始算"说完了没有"。 */
  _bumpSilence() {
    if (!this.heardSpeech) return;
    clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (this.state !== 'listening') return;
      this.stop('auto');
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
    this.stopReason = '';
    this.heardSpeech = false;
    this.onInterim = onInterim;
    this.onFinal = onFinal;
    this.onState = onState;
    this.onError = onError;
    this.startedAt = Date.now();
    this._trace('start', lang);

    this._setState('listening');
    this._spawn();

    // 还没开口的宽限期：慢慢等，等他酝酿好
    this.firstSpeechTimer = setTimeout(() => {
      if (this.state === 'listening' && !this.heardSpeech) this.stop('silence');
    }, FIRST_SPEECH_MS);

    // 整体上限，防止一直挂着
    this.sessionTimer = setTimeout(() => {
      if (this.state === 'listening') this.stop('timeout');
    }, MAX_SESSION_MS);
  }

  /** 每段识别用一个新实例，避免 Safari 复用实例后的各种怪状态。 */
  _spawn() {
    const token = ++this.session;
    const stale = () => token !== this.session;
    this._trace('spawn', `#${token}`);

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
        // 第一次听到人声：把"等开口"的宽限计时器撤掉，改由静音看门狗接管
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
      if (this._hasText()) { this._finish('auto'); return; }

      // 还没开口就被系统断流：只要没超过宽限期就继续听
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
      this._setState('listening');
      // 注意：这里不启动静音计时，等真的听到内容再说
    };

    this.rec = rec;
    try {
      rec.start();
    } catch {
      // iOS 上非手势重启会抛 InvalidStateError / NotAllowedError
      if (this._hasText()) this._finish('auto');
      else this._fail('请再点一下麦克风继续', 'needtap');
    }
  }

  /** 被系统断流后接着听：退避要克制，别在用户开口的瞬间留出空档。 */
  _respawn() {
    // 还没开口就反复断流：iOS 每重连一次都会响一声，限次，别变成提示音轰炸
    if (!this.heardSpeech && this.restarts >= MAX_SILENT_RESTARTS) {
      this._finish('silence');
      return;
    }
    if (this.restarts >= MAX_RESTARTS) {
      this._finish('silence');
      return;
    }
    this.restarts += 1;
    const delay = Math.min(600, 300 + this.restarts * 50);
    this._trace('respawn', `n=${this.restarts} delay=${delay}ms`);
    clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      if (this.state !== 'listening') return;
      this._spawn();
    }, delay);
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
    // 有的浏览器 onend 迟迟不来，兜底
    this.restartTimer = setTimeout(() => {
      if (this.state === 'listening') this._finish(reason);
    }, 700);
  }

  /** 直接放弃本次结果（切页面、切换语言时用）。 */
  abort() {
    this._clearTimers();
    this.session += 1;          // 让旧会话的迟到回调全部失效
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

    if (text) {
      this.onFinal?.(text);
      return;
    }
    // 只有真的等过了/真的没说话，才提示失败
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
