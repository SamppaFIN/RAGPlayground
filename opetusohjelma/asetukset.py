"""Asetukset yhdessä paikassa. Muuta näitä, jos haluat kokeilla muita malleja."""
import os
from pathlib import Path

JUURI = Path(__file__).resolve().parent
DATA = Path(os.environ.get("OMA_TEKOALY_DATA", JUURI / "data"))
TIETOKANTA = DATA / "muisti.db"

# Ollama kuuntelee oletuksena tässä osoitteessa omalla koneellasi.
_osoite = os.environ.get("OLLAMA_HOST", "127.0.0.1:11434")
if "://" not in _osoite:
    _osoite = "http://" + _osoite
OLLAMA = _osoite.replace("0.0.0.0", "127.0.0.1").rstrip("/")

PORTTI = int(os.environ.get("OMA_TEKOALY_PORTTI", "8765"))

# Upotusmalli muuttaa lauseen vektoriksi. EmbeddingGemma on koulutettu niin, että
# kysymyksen ja muistiinpanon edessä on eri etuliite: se auttaa niitä löytämään toisensa.
UPOTUSMALLI = "embeddinggemma"
KYSYMYS_ALKU = "task: search result | query: "
LAUSE_ALKU = "title: none | text: "

# Sama pieni kielimalli kahdessa muodossa: Ollaman valmis versio käyttöön
# ja Hugging Facen alkuperäinen versio opetettavaksi. q8_0 = 8-bittinen, samoin kuin
# opetettu malli, jotta vertailu on reilu.
MALLIT = {
    "kevyt": {
        "nimi": "Qwen3 0.6B",
        "ollama": "qwen3:0.6b-q8_0",
        "hf": "Qwen/Qwen3-0.6B",
        "kuvaus": "Nopein opettaa. Riittää tavalliseen kannettavaan, mutta suomi on kankeaa.",
    },
    "perus": {
        "nimi": "Qwen3 1.7B",
        "ollama": "qwen3:1.7b-q8_0",
        "hf": "Qwen/Qwen3-1.7B",
        "kuvaus": "Parempaa suomea. Opettaminen vie enemmän muistia ja aikaa, eikä sitä ole vielä kokeiltu.",
    },
}
OLETUSMALLI = "kevyt"
OMA_MALLI = "oma-malli"          # tällä nimellä opetettu malli näkyy Ollamassa

HAE_MONTA = 3                    # montako lausetta mallille annetaan
VAHIN_SAMANKALTAISUUS = 0.20     # tätä kaukaisempia lauseita ei anneta lainkaan

# Muunnin, jolla opetettu malli tallennetaan Ollaman ymmärtämään GGUF-muotoon.
LLAMA_CPP_VERSIO = "b13665"
