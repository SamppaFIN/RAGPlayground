/**
 * Kipinä: a small language model that runs inside the browser tab.
 *
 * No server, no API key, no per-message cost, and nothing the player writes leaves the device.
 * The model file is downloaded once from Hugging Face and kept in the browser. All pages of one
 * origin share it, so on GitHub Pages one download serves every game of the same account.
 *
 *   import { createEngine, createNpc } from './kipina.js';
 *   const engine = createEngine();
 *   await engine.load({ onProgress: (p) => bar.value = p });
 *   const text = await engine.chat({ system: 'You are an innkeeper.', user: 'Any news?' });
 *
 * Runs GGUF files, the format Ollama uses, with wllama (llama.cpp compiled to WebAssembly).
 * It uses the graphics card through WebGPU when there is one, and the processor when there is not.
 */

const HF = 'https://huggingface.co';

// A fixed revision: the file behind the name can not change under the games.
export const MODELS = {
  'qwen3-0.6b': {
    label: 'Qwen3 0.6B', megabytes: 397, license: 'Apache 2.0',
    url: `${HF}/unsloth/Qwen3-0.6B-GGUF/resolve/50968a4468ef4233ed78cd7c3de230dd1d61a56b/Qwen3-0.6B-Q4_K_M.gguf`,
  },
  // Writes nothing: turns a text into numbers that tell its meaning. Use it with embed().
  'embeddinggemma': {
    label: 'EmbeddingGemma 300M', megabytes: 278, license: 'Gemma', vectors: true,
    url: `${HF}/ggml-org/embeddinggemma-300M-qat-q4_0-GGUF/resolve/8dd0ca2a66a8f14470acb0e2a71f801afbc5fb73/embeddinggemma-300M-qat-Q4_0.gguf`,
  },
};
export const DEFAULT_MODEL = 'qwen3-0.6b';

export class KipinaError extends Error {
  constructor(message, code) { super(message); this.name = 'KipinaError'; this.code = code; }
}

const aborted = () => new DOMException('Aborted', 'AbortError');
/** Models may think aloud between these tags. That is never part of the answer. */
const withoutThinking = (text) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart();

