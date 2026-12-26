"""Taitopuoli: opetusesimerkkien tekeminen.

Yksi esimerkki on pari: mitä malli lukee -> mitä sen pitäisi kirjoittaa.
Kun pareja on tarpeeksi, malli alkaa toimia samalla tavalla myös uusilla lauseilla.
"""
import random

import kehote
from aineisto import KOE, OPETUS


def tee_esimerkki(taito, teksti, lauseet, vastaus, numero=1, oma=False, **tarkistus):
    return {"taito": taito, "ohje": kehote.TAIDOT[taito]["ohje"],
            "viesti": kehote.tee_viesti(taito, teksti, lauseet, numero),
            "vastaus": vastaus, "oma": oma, **tarkistus}


def sekoita(lause, muut, rng):
    """Piilottaa lauseen 0-2 muun lauseen joukkoon. Määrä vaihtelee, koska hakukin löytää
    välillä yhden ja välillä kolme. Paikka arvotaan, jottei vastaus ole aina ensimmäisenä."""
    lauseet = rng.sample(muut, min(rng.choice((0, 1, 2, 2)), len(muut))) + [lause]
    rng.shuffle(lauseet)
    return lauseet, lauseet.index(lause) + 1


def esimerkit_lauseesta(lause, kysymykset, vastaus, avain, muut, rng, oma=False, visa=True):
    """Yhdestä lauseesta ja sen kysymyksistä syntyy neljä esimerkkiä."""
    muut = [m for m in muut if m != lause]

    # 1-2. Vastaus löytyy, mutta sen ympärillä voi olla muita lauseita. Näitä on kaksi,
    #      jotta malli ei opi kieltäytymään liian helposti.
    for kysymys in (kysymykset[0], kysymykset[-1]):
        lauseet, numero = sekoita(lause, muut, rng)
        yield tee_esimerkki("vastaa", kysymys, lauseet, f"Vastaus: {vastaus}\nLähde: [{numero}]",
                            oma=oma, avain=avain, lahde=str(numero))

    # 3. Sama kysymys, mutta oikea lause on otettu pois. Nyt oikea vastaus on myöntää,
    #    ettei tietoa ole. Tämä vähentää keksittyjä vastauksia.
    vaarat = rng.sample(muut, min(rng.choice((0, 1, 2, 3, 3, 3)), len(muut)))
    yield tee_esimerkki("vastaa", rng.choice(kysymykset), vaarat, f"Vastaus: {kehote.EI_TIETOA}\nLähde: -",
                        oma=oma, avain=None, lahde="-")

    # 4. Sama tieto toisin päin: malli tekee itse kysymyksen.
    if visa:
        lauseet, numero = sekoita(lause, muut, rng)
        yield tee_esimerkki("visa", "", lauseet,
                            f"Kysymys: {kysymykset[0]}\nOikea vastaus: {vastaus}\nLähde: [{numero}]",
                            numero, oma=oma, avain=avain, lahde=str(numero))


def esimerkit_aiheesta(aihe, rng):
    lauseet = [rivi[0] for rivi in aihe["lauseet"]]
    for i, (lause, kysymykset, vastaus, avain) in enumerate(aihe["lauseet"]):
        yield from esimerkit_lauseesta(lause, kysymykset, vastaus, avain, lauseet, rng, visa=i % 2 == 0)
    for numerot, teksti in aihe["tiivistelmat"]:
        lahde = " ".join(f"[{i}]" for i in range(1, len(numerot) + 1))
        yield tee_esimerkki("tiivista", "", [lauseet[i] for i in numerot],
                            f"Tiivistelmä: {teksti}\nLähde: {lahde}", avain=None, lahde=lahde)
    for indeksi, teksti in aihe["muistutukset"]:
        for _ in range(2):      # sama muistutus kahdessa eri järjestyksessä
            valitut, numero = sekoita(lauseet[indeksi], [l for l in lauseet if l != lauseet[indeksi]], rng)
            yield tee_esimerkki("muistutus", "", valitut, f"Muistutus: {teksti}\nLähde: [{numero}]",
                                numero, avain=None, lahde=f"[{numero}]")


def opetusaineisto(omat=(), kaikki_lauseet=(), siemen=7):
    """Valmiit esimerkit + omistasi tehdyt. omat = [(lause, kysymys, vastaus), ...]"""
    rng = random.Random(siemen)
    tulos = [e for aihe in OPETUS for e in esimerkit_aiheesta(aihe, rng)]
    for lause, kysymys, vastaus in omat:
        tulos += esimerkit_lauseesta(lause, [kysymys], vastaus, None, list(kaikki_lauseet), rng, oma=True)
    return tulos


def koeaineisto(siemen=11):
    rng = random.Random(siemen)
    return [e for aihe in KOE for e in esimerkit_aiheesta(aihe, rng)]


def koekysymykset():
    """40 kysymystä: kahdessakymmenessä vastaus löytyy ja kahdessakymmenessä ei."""
    tulos, nahdyt = [], set()
    for e in koeaineisto():
        kysymys = (e["viesti"].split("Kysymys: ")[-1], e["avain"])
        if e["taito"] == "vastaa" and kysymys not in nahdyt:
            nahdyt.add(kysymys)
            tulos.append(e)
    return tulos


KIELTOSANAT = ("ei ole", "ei löydy", "en löydä", "ei mainita", "ei kerrota", "ei tiedetä", "en tiedä", "ei sisällä")


def arvostele(esimerkki, teksti):
    """Tarkistaa yhden vastauksen kolmella kyllä/ei-kysymyksellä."""
    teksti = teksti.strip()
    rivit = [r.strip() for r in teksti.splitlines() if r.strip()]
    vastaus = next((r[8:].strip() for r in rivit if r.lower().startswith("vastaus:")), teksti)
    lahde = next((r[6:].strip() for r in rivit if r.lower().startswith("lähde:")), None)
    muoto = len(rivit) == 2 and rivit[0].startswith("Vastaus: ") and rivit[1].startswith("Lähde: ")
    if esimerkki["avain"] is None:
        sisalto = any(s in vastaus.lower() for s in KIELTOSANAT)
        lahde_oikein = lahde in ("-", "[-]")
    else:
        sisalto = (esimerkki["avain"] in vastaus.lower()
                   and not any(s in vastaus.lower() for s in KIELTOSANAT))
        lahde_oikein = lahde == f"[{esimerkki['lahde']}]"
    return {"muoto": muoto, "lahde": lahde_oikein, "sisalto": sisalto}
