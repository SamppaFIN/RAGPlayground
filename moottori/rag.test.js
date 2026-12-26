// Aja: node --test moottori/rag.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase, splitText } from './rag.js';

// Leikkimalli: jokaisella aiheella on oma suuntansa.
const AIHEET = [/koira|musti/i, /rengas|renkaat/i, /mummo|isoäiti/i];
function malli(url = 'malli-1') {
  const luetut = [];
  const embed = async (tekstit) => tekstit.map((t) => {
    luetut.push(t);
    const v = [...AIHEET.map((a) => (a.test(t) ? 1 : 0)), 0.2], pituus = Math.hypot(...v);
    return v.map((x) => x / pituus);
  });
  return { luetut, engine: { model: { url }, embed } };
}
const LAUSEET = ['Musti syö seitsemältä.', 'Talvirenkaat ovat kellarissa.', 'Isoäiti on allerginen pähkinöille.'];

test('tietokanta löytää lauseen, jossa ei ole samoja sanoja', async () => {
  const { engine, luetut } = malli();
  const kanta = createDatabase(engine);
  assert.deepEqual(await kanta.ingest(LAUSEET), { added: 3, removed: 0, total: 3 });
  const osumat = await kanta.search('Milloin koira ruokitaan?');
  assert.equal(osumat[0].text, LAUSEET[0]);
  assert.deepEqual(osumat.map((o) => o.used), [true, false, false]);
  assert.equal(luetut[0], `title: none | text: ${LAUSEET[0]}`);
  assert.equal(luetut.at(-1), 'task: search result | query: Milloin koira ruokitaan?');
});

test('vain muuttunut lause lasketaan uudelleen ja poistettu lähtee', async () => {
  const { engine, luetut } = malli();
  const kanta = createDatabase(engine);
  await kanta.ingest(LAUSEET);
  luetut.length = 0;
  const uudet = [LAUSEET[0], 'Talvirenkaat ovat vajassa.'];
  assert.deepEqual(await kanta.compare(uudet), { stored: 3, missing: [uudet[1]], extra: [LAUSEET[1], LAUSEET[2]] });
  assert.deepEqual(await kanta.ingest(uudet), { added: 1, removed: 2, total: 2 });
  assert.deepEqual(luetut, [`title: none | text: ${uudet[1]}`]);
  assert.deepEqual((await kanta.rows()).map((r) => r.text), uudet);
});

test('keskeytynyt vienti jatkuu siitä, mihin se jäi', async () => {
  const { engine, luetut } = malli();
  const kanta = createDatabase(engine), pysayta = new AbortController();
  await assert.rejects(kanta.ingest(LAUSEET, { signal: pysayta.signal, onProgress: (i) => i === 1 && pysayta.abort() }));
  const tallessa = (await kanta.rows()).length;
  assert.ok(tallessa >= 1 && tallessa < 3);
  luetut.length = 0;
  await kanta.ingest(LAUSEET);
  assert.equal(luetut.length, 3 - tallessa);
});

test('liian kaukana olevaa lausetta ei anneta kielimallille', async () => {
  const kanta = createDatabase(malli().engine);
  assert.deepEqual(await kanta.search('Mitä vain?'), []);
  await kanta.ingest(LAUSEET);
  assert.ok((await kanta.search('Mikä on wifin salasana?')).every((o) => !o.used));
});

test('kelvottomia lukuja ei tallenneta', async () => {
  const kanta = createDatabase({ model: { url: 'x' }, embed: async () => [[NaN, 1]] });
  await assert.rejects(kanta.ingest(['A']), { code: 'device' });
  assert.deepEqual(await kanta.rows(), []);
});

test('teksti pilkotaan riveihin ja pitkät rivit virkkeisiin', () => {
  assert.deepEqual(splitText('# Otsikko\n\n- Yksi asia.\n* Toinen asia.\r\n'), ['Otsikko', 'Yksi asia.', 'Toinen asia.']);
  assert.deepEqual(splitText('Rivi jatkuu\nseuraavalla rivillä.\nUusi asia.'), ['Rivi jatkuu seuraavalla rivillä.', 'Uusi asia.']);
  assert.deepEqual(splitText('Juhla on 3. maaliskuuta kotona. Kakku haetaan aamulla.', 35), ['Juhla on 3. maaliskuuta kotona.', 'Kakku haetaan aamulla.']);
  const pitka = splitText(`${'sana '.repeat(100)}${'x'.repeat(90)}`, 40);
  assert.ok(pitka.every((p) => p.length <= 40));
  assert.equal(pitka.join('').replaceAll(' ', ''), 'sana'.repeat(100) + 'x'.repeat(90));
});
