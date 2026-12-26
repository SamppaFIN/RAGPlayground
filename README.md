# RAG-leikkikenttä

Kolme tapaa tutustua siihen, miten pieni tekoäly saadaan vastaamaan omien tekstien pohjalta.

| | Mitä se on | Missä se toimii |
| --- | --- | --- |
| [`index.html`](index.html) | Leikkikenttä: kirjoita lauseita ja kysy niistä | Selaimessa, ilman asennusta |
| [`opetusohjelma/`](opetusohjelma/) | Yhdeksän vaihetta omasta tietokannasta itse opetettuun malliin | Omalla koneella, Ollaman kanssa |
| [`moottori/`](moottori/) | Pelien yhteinen kielimallimoottori | Minkä tahansa verkkosivun osana |

Kaikki kolme käyttävät GGUF-malleja. Opetusohjelmassa itse opetetun mallin voi siis avata myös leikkikentällä napista **Avaa oma GGUF-malli**. Tiedosto on `opetusohjelma/data/oma-malli.gguf`.

## Leikkikentän kokeileminen omalla koneella

    python3 -m http.server 8080

Avaa sitten `http://localhost:8080`. GitHub Pagesissa sivu toimii sellaisenaan, kun Pages on otettu käyttöön haaralle `main`.
