// tts.js —— 朗读。用系统语音合成，iOS 上自带离线语音，断网也能念。
//
// iOS 的坑（按踩坑概率排序）：
//   1. 第一次朗读必须在用户手势里"解锁"，否则后面全部静默失败
//   2. 录音刚结束，音频会话还在 record 模式，立刻 speak 会被吞 —— 要缓一下
//   3. cancel() 之后马上 speak 也会被吞 —— 留出间隔，必要时重试一次
//   4. 静音开关拨下时系统会压掉朗读（这个只能靠用户自己关）

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

let voices = [];
let primedAt = 0;
let tracer = null;
let audioCtx = null;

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

/** 必须在用户手势里调一次，否则 iOS 会拦掉后续所有朗读。
 *  不再是"一次性"：每次点麦克风都重新热一下音频会话（空格无声，用户无感）。 */
export function primeAudio() {
  if (!synth) return;
  const now = Date.now();
  if (now - primedAt < 500) return;   // 防抖，别连点就狂念
  primedAt = now;
  try {
    // 有些 iOS 版本会忽略音量 0 的 utterance，等于没解锁，所以用正常音量念一个空格（本就无声）
    unlockAudioContext();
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

/** 建一个常驻 AudioContext，用来把音频会话从"录音模式"踢回"播放模式"。 */
export function unlockAudioContext() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* 忽略 */ }
}

/** 播一小段静音，促使系统把音频会话切回播放。 */
function warmAudioSession() {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const frames = Math.max(1, Math.floor(audioCtx.sampleRate * 0.03));
    const buf = audioCtx.createBuffer(1, frames, audioCtx.sampleRate);
    const src = audioCtx.createBufferSource();
    src.buffer = buf;
    src.connect(audioCtx.destination);
    src.start();
    trace('tts-warm');
  } catch { /* 忽略 */ }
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
  utter.volume = Math.min(1, Math.max(0.2, Number(opts.volume ?? 1)));

  let started = false;

  utter.onstart = () => {
    started = true;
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

  // 录音刚停，音频会话要切回播放；cancel 后立刻 speak 也会被吞。
  // 失败就退避重试，最多 3 次，仍不行就交给用户手动点喇叭。
  const delays = [700, 1400, 2200];

  const attempt = (n) => {
    if (started) return;
    warmAudioSession();
    try {
      synth.resume?.();
      synth.speak(utter);
      trace('tts-speak', `try${n} ${lang} voice=${voice?.name || 'default'}`);
    } catch (err) {
      trace('tts-speak-fail', err?.message || '');
      opts.onerror?.();
      return;
    }
    if (n <= delays.length) {
      setTimeout(() => {
        if (started) return;
        if (n === delays.length) {
          trace('tts-giveup');
          opts.onfail?.();
          return;
        }
        attempt(n + 1);
      }, delays[n - 1]);
    }
  };

  setTimeout(() => attempt(1), 350);
  return true;
}
