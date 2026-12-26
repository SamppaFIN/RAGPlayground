/**
 * A small RAG database inside the browser.
 *
 * Ingesting turns every text into a list of numbers that tells its meaning, and keeps the text and
 * the numbers in IndexedDB. A search turns the question into numbers the same way and picks the
 * texts that are closest to it. "dog" finds "puppy", which createSearch() in kipina.js can not do.
 *
 *   const vectors = createEngine({ model: 'embeddinggemma' });
 *   await vectors.load();
 *   const database = createDatabase(vectors);
 *   await database.ingest(['The puppy eats at seven.']);
 *   const hits = await database.search('When is the dog fed?');
 */
import { KipinaError } from './kipina.js';

// EmbeddingGemma was trained with these: a question and its answer meet better when each is marked.
const AS_QUESTION = 'task: search result | query: ';
const AS_TEXT = 'title: none | text: ';

/**
 * Cuts a text into pieces for the database: one piece per line, and long lines between sentences.
 * Short pieces work best, because one piece should tell about one thing.
 */
export function splitText(text, max = 300) {
  const lines = text.replace(/\r\n?/g, '\n')
    .replace(/([^\n.!?:])\n(?=\p{Ll})/gu, '$1 ') // a line that was only wrapped goes on
    .split('\n').map((line) => line.replace(/^\s*(#+|[-*•>])\s+/, '').trim()).filter(Boolean);
  return lines.flatMap((line) => {
    if (line.length <= max) return [line];
    const pieces = [''];
    // "3. maaliskuuta" is not the end of a sentence. A sentence that is too long itself is cut between words.
    for (const sentence of line.split(/(?<=[^\d\s][.!?…])\s+/)) {
      for (const part of sentence.length <= max ? [sentence] : sentence.match(new RegExp(`\\S.{0,${max - 1}}(?=\\s|$)|\\S{${max}}`, 'gu'))) {
        const last = pieces[pieces.length - 1];
        if (last && last.length + part.length < max) pieces[pieces.length - 1] = `${last} ${part}`;
        else pieces.push(part.trim());
      }
    }
    return pieces.filter(Boolean);
  });
}

const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

async function openStore(name) {
  const opening = indexedDB.open(name, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore('texts', { keyPath: 'text' });
  const db = await done(opening);
  const texts = (mode) => db.transaction('texts', mode).objectStore('texts');
  return { all: () => done(texts('readonly').getAll()), put: (row) => done(texts('readwrite').put(row)), remove: (text) => done(texts('readwrite').delete(text)) };
}

/** When the browser keeps nothing (a private window, a test), the database lives as long as the page. */
function memoryStore() {
  const rows = new Map();
  return { all: async () => [...rows.values()], put: async (row) => { rows.set(row.text, row); }, remove: async (text) => { rows.delete(text); } };
}

/**
 * @param {ReturnType<import('./kipina.js').createEngine>} engine an engine whose model has vectors: true
 * @param {{name?: string}} options name separates the databases of one origin from each other
 */
export function createDatabase(engine, { name = 'kipina-rag' } = {}) {
  let store;
  const open = () => (store ??= openStore(name).catch(memoryStore));
  // Numbers from different models can not be compared, so each row remembers its model.
  const current = (row) => row?.model === engine.model.url;

  async function vectorOf(text) {
    const [numbers] = await engine.embed([text]);
    if (!numbers?.length || !numbers.every(Number.isFinite)) throw new KipinaError('The model gave no usable numbers.', 'device');
    return Float32Array.from(numbers);
  }

  return {
    /** Everything in the database: [{ text, vector }]. */
    async rows() { return (await (await open()).all()).filter(current); },

    /** How the database differs from these texts. Needs no model. */
    async compare(texts) {
      const stored = new Set((await this.rows()).map((row) => row.text)), wanted = new Set(texts);
      return { stored: stored.size, missing: [...wanted].filter((t) => !stored.has(t)), extra: [...stored].filter((t) => !wanted.has(t)) };
    },

    /**
     * Makes the database hold exactly these texts. Only new and changed texts are given to the
     * model, and each is saved at once, so an interrupted ingest goes on from where it was.
     */
    async ingest(texts, { onProgress = () => {}, signal } = {}) {
      const db = await open(), { missing, extra } = await this.compare(texts);
      for (const text of extra) await db.remove(text);
      for (const [i, text] of missing.entries()) {
        signal?.throwIfAborted();
        onProgress(i, missing.length);
        await db.put({ text, vector: await vectorOf(AS_TEXT + text), model: engine.model.url });
      }
      onProgress(missing.length, missing.length);
      return { added: missing.length, removed: extra.length, total: new Set(texts).size };
    },

    /**
     * The closest texts, best first. used tells which of them to give to the language model:
     * those above min that are nearly as close as the best one. A small model answers better
     * from one or two right texts than from three of which one is right.
     * @returns {Promise<Array<{text: string, score: number, used: boolean}>>}
     */
    async search(question, { count = 3, min = 0.37, gap = 0.1 } = {}) {
      const rows = await this.rows();
      if (!rows.length) return [];
      const wanted = await vectorOf(AS_QUESTION + question);
      const hits = rows.map(({ text, vector }) => ({ text, score: vector.reduce((sum, x, i) => sum + x * wanted[i], 0) }))
        .sort((a, b) => b.score - a.score).slice(0, count);
      return hits.map((hit) => ({ ...hit, used: hit.score >= min && hit.score >= hits[0].score - gap }));
    },
  };
}
