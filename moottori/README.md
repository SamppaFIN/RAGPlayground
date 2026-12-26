# Kipinä: kielimalli selaimen sisällä

`kipina.js` ajaa pienen kielimallin pelaajan omassa selaimessa. Palvelinta, avainta tai viestikohtaista maksua ei ole, eikä pelaajan teksti lähde laitteelta.

Malli ladataan kerran (397 Mt) ja jää selaimen muistiin. Saman osoitteen sivut jakavat sen, joten `samppafin.github.io`-osoitteessa yksi lataus riittää kaikkiin peleihin.

## Käyttö pelissä

```js
const { createEngine, createNpc } = await import('https://samppafin.github.io/RAGPlayground/moottori/kipina.js');

const engine = createEngine();
if (!(await engine.downloaded())) { /* kerro latauksen koko ja kysy lupa */ }
await engine.load({ onProgress: (osuus) => { palkki.value = osuus; } });

const isanta = createNpc(engine, {
  persona: 'You are the innkeeper of a small mountain town.',
  docs: () => mitaIsantaTietaaJuuriNyt(),       // näistä haetaan kysymykseen sopivat
  example: { facts: 'The well has dried up.', line: 'Is there water?', reply: 'Not from our well, friend.' },
  unknown: ['I have not heard about that.'],    // kun mikään tieto ei sovi, mallilta ei kysytä
});
const { text, facts } = await isanta.say('Any news?', { onText: (t) => { ruutu.textContent = t; } });
```

| Kutsu | Mitä se tekee |
| --- | --- |
| `engine.downloaded()` | Onko malli jo tällä laitteella |
| `engine.load({ onProgress, signal })` | Lataa tarvittaessa ja käynnistää |
| `engine.loadFile(tiedosto)` | Käynnistää pelaajan valitseman GGUF-mallin |
| `engine.chat({ system, user, messages, maxTokens, temperature, schema, signal, onText })` | Yksi vastaus. `schema` pakottaa vastauksen JSON-muotoon |
| `engine.embed(tekstit)` | Tekstien merkitys lukuina. Vaatii mallin `createEngine({ model: 'embeddinggemma' })`, 278 Mt |
| `engine.stop()`, `engine.remove()` | Vapauttaa muistin, poistaa ladatun mallin |
| `createSearch(tekstit)` | Haku ilman mallia. Vertaa kirjaimia, ei merkityksiä |
| `createDatabase(engine)` | RAG-tietokanta, ks. alla |
| `createNpc(engine, asetukset)` | Hahmo, joka vastaa pelin tietojen pohjalta |

Testit: `node --test moottori/kipina.test.js moottori/rag.test.js`

## RAG-tietokanta selaimessa

`rag.js` tallentaa tekstit ja niiden merkityksen lukuina selaimen omaan tietokantaan (IndexedDB) ja hakee sieltä kysymykseen sopivat. "Koira" löytää lauseen "Musti syö aamulla seitsemältä".

```js
import { createDatabase, splitText } from './rag.js';

const merkitys = createEngine({ model: 'embeddinggemma' });   // 278 Mt, ladataan kerran
await merkitys.load();
const kanta = createDatabase(merkitys, { name: 'oma-sovellus' });
await kanta.ingest(splitText(teksti), { onProgress: (n, kaikki) => {} });
const lauseet = (await kanta.search('Milloin koira ruokitaan?')).filter((osuma) => osuma.used);
```

- `ingest` pitää tietokannan samana kuin annettu lista. Vain uudet ja muuttuneet tekstit lasketaan, ja keskeytynyt vienti jatkuu siitä, mihin se jäi.
- `search` palauttaa kolme lähintä. `used` kertoo, mitkä kannattaa antaa kielimallille. Jos yksikään ei kelpaa, älä kysy mallilta.

Kokeiltu 28 suomenkielisellä kysymyksellä, kun tietokannassa oli 28 lausetta: oikea lause oli ensimmäisenä 24 kertaa ja kolmen parhaan joukossa 26 kertaa. Kun Qwen3 0.6B sai vain `used`-lauseet, se vastasi oikein 22 kysymykseen. Kolmella lauseella oikein meni 20. Kahdeksasta kysymyksestä, joihin ei ollut vastausta, malli myönsi tiedon puuttuvan vain neljässä, kun `min`-raja ei ollut käytössä. Rajat (`min`, `gap`) valittiin näillä samoilla kysymyksillä, joten uusilla teksteillä tulos voi olla heikompi.

## Säännöt, joita pelit noudattavat

1. **Peli toimii ilman mallia.** Mitään ei ladata ennen kuin pelaaja pyytää, ja latauksen koko kerrotaan ensin.
2. **Malli puhuu, peli päättää.** Vastaus ei koskaan muuta kultaa, esineitä tai sääntöjä.
3. **Peli antaa tiedot ja näyttää ne.** Pieni malli voi vääristää tietoa, joten `facts` näytetään vastauksen alla.
4. **Vastaus näytetään tekstinä** (`textContent`), ei HTML:nä.

## Mihin 0,6 miljardin luvun malli pystyy

Kokeiltu 26.12.2026 kolmessa sovelluksessa:

| Tehtävä | Tulos |
| --- | --- |
| Kertoo annetut tiedot tarinana englanniksi (Eldritch, kronikka) | Hyvä. Kaikki luvut oikein kolmessa kokeessa |
| Vastaa kysymykseen annetuista tiedoista englanniksi (Rogue Reborn, majatalo) | Käyttökelpoinen. Sekoittaa välillä yksityiskohtia |
| Keskustelee suomeksi (Terapia AI) | Ei kelpaa. Suomi on virheellistä ja vastaukset ohi aiheen |

Opittua:

- Yksi esimerkki riittää. Kun esimerkkejä oli useita, niiden lauseita valui vastauksiin.
- Aiempi keskustelu sekoittaa. Jokainen kysymys kannattaa kysyä erikseen.
- Kun tietoa ei löydy, älä kysy mallilta. Se keksii.
- Isompi ei aina ole parempi: Qwen3.5 0.8B keksi lukuja samoissa tehtävissä, joten se jäi pois.

## Mitä laitteelta vaaditaan

Näytönohjain nopeuttaa vastauksia, jos selain tukee WebGPU:ta. Ilman sitä malli käyttää GitHub Pagesissa yhtä prosessorin ydintä. Testikoneella (4 ydintä, ei näytönohjainta) majatalon vastaus kesti noin 8–13 sekuntia. Safari käyttää omaa, hitaampaa versiota (`wllama-compat.wasm`).

Sivun sisältöturvasäännöt (CSP) tarvitsevat nämä: `script-src 'wasm-unsafe-eval'`, `worker-src blob:` ja `connect-src https://huggingface.co https://*.hf.co`.

## Lisenssit

`wllama/` on [wllama](https://github.com/ngxson/wllama) 4.1.0 (MIT, ks. `wllama/LICENCE`). Kielimalli on Qwen3 0.6B (Apache 2.0) ja vektorimalli EmbeddingGemma 300M ([Gemma-lisenssi](https://ai.google.dev/gemma/terms)). Mallit eivät ole tässä repossa, vaan selain hakee ne Hugging Facesta.
