"""Pieni asiakas Ollamalle. Ollama on tavallinen verkkopalvelin omalla koneellasi:
sille lähetetään JSON-pyyntö ja se vastaa JSON-riveillä."""
import hashlib
import http.client
import json
import urllib.error
import urllib.request
from urllib.parse import urlparse

from asetukset import OLLAMA


class OllamaVirhe(Exception):
    pass


def pyynto(polku, runko=None, aikaraja=600):
    """Lähettää pyynnön ja palauttaa vastauksen JSON-rivit yksi kerrallaan."""
    data = None if runko is None else json.dumps(runko).encode()
    req = urllib.request.Request(OLLAMA + polku, data, {"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=aikaraja) as vastaus:
            for rivi in vastaus:
                if rivi.strip():
                    tulos = json.loads(rivi)
                    if tulos.get("error"):
                        raise OllamaVirhe(tulos["error"])
                    yield tulos
    except urllib.error.HTTPError as e:
        teksti = e.read().decode(errors="replace")
        try:
            teksti = json.loads(teksti)["error"]
        except (ValueError, KeyError, TypeError):
            pass
        raise OllamaVirhe(f"Ollama vastasi virheellä {e.code}: {teksti}") from None
    except (urllib.error.URLError, ConnectionError, TimeoutError) as e:
        raise OllamaVirhe(f"Ollamaan ei saada yhteyttä osoitteessa {OLLAMA} ({e}).") from None


def tila():
    """Onko Ollama käynnissä, ja mitkä mallit siinä on?"""
    try:
        versio = next(pyynto("/api/version", aikaraja=3))["version"]
        mallit = next(pyynto("/api/tags", aikaraja=5)).get("models") or []
    except (OllamaVirhe, StopIteration):
        return {"kaynnissa": False, "versio": None, "mallit": []}
    return {"kaynnissa": True, "versio": versio, "mallit": [m["name"] for m in mallit]}


def on_asennettu(nimi, mallit):
    return nimi in mallit or f"{nimi}:latest" in mallit


def lataa(nimi):
    """Lataa mallin Ollaman kirjastosta. Antaa edistymisen sitä mukaa."""
    yield from pyynto("/api/pull", {"model": nimi}, aikaraja=3600)


def upota(malli, tekstit):
    """Muuttaa tekstit vektoreiksi."""
    return next(pyynto("/api/embed", {"model": malli, "input": tekstit}))["embeddings"]


def tuota(malli, kehote, lampotila=0.0, enintaan=220):
    """Antaa mallille valmiin kehotteen ja palauttaa tekstin pala kerrallaan.

    raw=True tarkoittaa, ettei Ollama lisää kehotteeseen mitään. Malli saa
    täsmälleen sen tekstin, jonka näet ohjelman ruudulla.
    """
    yield from pyynto("/api/generate", {
        "model": malli, "prompt": kehote, "raw": True, "stream": True,
        "options": {"temperature": lampotila, "seed": 1, "num_predict": enintaan,
                    "num_ctx": 2048, "stop": ["<|im_end|>", "<|im_start|>", "<|endoftext|>"]},
    })


def luo_gguf(nimi, tiedosto, malline, parametrit):
    """Vie GGUF-tiedoston Ollamaan. Tekee saman kuin komento `ollama create`."""
    tiiviste = hashlib.sha256()
    with open(tiedosto, "rb") as f:
        while pala := f.read(1 << 22):
            tiiviste.update(pala)
    tunnus = "sha256:" + tiiviste.hexdigest()

    osoite = urlparse(OLLAMA)
    luokka = http.client.HTTPSConnection if osoite.scheme == "https" else http.client.HTTPConnection
    yhteys = luokka(osoite.hostname, osoite.port, timeout=1800)
    yhteys.request("HEAD", f"/api/blobs/{tunnus}")
    vastaus = yhteys.getresponse()
    vastaus.read()
    if vastaus.status != 200:
        with open(tiedosto, "rb") as f:
            yhteys.request("POST", f"/api/blobs/{tunnus}", body=f,
                           headers={"Content-Length": str(tiedosto.stat().st_size)})
            vastaus = yhteys.getresponse()
            teksti = vastaus.read().decode(errors="replace")
        if vastaus.status not in (200, 201):
            raise OllamaVirhe(f"Tiedoston siirto Ollamaan epäonnistui ({vastaus.status}): {teksti}")
    yhteys.close()
    yield from pyynto("/api/create", {
        "model": nimi, "files": {tiedosto.name: tunnus},
        "template": malline, "parameters": parametrit,
    }, aikaraja=1800)
