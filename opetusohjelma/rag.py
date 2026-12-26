"""RAG:n tietopuoli: lauseet tallennetaan, muutetaan vektoreiksi ja haetaan merkityksen mukaan."""
import array
import math
import re
import sqlite3

import ollama
from asetukset import (DATA, HAE_MONTA, KYSYMYS_ALKU, LAUSE_ALKU, TIETOKANTA, UPOTUSMALLI,
                       VAHIN_SAMANKALTAISUUS)

TAULUT = """
CREATE TABLE IF NOT EXISTS lauseet (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teksti TEXT NOT NULL UNIQUE,
  vektori BLOB,               -- lauseen merkitys lukuina
  upotusmalli TEXT            -- millä mallilla vektori tehtiin
);
CREATE TABLE IF NOT EXISTS esimerkit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lause_id INTEGER NOT NULL REFERENCES lauseet(id) ON DELETE CASCADE,
  kysymys TEXT NOT NULL,
  vastaus TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asetukset (avain TEXT PRIMARY KEY, arvo TEXT);
"""


def avaa():
    DATA.mkdir(parents=True, exist_ok=True)
    kanta = sqlite3.connect(TIETOKANTA)
    kanta.row_factory = sqlite3.Row
    kanta.execute("PRAGMA foreign_keys = ON")
    kanta.executescript(TAULUT)
    return kanta


def tallenna_lause(kanta, teksti):
    """Vaihe 1: lause tietokantaan sellaisenaan. Vektoria ei vielä ole."""
    teksti = " ".join(teksti.split())
    if not teksti:
        return False
    with kanta:
        lisays = kanta.execute("INSERT OR IGNORE INTO lauseet (teksti) VALUES (?)", (teksti,))
    return lisays.rowcount > 0


def muuta_vektoreiksi(kanta):
    """Vaihe 2: lauseille, joilta vektori puuttuu, pyydetään se upotusmallilta."""
    puuttuvat = kanta.execute(
        "SELECT id, teksti FROM lauseet WHERE vektori IS NULL OR upotusmalli IS NOT ?", (UPOTUSMALLI,)
    ).fetchall()
    for alku in range(0, len(puuttuvat), 32):
        era = puuttuvat[alku:alku + 32]
        vektorit = ollama.upota(UPOTUSMALLI, [LAUSE_ALKU + r["teksti"] for r in era])
        with kanta:
            for rivi, vektori in zip(era, vektorit):
                kanta.execute("UPDATE lauseet SET vektori = ?, upotusmalli = ? WHERE id = ?",
                              (array.array("f", vektori).tobytes(), UPOTUSMALLI, rivi["id"]))
    return len(puuttuvat)


def samankaltaisuus(a, b):
    """Kosinisamankaltaisuus: 1 = sama suunta eli sama merkitys, 0 = ei yhteistä."""
    pistetulo = sum(x * y for x, y in zip(a, b))
    return pistetulo / (math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b)) or 1)


def sanaosuma(kysymys, lause):
    """Vertailuksi tavallinen sanahaku: montako kysymyksen sanaa on lauseessa täsmälleen samassa muodossa."""
    sanat = {s for s in re.findall(r"\w+", kysymys.lower()) if len(s) > 2}
    return len(sanat & set(re.findall(r"\w+", lause.lower()))) / (len(sanat) or 1)


def lue_vektori(tavut):
    vektori = array.array("f")
    vektori.frombytes(tavut)
    return vektori


def hae(kanta, kysymys, monta=HAE_MONTA, vahintaan=VAHIN_SAMANKALTAISUUS):
    """Vaihe 3: kysymyskin muutetaan vektoriksi, ja lähimmät lauseet valitaan."""
    kysymysvektori = ollama.upota(UPOTUSMALLI, [KYSYMYS_ALKU + kysymys])[0]
    osumat = []
    for rivi in kanta.execute("SELECT * FROM lauseet WHERE upotusmalli = ?", (UPOTUSMALLI,)):
        osumat.append({
            "id": rivi["id"], "teksti": rivi["teksti"],
            "samankaltaisuus": samankaltaisuus(kysymysvektori, lue_vektori(rivi["vektori"])),
            "sanaosuma": sanaosuma(kysymys, rivi["teksti"]),
        })
    osumat.sort(key=lambda o: o["samankaltaisuus"], reverse=True)
    for sija, osuma in enumerate(osumat):
        osuma["valittu"] = sija < monta and osuma["samankaltaisuus"] >= vahintaan
    return osumat, kysymysvektori


def lue_asetus(kanta, avain, oletus):
    rivi = kanta.execute("SELECT arvo FROM asetukset WHERE avain = ?", (avain,)).fetchone()
    return rivi["arvo"] if rivi else oletus


def kirjoita_asetus(kanta, avain, arvo):
    with kanta:
        kanta.execute("INSERT OR REPLACE INTO asetukset VALUES (?, ?)", (avain, arvo))
