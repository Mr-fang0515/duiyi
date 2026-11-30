// tts.js —— 朗读。用系统语音合成，iOS 上自带离线语音，断网也能念。
//
// iOS 的坑（按踩坑概率排序）：
//   1. 第一次朗读必须在用户手势里"解锁"，否则后面全部静默失败
//   2. 录音刚结束，音频会话还在 record 模式，立刻 speak 会被吞 —— 要缓一下
//   3. cancel() 之后马上 speak 也会被吞 —— 留出间隔，必要时重试一次
//   4. 静音开关拨下时系统会压掉朗读（这个只能靠用户自己关）

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

let voices = [];
let primed = false;
let tracer = null;

const trace = (event, detail = '') => {
  try {
    tracer?.(event, detail);
  } catch { /* 调试逻辑不影响主流程 */ }
};

export function setTtsTracer(fn) {
  tracer = fn;
}

function refreshVoices() {
  if (!synth) return;
  try {
    voices = synth.getVoices() || [];
  } catch {
    voices = [];
  }
}

if (synth) {
  refreshVoices();
  // Safari 的语音列表是异步加载的，两种事件都挂上
  synth.onvoiceschanged = refreshVoices;
  synth.addEventListener?.('voiceschanged', refreshVoices);
}

export const ttsSupported = Boolean(synth);

const norm = (s) => String(s || '').toLowerCase().replace('_', '-');

/** 挑一条最合适的系统语音：完全匹配 > 同语种 > 本地语音优先。 */
export function pickVoice(lang) {
  if (!voices.length) refreshVoices();
  const want = norm(lang);
  const base = want.split('-')[0];
  const exact = voices.filter((v) => norm(v.lang) === want);
  const loose = voices.filter((v) => norm(v.lang).startsWith(base));
  const pool = exact.length ? exact : loose;
  if (!pool.length) return null;
  return pool.find((v) => v.localService) || pool[0];
}

export function hasVoiceFor(lang) {
  return Boolean(pickVoice(lang));
}

export function voiceCount() {
  if (!voices.length) refreshVoices();
  return voices.length;
}

/** 必须在用户手势里调一次，否则 iOS 会拦掉后续所有朗读。 */
export function primeAudio() {
  if (primed || !synth) return;
  primed = true;
  try {
    // 有些 iOS 版本会忽略音量 0 的 utterance，等于没解锁，所以用正常音量念一个空格（本就无声）
    synth.resume?.();
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 1;
    u.rate = 1;
    u.pitch = 1;
    u.lang = 'en-US';
    u.onstart = () => trace('tts-prime-start');
    u.onend = () => trace('tts-prime-end');
    u.onerror = (e) => trace('tts-prime-error', e?.error || '');
    synth.speak(u);
    trace('tts-prime', `voices=${voices.length}`);
  } catch (err) {
    trace('tts-prime-fail', err?.message || '');
  }
}

export function stopSpeaking() {
  if (!synth) return;
  try {
    synth.cancel();
  } catch { /* 忽略 */ }
}

/**
 * 朗读一段话。会先掐掉上一句，保证"说最新的一句"。
 * 返回 true 表示已交给系统合成器。
 */
export function speak(text, lang, opts = {}) {
  const content = String(text ?? '').trim();
  if (!content || !synth) return false;

  const rate = Math.min(1.4, Math.max(0.5, Number(opts.rate) || 1));
  stopSpeaking();

  const utter = new SpeechSynthesisUtterance(content);
  const voice = pickVoice(lang);
  if (voice) {
    utter.voice = voice;
    utter.lang = voice.lang;
  } else {
    utter.lang = lang || 'en-US';
  }
  utter.rate = rate;
  utter.pitch = 1;
  utter.volume = 1;

  utter.onstart = () => {
    trace('tts-start', `${lang} “${content.slice(0, 10)}”`);
    opts.onstart?.();
  };
  utter.onend = () => {
    trace('tts-end');
    opts.onend?.();
  };
  utter.onerror = () => {
    trace('tts-error', '');
    opts.onerror?.();
  };

  // 录音刚停，音频会话要一点时间切回播放；cancel 之后立刻 speak 也会被吞
  setTimeout(() => {
    try {
      synth.resume?.();
      synth.speak(utter);
      trace('tts-speak', `${lang} voice=${voice?.name || 'default'}`);

      // iOS 偶发静默吞掉第一次，900ms 还没开始就读就重试一次
      setTimeout(() => {
        if (!synth.speaking && !synth.pending) {
          trace('tts-retry');
          try {
            synth.cancel();
            synth.speak(utter);
          } catch { /* 忽略 */ }
        }
      }, 900);
    } catch (err) {
      trace('tts-speak-fail', err?.message || '');
      opts.onerror?.();
    }
  }, 250);

  return true;
}
