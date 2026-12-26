# Oma tekoäly

Opetusohjelma, jossa rakennat pienen tekoälyn omista lauseistasi. Ohjelma toimii selaimessa mutta kokonaan omalla koneellasi, ja jokainen vaihe selittää, mitä siinä tapahtuu.

- **Tieto (RAG):** kirjoitat lauseita, ne muutetaan vektoreiksi ja oikeat haetaan mallin luettavaksi.
- **Taito (hienosäätö):** opetat pienelle mallille esimerkeillä, mitä lauseilla tehdään: vastataan ja merkitään lähde, myönnetään ettei tietoa ole, tiivistetään, tehdään visakysymys tai kirjoitetaan muistutus.
- **Yhdessä:** opetettu malli viedään Ollamaan, ja koe näyttää, auttoiko opetus.

## Käynnistys

1. Asenna [Ollama](https://ollama.com/download) ja avaa se.
2. Asenna [Python 3.11 tai uudempi](https://www.python.org/downloads/).
3. Käynnistä ohjelma:
   - Windows: kaksoisnapsauta `kaynnista.bat`
   - Mac ja Linux: `sh kaynnista.sh`

Selain avautuu osoitteeseen `http://127.0.0.1:8765`. Ohjelma lataa mallit ja opetuspaketit napeista, kun niitä tarvitaan.

## Mitä kone tarvitsee

Nämä on mitattu Qwen3 0.6B -mallilla Linux-koneessa, jossa on neljä ydintä eikä näytönohjainta:

- **Muisti:** opetus käytti enimmillään 7–8 Gt, joten koneessa kannattaa olla 16 Gt.
- **Levytila:** varaa 10 Gt. Opetuspaketit vievät noin 6 Gt ja mallit loput.
- **Aika:** opetuskierros kesti noin 6 minuuttia, ja oletuksena kierroksia on kolme.

Windowsia, Macia, näytönohjainta ja Qwen3 1.7B -mallin opettamista ei ole vielä kokeiltu.

Näytönohjain (NVIDIA tai Applen M-sarja) nopeuttaa opetusta paljon, mutta se ei ole pakollinen.

## Mitä opetus muutti

Qwen3 0.6B vastasi samoihin 40 kysymykseen ennen opetusta ja sen jälkeen. Vastaus on täysin oikein, kun sisältö, lähde ja muoto ovat kaikki oikein.

| Täysin oikein | Ennen | 2 kierrosta | 3 kierrosta |
| --- | --- | --- | --- |
| Aiheet, joilla asetuksia haettiin | 11/20 | 18/20 | 19/20 |
| Täysin uudet aiheet | 9/20 | 14/20 | 15/20 |

Kahden ja kolmen kierroksen ero on niin pieni, että se voi olla sattumaa. Opetettukin malli tekee virheitä: joskus se vastaa asian vierestä, vaikka tietoa ei ole, ja joskus se ei huomaa oikeaa lausetta.

## Tiedostot

| Tiedosto | Mitä siinä on |
| --- | --- |
| `rag.py` | Tietokanta, vektorit ja haku |
| `kehote.py` | Mallin saama teksti ja neljä taitoa |
| `aineisto.py` | Valmiit opetusesimerkit |
| `esimerkit.py` | Esimerkkien rakentaminen ja vastausten tarkistus |
| `hienosaato.py` | LoRA-opetus |
| `vie_ollamaan.py` | Sulautus, GGUF-muunnos ja vienti Ollamaan |
| `asetukset.py` | Mallien nimet ja rajat |
| `palvelin.py`, `web/` | Selainkäyttöliittymä |

Lauseesi ja opetettu malli ovat kansiossa `data`. Kun poistat sen, aloitat alusta.

## Oman taidon lisääminen

Lisää taidon ohje `kehote.py`-tiedoston kohtaan `TAIDOT` ja noin kymmenen esimerkkiä `aineisto.py`-tiedostoon. Rakenna niistä opetusparit funktiossa `esimerkit_aiheesta` (`esimerkit.py`) ja opeta malli uudelleen.

## Testit

    python -m unittest testit.testaa
