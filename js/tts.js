// tts.js —— 朗读。用系统语音合成，iOS 上自带离线语音，断网也能念。

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;

let voices = [];
let primed = false;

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

/** 必须在用户手势里调一次，否则 iOS 会拦掉后续所有朗读。 */
export function primeAudio() {
  if (primed || !synth) return;
  primed = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    u.lang = 'en-US';
    u.rate = 1;
    synth.speak(u);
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
  utter.volume = opts.volume ?? 1;
  utter.onend = () => opts.onend?.();
  utter.onerror = () => opts.onerror?.();

  // iOS 上 cancel 之后立刻 speak 偶尔会静默失败，给一点点缓冲
  setTimeout(() => {
    try {
      synth.speak(utter);
      // Safari 偶发卡在 paused 状态，戳一下
      if (synth.paused) synth.resume();
    } catch {
      opts.onerror?.();
    }
  }, 60);

  return true;
}