/** @param {{model?: string, contextSize?: number}} options */
export function createEngine({ model = DEFAULT_MODEL, contextSize = 4096 } = {}) {
  let wllama = null;      // the runtime, created when the player first wants it
  let loading = null;     // one shared promise: two callers do not load twice
  let queue = Promise.resolve();
  let state = 'off';
  const listeners = new Set();
  const spec = MODELS[model];
  if (!spec) throw new KipinaError(`Unknown model: ${model}`, 'model');

  const setState = (next) => { state = next; for (const fn of listeners) fn(next); };

  async function runtime() {
    if (wllama) return wllama;
    const { Wllama, LoggerWithoutDebug } = await import('./wllama/index.min.js');
    const file = (name) => new URL(`./wllama/${name}`, import.meta.url).href;
    wllama = new Wllama({ default: file('wllama.wasm') }, { logger: LoggerWithoutDebug, suppressNativeLog: true, allowOffline: true });
    wllama.setCompat({ wasm: file('wllama-compat.wasm') }); // Safari; without this it would come from a CDN
    return wllama;
  }

  async function start(open) {
    if (state === 'ready') return;
    loading ??= (async () => {
      setState('loading');
      try {
        await open(await runtime(), spec.vectors ? { n_ctx: 512, embeddings: true, pooling_type: 'mean' } : { n_ctx: contextSize });
        setState('ready');
      } catch (cause) {
        await wllama?.exit().catch(() => {});
        wllama = null;
        setState('off');
        if (cause.name === 'AbortError' || cause.name === 'WllamaAbortError') throw aborted();
        // A plain TypeError is a lost connection. The model host can also refuse, for example when it is busy (HTTP 429).
        const network = cause.type === 'download_error' || cause instanceof TypeError || /failed to fetch|HTTP \d{3}/i.test(cause.message);
        throw Object.assign(new KipinaError(network ? 'The model could not be downloaded.' : 'This device could not start the model.', network ? 'network' : 'device'), { cause });
      } finally { loading = null; }
    })();
    return loading;
  }

  return {
    model: { id: model, ...spec },
    get state() { return state; },
    /** Calls fn with 'off', 'loading' or 'ready' whenever it changes. */
    onState(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    /** Is the model already on this device? */
    async downloaded() {
      const models = await (await runtime()).modelManager.getModels();
      return models.some((m) => m.url === spec.url);
    },

    /** Downloads the model (once) and starts it. onProgress gets 0..1. */
    load({ onProgress = () => {}, signal } = {}) {
      return start((w, options) => w.loadModelFromUrl(spec.url, {
        ...options, signal, progressCallback: ({ loaded, total }) => onProgress(total ? loaded / total : 0),
      }));
    },

    /** Starts a GGUF file the player picked, for example a model they have trained themselves. */
    loadFile(file) { return start((w, options) => w.loadModel([file], options)); },

    /**
     * One answer. onText gets the whole text so far. Calls wait for their turn.
     * @returns {Promise<string>}
     */
    chat({ system, user, messages = [], maxTokens = 160, temperature = 0.7, schema, signal, onText = () => {} }) {
      const run = queue.then(async () => {
        if (state !== 'ready') throw new KipinaError('The model is not running.', 'off');
        if (signal?.aborted) throw aborted();
        let raw = '';
        try {
          const stream = await wllama.createChatCompletion({
            messages: [...(system ? [{ role: 'system', content: system }] : []), ...messages, ...(user ? [{ role: 'user', content: user }] : [])],
            stream: true, max_tokens: maxTokens, temperature, top_p: 0.9, top_k: 40, abortSignal: signal,
            chat_template_kwargs: { enable_thinking: false },
            ...(schema && { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema, strict: true } } }),
          });
          for await (const chunk of stream) {
            raw += chunk.choices[0]?.delta?.content ?? '';
            onText(withoutThinking(raw));
          }
        } catch (cause) {
          if (signal?.aborted) throw aborted();
          throw Object.assign(new KipinaError('The model stopped in the middle of its answer.', 'inference'), { cause });
        }
        if (signal?.aborted) throw aborted();
        return withoutThinking(raw).trim();
      });
      queue = run.catch(() => {});
      return run;
    },

    /**
     * The meaning of each text as a list of numbers, for a model with vectors: true.
     * All vectors have length 1, so the closeness of two texts is the sum of a[i] * b[i].
     * One text can be about 500 tokens long, which is a long paragraph.
     * @param {string[]} texts
     * @returns {Promise<number[][]>}
     */
    embed(texts) {
      const run = queue.then(async () => {
        if (state !== 'ready') throw new KipinaError('The model is not running.', 'off');
        const vectors = [];
        for (const input of texts) vectors.push((await wllama.createEmbedding({ input })).data[0].embedding);
        return vectors;
      });
      queue = run.catch(() => {});
      return run;
    },

    /** Frees the memory. The downloaded file stays. */
    async stop() { await queue; await wllama?.exit(); wllama = null; setState('off'); },

    /** Removes the downloaded file from this device. */
    async remove() {
      await this.stop();
      for (const m of await (await runtime()).modelManager.getModels({ includeInvalid: true })) if (m.url === spec.url) await m.remove();
    },
  };
}

/* ---------- Retrieval: which of these texts belong to the question? ---------- */

// Words that say nothing about the topic, in English and Finnish.
const FILLERS = new Set(`a about am an and any are as at be been but by can could did do does for from had has have he her here him his how i if in into is it
its just know me my no not of on or our she should so some tell than that the their them then there these they this to up us was we were what when where which
who whom whose why will with would you your
ei en eikö että he hän ja jo jos joka jotka kai kanssa kerro koska kuin kuka ketä kenen kun kuinka me mihin mikä miksi millainen milloin minä minne missä mistä mitä mitkä miten moni montako
mutta myös ne niin nyt oli olla olen olet on onko ovat paljonko saa se sen sinä siellä sitä tai tämä te tuo voi voiko vain`.split(/\s+/));

const wordsOf = (text) => [...new Set(text.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [])];
const pieces = (word) => { const w = ` ${word} `, out = []; for (let i = 0; i + 3 <= w.length; i++) out.push(w.slice(i, i + 3)); return out; };

