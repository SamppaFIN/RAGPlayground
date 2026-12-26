# RAG-leikkikenttä

Kolme tapaa tutustua siihen, miten pieni tekoäly saadaan vastaamaan omien tekstien pohjalta.

| | Mitä se on | Missä se toimii |
| --- | --- | --- |
| [`index.html`](index.html) | [Leikkikenttä](https://samppafin.github.io/RAGPlayground/): vie lauseet tietokantaan ja kysy niistä | Selaimessa, ilman asennusta |
| [`opetusohjelma/`](opetusohjelma/) | Yhdeksän vaihetta omasta tietokannasta itse opetettuun malliin | Omalla koneella, Ollaman kanssa |
| [`moottori/`](moottori/) | Kielimalli ja RAG-tietokanta selaimessa, yhteinen kaikille peleille | Minkä tahansa verkkosivun osana |

Kaikki kolme käyttävät GGUF-malleja. Opetusohjelmassa itse opetetun mallin voi siis avata myös leikkikentällä napista **Avaa oma GGUF-malli**. Tiedosto on `opetusohjelma/data/oma-malli.gguf`.

## Leikkikentän kokeileminen omalla koneella

    python3 -m http.server 8080

Avaa sitten `http://localhost:8080`. GitHub Pages julkaisee `main`-haaran muutokset itsestään.
