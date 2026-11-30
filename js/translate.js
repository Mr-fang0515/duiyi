// translate.js —— 翻译链路。多源自动降级 + 内存缓存 + 分块。
// 顺序：浏览器内置翻译（Chrome，端上、免费）→ Google 免费接口 → MyMemory 免费接口。

import {
  googleUrl, myMemoryUrl, parseGoogle, parseMyMemory, splitText, splitByBytes, createCache,
} from './core.js';

const cache = createCache(300);
const NET_TIMEOUT = 8000;

export class TranslateError extends Error {
  constructor(message, code = 'error') {
    super(message);
    this.name = 'TranslateError';
    this.code = code;
  }
}

function baseLang(code) {
  return String(code || 'en').split('-')[0];
}

async function fetchJson(url, ms = NET_TIMEOUT) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctl.signal, cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new TranslateError(`HTTP ${res.status}`, 'network');
    return await res.json();
  } catch (err) {
    if (err instanceof TranslateError) throw err;
    if (err?.name === 'AbortError') throw new TranslateError('请求超时', 'timeout');
    throw new TranslateError('网络请求失败', 'network');
  } finally {
    clearTimeout(timer);
  }
}

/** Chrome 138+ 的端上翻译。可用时最省心：不外发内容、无 Key、无配额。 */
async function runBuiltin(text, from, to) {
  const api = globalThis.Translator;
  if (!api || typeof api.create !== 'function') throw new TranslateError('无内置翻译', 'unsupported');
  const pair = { sourceLanguage: baseLang(from), targetLanguage: baseLang(to) };
  if (pair.sourceLanguage === pair.targetLanguage) return text;

  const availability = typeof api.availability === 'function'
    ? await api.availability(pair)
    : 'available';
  // 只在模型已就绪时用，避免下载几百 MB 把首次体验拖死
  if (availability !== 'available' && availability !== 'readily') {
    throw new TranslateError('内置翻译不可用', 'unsupported');
  }
  const translator = await api.create(pair);
  const out = await translator.translate(text);
  if (!out) throw new TranslateError('内置翻译返回空', 'empty');
  return out;
}

async function runGoogle(text, from, to) {
  // 每次请求控制在 800 字以内，避免 URL 过长被网关拒掉
  const chunks = splitText(text, 800);
  const parts = [];
  for (const chunk of chunks) {
    const data = await fetchJson(googleUrl(from, to, chunk));
    const piece = parseGoogle(data);
    if (!piece) throw new TranslateError('Google 返回空', 'empty');
    parts.push(piece);
  }
  return parts.join(' ');
}

async function runMyMemory(text, from, to) {
  // 这个接口按字节限长（约 500 字节），中文要切得更碎
  const chunks = splitText(text, 400).flatMap((c) => splitByBytes(c, 450));
  const parts = [];
  for (const chunk of chunks) {
    const data = await fetchJson(myMemoryUrl(from, to, chunk));
    const piece = parseMyMemory(data);
    if (!piece) throw new TranslateError('MyMemory 返回空', 'empty');
    parts.push(piece);
  }
  return parts.join(' ');
}

const PROVIDERS = [
  { id: 'builtin', label: '浏览器内置', needsNetwork: false, run: runBuiltin },
  { id: 'google', label: 'Google', needsNetwork: true, run: runGoogle },
  { id: 'mymemory', label: 'MyMemory', needsNetwork: true, run: runMyMemory },
];

export const providerLabel = (id) => PROVIDERS.find((p) => p.id === id)?.label || id;

/**
 * 翻译一句话。成功返回 { text, provider, cached }，全部失败抛 TranslateError。
 * opts.offline 只影响失败时的提示文案：不论在不在线都会真的发请求，
 * 因为部分环境会误报 navigator.onLine=false。
 */
export async function translate(text, from, to, opts = {}) {
  const src = String(text ?? '').trim();
  if (!src) throw new TranslateError('没有可翻译内容', 'empty');
  if (from === to) return { text: src, provider: 'none', cached: false };

  const hit = cache.get(from, to, src);
  if (hit) return { text: hit.text, provider: hit.provider, cached: true };

  const offline = opts.offline ?? (typeof navigator !== 'undefined' && navigator.onLine === false);
  const errors = [];

  // 注意：不因为 navigator.onLine === false 就跳过联网源。
  // 某些环境（无头浏览器、部分安卓 WebView）会误报离线，实际网络是通的。
  // 真的断网时这些请求会很快失败，再由下面的错误信息兜底。
  for (const provider of PROVIDERS) {
    try {
      const out = String(await provider.run(src, from, to)).trim();
      if (!out) throw new TranslateError(`${provider.label} 返回空`, 'empty');
      cache.set(from, to, src, { text: out, provider: provider.id });
      return { text: out, provider: provider.id, cached: false };
    } catch (err) {
      errors.push(`${provider.id}:${err.message}`);
    }
  }

  const code = offline ? 'offline' : (errors.length ? 'network' : 'unsupported');
  const msg = offline
    ? '当前没有网络，翻译需要联网。可以用「常用语」或键盘输入后重试。'
    : '翻译失败，请检查网络后重试。';
  const final = new TranslateError(msg, code);
  final.detail = errors.join(' | ');
  throw final;
}

/** 清空翻译缓存（设置里用）。 */
export function clearTranslationCache() {
  cache.clear();
}

export function cacheSize() {
  return cache.size;
}