/** 0..1: how alike two words are by their three-letter pieces. Inflected forms still meet: "talvirenkaat" and "talvirenkaiden". */
function alike(a, b) {
  if (a.word === b.word) return 1;
  const [short, long] = a.word.length < b.word.length ? [a.word, b.word] : [b.word, a.word];
  if (short.length < 4) return 0;
  // In short words one letter changes everything: "work" is not "word", but it is in "works".
  if (short.length === 4) return long.startsWith(short) ? 0.8 : 0;
  const shared = a.pieces.filter((p) => b.pieces.includes(p)).length;
  const share = (2 * shared) / (a.pieces.length + b.pieces.length);
  // Inflection changes the end of a word, so a weaker likeness counts only when the beginnings agree:
  // "isoäiti" is in "isoäidille", but "potion" is not in "direction".
  return share >= 0.6 || (share >= 0.4 && a.pieces[0] === b.pieces[0]) ? (1 + share) / 2 : 0;
}

/**
 * A small text search with no model of its own. It matches letters, not meanings:
 * "dog" does not find "puppy". Words that are rare in the texts weigh more.
 * @param {Array<string|{text: string}>} docs
 * @returns {(query: string, count?: number, min?: number) => Array<{doc: any, score: number}>}
 */
export function createSearch(docs) {
  const prepare = (text) => wordsOf(text).filter((w) => !FILLERS.has(w)).map((word) => ({ word, pieces: pieces(word) }));
  const entries = docs.map((doc) => ({ doc, words: prepare(typeof doc === 'string' ? doc : doc.text) }));
  return (query, count = 3, min = 0.3) => {
    const wanted = prepare(query).map((w) => {
      const best = entries.map((e) => Math.max(0, ...e.words.map((d) => alike(w, d))));
      const found = best.filter(Boolean).length;
      // A word that is in no text at all still lowers the score, but only by half of its weight.
      return { best, weight: Math.log(1 + entries.length / (1 + found)) * (found ? 1 : 0.5) };
    });
    const all = wanted.reduce((sum, w) => sum + w.weight, 0) || 1;
    const hits = entries.map(({ doc }, i) => ({ doc, score: wanted.reduce((sum, w) => sum + w.weight * w.best[i], 0) / all }))
      .filter((hit) => hit.score >= min).sort((a, b) => b.score - a.score).slice(0, count);
    return hits.filter((hit) => hit.score >= 0.6 * hits[0].score); // a weak runner-up only confuses a small model
  };
}

/* ---------- A character the player can talk to ---------- */

/**
 * The model gives the voice, the game gives the facts. Every question is answered from the two
 * texts that fit it best, and from nothing else: a small model mixes in whatever else it sees.
 * When no text fits, the model is not asked at all, and the character says one of the lines in
 * unknown. Otherwise it would make something up.
 *
 * Show the returned facts to the player as well: the model may twist them, the game never does.
 * Never let the answer change the rules of the game. It is talk, not commands.
 *
 * @param {ReturnType<typeof createEngine>} engine
 * @param {object} options
 * @param {string} options.persona who is speaking
 * @param {() => Array<string|{text: string}>} options.docs what the character knows right now
 * @param {{facts: string, line: string, reply: string}} options.example one example sets the tone; two or more start to leak into the answers
 * @param {string[]} options.unknown what the character says when it knows nothing about the topic
 */
export function createNpc(engine, { persona, docs, example, unknown, maxTokens = 90, temperature = 0.6 }) {
  const system = `${persona} Somebody asks you something, and you tell the given facts in your own voice. One to three short sentences. Use only the given facts and invent no names, places or numbers.\n\n`
    + `Example facts: ${example.facts}\nExample question: ${example.line}\nExample answer: ${example.reply}`;
  // Now and then a small model recites the example instead of answering.
  const recited = example.reply.split(/[.,!?]/).map((part) => part.trim()).filter((part) => part.length > 14);
  let turn = 0;
  return {
    async say(line, { onText = () => {}, signal } = {}) {
      const facts = createSearch(docs())(line, 2).map(({ doc }) => (typeof doc === 'string' ? doc : doc.text));
      if (!facts.length) {
        const text = unknown[turn++ % unknown.length];
        onText(text);
        return { text, facts };
      }
      const clean = (text) => text.replaceAll(line, '').trim(); // it likes to repeat the question
      const text = await engine.chat({ system, user: `Facts: ${facts.join(' ')}\nQuestion: ${line}`, maxTokens, temperature, signal, onText: (t) => onText(clean(t)) });
      const usable = clean(text) && !recited.some((part) => text.includes(part));
      return { text: usable ? clean(text) : facts[0], facts };
    },
  };
}
