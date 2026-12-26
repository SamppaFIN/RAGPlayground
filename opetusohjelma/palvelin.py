"""Ohjelman palvelin. Se toimii vain omalla koneellasi, eikä lauseitasi lähetetä minnekään."""
import inspect
import json
import os
import shutil
import subprocess
import sys
import threading
import webbrowser
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import esimerkit
import kehote
import ollama
import rag
from aineisto import ALOITUSLAUSEET
from asetukset import DATA, JUURI, MALLIT, OLETUSMALLI, OMA_MALLI, PORTTI, UPOTUSMALLI

YMPARISTO = JUURI / ".venv"
ERILLINEN_PYTHON = os.environ.get("OMA_TEKOALY_PYTHON")     # valmis Python, jossa opetuspaketit jo ovat
MITTARIT = ("sisalto", "lahde", "muoto")


class PyyntoVirhe(Exception):
    pass


# ---------- Pitkät työt: lataus, asennus, opetus, vienti ja koe ----------

class Tyo:
    """Yksi pitkä työ kerrallaan. Sivu kysyy uudet tapahtumat noin kerran sekunnissa."""
    nykyinen = None
    lukko = threading.Lock()

    def __init__(self, tyyppi):
        self.tyyppi, self.tila, self.tapahtumat = tyyppi, "kaynnissa", []
        self.prosessi, self.keskeytetty = None, False

    @classmethod
    def aloita(cls, tyyppi, tehtava):
        with cls.lukko:
            if cls.nykyinen and cls.nykyinen.tila == "kaynnissa":
                raise PyyntoVirhe("Toinen työ on vielä kesken. Odota, että se valmistuu.")
            tyo = cls.nykyinen = cls(tyyppi)
        threading.Thread(target=tyo._aja, args=(tehtava,), daemon=True).start()
        return tyo

    def _aja(self, tehtava):
        try:
            tehtava(self)
            self.tila = "valmis"
        except Exception as e:                       # virhe näytetään käyttäjälle sivulla
            self.kerro("virhe", viesti="Keskeytetty." if self.keskeytetty else str(e))
            self.tila = "virhe"
        if self.tyyppi == "hienosaada":
            (DATA / "opetushistoria.json").write_text(json.dumps(
                {"tila": self.tila, "tapahtumat": self.tapahtumat}, ensure_ascii=False), encoding="utf-8")

    def kerro(self, tyyppi, **tiedot):
        self.tapahtumat.append({"tyyppi": tyyppi, **tiedot})

    def komento(self, *osat):
        """Ajaa komennon ja välittää sen JSON-rivit sivulle. Muut rivit ovat lokia."""
        ymparisto = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1", "TOKENIZERS_PARALLELISM": "false"}
        self.prosessi = subprocess.Popen([str(o) for o in osat], cwd=JUURI, env=ymparisto, text=True,
                                         encoding="utf-8", errors="replace",
                                         stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        loki = []
        for rivi in self.prosessi.stdout:
            rivi = rivi.strip()
            try:
                tapahtuma = json.loads(rivi)
                self.kerro(**tapahtuma)
            except (ValueError, TypeError):
                if rivi:
                    loki = (loki + [rivi])[-25:]
                    self.kerro("loki", viesti=rivi[-300:])
        if self.prosessi.wait():
            raise RuntimeError("Komento epäonnistui.\n" + "\n".join(loki))

    def keskeyta(self):
        self.keskeytetty = True
        if self.prosessi and self.prosessi.poll() is None:
            self.prosessi.terminate()


def opetus_python():
    if ERILLINEN_PYTHON:
        return Path(ERILLINEN_PYTHON)
    return YMPARISTO / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def paketit_valmiina():
    return bool(ERILLINEN_PYTHON) or (YMPARISTO / "valmis.txt").exists()


def asenna(tyo):
    """Asentaa opetuspaketit omaan kansioonsa .venv, jotta ne eivät sotke muuta konetta."""
    if sys.version_info < (3, 11):
        raise RuntimeError("Opetuspaketit tarvitsevat Python 3.11:n tai uudemman. "
                           f"Sinulla on {sys.version.split()[0]}. Asenna uusi versio osoitteesta python.org.")
    tyo.kerro("tila", viesti="Tehdään oma kansio opetuspaketeille.")
    tyo.komento(sys.executable, "-m", "venv", YMPARISTO)
    python = opetus_python()
    tyo.komento(python, "-m", "pip", "install", "-q", "--disable-pip-version-check", "uv")
    tyo.kerro("tila", viesti="Ladataan paketteja (torch, transformers, peft). Tämä voi kestää useita minuutteja.")
    vaatimukset = JUURI / "vaatimukset.txt"
    try:        # uv valitsee koneen näytönohjaimelle sopivan torch-version
        tyo.komento(python, "-m", "uv", "pip", "install", "--python", python, "--torch-backend=auto", "-r", vaatimukset)
    except RuntimeError:
        if tyo.keskeytetty:
            raise
        tyo.kerro("tila", viesti="Kokeillaan tavallista asennusta.")
        tyo.komento(python, "-m", "pip", "install", "--disable-pip-version-check", "-r", vaatimukset)
    (YMPARISTO / "valmis.txt").write_text("ok", encoding="utf-8")


def lataa_malli(nimi):
    def tehtava(tyo):
        for rivi in ollama.lataa(nimi):
            if tyo.keskeytetty:
                raise RuntimeError("Keskeytetty.")
            edellinen = tyo.tapahtumat[-1] if tyo.tapahtumat else {}
            tapahtuma = {"tyyppi": "lataus", "malli": nimi, "viesti": rivi.get("status", ""),
                         "valmiina": rivi.get("completed", 0), "kaikkiaan": rivi.get("total", 0)}
            if tapahtuma != edellinen:
                tyo.tapahtumat.append(tapahtuma)
    return tehtava


def kirjoita_aineisto(kanta):
    for nimi, rivit in (("opetus", tee_opetusaineisto(kanta)), ("koe", esimerkit.koeaineisto())):
        teksti = "\n".join(json.dumps(r, ensure_ascii=False) for r in rivit)
        (DATA / f"{nimi}.jsonl").write_text(teksti, encoding="utf-8")


def tee_opetusaineisto(kanta):
    omat = [(r["teksti"], r["kysymys"], r["vastaus"]) for r in kanta.execute(
        "SELECT teksti, kysymys, vastaus FROM esimerkit JOIN lauseet ON lauseet.id = lause_id ORDER BY esimerkit.id")]
    lauseet = [r["teksti"] for r in kanta.execute("SELECT teksti FROM lauseet ORDER BY id")]
    return esimerkit.opetusaineisto(omat, lauseet)


def arvioi(pohja):
    """Sama koe molemmille malleille: 40 kysymystä aiheista, joita ei ole opetettu."""
    def tehtava(tyo):
        kysymykset = esimerkit.koekysymykset()
        tulos = {"kysymyksia": len(kysymykset), "mallit": {}, "rivit": [
            {"viesti": e["viesti"], "oikea": e["vastaus"], "vastaukset": {}} for e in kysymykset]}
        for avain, malli in (("perus", pohja), ("oma", OMA_MALLI)):
            pisteet = dict.fromkeys(MITTARIT, 0)
            for i, e in enumerate(kysymykset):
                if tyo.keskeytetty:
                    raise RuntimeError("Keskeytetty.")
                teksti = "".join(p["response"] for p in ollama.tuota(
                    malli, kehote.tee_kehote(e["ohje"], e["viesti"]), enintaan=100)).strip()
                arvosana = esimerkit.arvostele(e, teksti)
                for m in MITTARIT:
                    pisteet[m] += arvosana[m]
                tulos["rivit"][i]["vastaukset"][avain] = {"teksti": teksti, **arvosana}
                tyo.kerro("koe", malli=avain, nro=i + 1, kaikkiaan=len(kysymykset))
            tulos["mallit"][avain] = {"nimi": malli, **pisteet}
        (DATA / "koetulos.json").write_text(json.dumps(tulos, ensure_ascii=False), encoding="utf-8")
    return tehtava


# ---------- Sivun pyynnöt ----------

def lue_json(tiedosto):
    try:
        return json.loads((DATA / tiedosto).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def malliavain(kanta):
    avain = rag.lue_asetus(kanta, "malli", OLETUSMALLI)
    return avain if avain in MALLIT else OLETUSMALLI


def get_tila(kanta, _):
    o = ollama.tila()
    luvut = kanta.execute("SELECT count(*) AS n, count(CASE WHEN upotusmalli = ? THEN 1 END) AS v FROM lauseet",
                          (UPOTUSMALLI,)).fetchone()
    on = lambda nimi: ollama.on_asennettu(nimi, o["mallit"])  # noqa: E731
    tyo = Tyo.nykyinen
    historia = lue_json("opetushistoria.json")
    return {
        "ollama": {"kaynnissa": o["kaynnissa"], "versio": o["versio"]},
        "upotusmalli": {"nimi": UPOTUSMALLI, "asennettu": on(UPOTUSMALLI)},
        "mallit": {k: {**m, "asennettu": on(m["ollama"])} for k, m in MALLIT.items()},
        "valittu": malliavain(kanta),
        "oma": {"nimi": OMA_MALLI, "asennettu": on(OMA_MALLI)},
        "lauseita": luvut["n"], "vektoreita": luvut["v"],
        "omia_esimerkkeja": kanta.execute("SELECT count(*) FROM esimerkit").fetchone()[0],
        "paketit": paketit_valmiina(),
        "opetettu": (DATA / "lora" / "adapter_config.json").exists() and bool(historia) and historia["tila"] == "valmis",
        "koe_tehty": (DATA / "koetulos.json").exists(),
        "tyo": tyo and {"tyyppi": tyo.tyyppi, "tila": tyo.tila},
        "taidot": {k: t["nimi"] for k, t in kehote.TAIDOT.items()},
        "ohje": kehote.TAIDOT["vastaa"]["ohje"],
    }


def get_lauseet(kanta, _):
    return [{"id": r["id"], "teksti": r["teksti"],
             "vektori": [round(x, 4) for x in rag.lue_vektori(r["vektori"])] if r["upotusmalli"] == UPOTUSMALLI else None}
            for r in kanta.execute("SELECT * FROM lauseet ORDER BY id")]


def post_lauseet(kanta, runko):
    rivit = [r for r in str(runko.get("teksti", "")).splitlines() if r.strip()]
    if runko.get("aloitus"):
        rivit = ALOITUSLAUSEET
    if not rivit:
        raise PyyntoVirhe("Kirjoita ensin lause.")
    if any(len(r) > 1000 for r in rivit):
        raise PyyntoVirhe("Lause on liian pitkä. Jaa se useampaan lyhyeen lauseeseen.")
    return {"lisatty": sum(rag.tallenna_lause(kanta, r) for r in rivit), "yhteensa": len(rivit)}


def muokkaa_lause(kanta, runko):
    teksti = " ".join(str(runko.get("teksti", "")).split())
    if not teksti:
        raise PyyntoVirhe("Lause ei voi olla tyhjä.")
    if kanta.execute("SELECT 1 FROM lauseet WHERE teksti = ? AND id != ?", (teksti, runko["id"])).fetchone():
        raise PyyntoVirhe("Sama lause on jo tallennettu.")
    with kanta:     # muuttunut lause tarvitsee uuden vektorin
        kanta.execute("UPDATE lauseet SET teksti = ?, vektori = NULL, upotusmalli = NULL WHERE id = ? AND teksti != ?",
                      (teksti, runko["id"], teksti))
    return {}


def poista(taulu):
    def tee(kanta, runko):
        with kanta:
            kanta.execute(f"DELETE FROM {taulu} WHERE id = ?", (runko["id"],))
        return {}
    return tee


def post_hae(kanta, runko):
    kysymys = str(runko.get("kysymys", "")).strip()
    if not kysymys:
        raise PyyntoVirhe("Kirjoita ensin kysymys.")
    osumat, vektori = rag.hae(kanta, kysymys, int(runko.get("monta", rag.HAE_MONTA)),
                              float(runko.get("vahintaan", rag.VAHIN_SAMANKALTAISUUS)))
    return {"osumat": osumat, "vektori": [round(x, 4) for x in vektori]}


def vastaa_virtana(kanta, runko):
    """RAG kokonaisuudessaan: hae -> kokoa kehote -> anna mallin kirjoittaa."""
    taito = runko.get("taito", "vastaa")
    teksti = str(runko.get("kysymys", "")).strip()
    if taito not in kehote.TAIDOT:
        raise PyyntoVirhe("Tuntematon taito.")
    if not teksti:
        raise PyyntoVirhe("Kirjoita ensin kysymys.")
    malli = OMA_MALLI if runko.get("malli") == "oma" else MALLIT[malliavain(kanta)]["ollama"]
    osumat = []
    if runko.get("rag", True):
        rag.muuta_vektoreiksi(kanta)
        osumat = [o for o in rag.hae(kanta, teksti)[0] if o["valittu"]]
        if taito != "vastaa" and not osumat:
            raise PyyntoVirhe("Aiheesta ei löytynyt yhtään lausetta. Kokeile toista sanaa.")
        viesti = kehote.tee_viesti(taito, teksti, [o["teksti"] for o in osumat])
        ohje = str(runko.get("ohje") or kehote.TAIDOT[taito]["ohje"])
    else:           # vertailu: sama malli ilman muistiinpanoja
        viesti, ohje = teksti, "Vastaa suomeksi yhdellä lyhyellä virkkeellä."
    valmis = kehote.tee_kehote(ohje, viesti)
    yield {"tyyppi": "kehote", "malli": malli, "osumat": osumat, "kehote": valmis}
    for pala in ollama.tuota(malli, valmis):
        if pala.get("response"):
            yield {"tyyppi": "teksti", "teksti": pala["response"]}
        if pala.get("done"):
            yield {"tyyppi": "valmis", "luettu": pala.get("prompt_eval_count"), "kirjoitettu": pala.get("eval_count"),
                   "kesto": pala.get("total_duration", 0) / 1e9}


def get_esimerkit(kanta, _):
    omat = [dict(r) for r in kanta.execute(
        "SELECT esimerkit.id, lause_id, teksti AS lause, kysymys, vastaus FROM esimerkit "
        "JOIN lauseet ON lauseet.id = lause_id ORDER BY esimerkit.id")]
    kaikki = tee_opetusaineisto(kanta)
    return {"omat": omat, "aineisto": [{k: e[k] for k in ("taito", "viesti", "vastaus", "oma")} for e in kaikki],
            "taidot": {k: {"nimi": t["nimi"], "ohje": t["ohje"]} for k, t in kehote.TAIDOT.items()}}


def post_esimerkit(kanta, runko):
    kysymys, vastaus = (" ".join(str(runko.get(k, "")).split()) for k in ("kysymys", "vastaus"))
    if not kysymys or not vastaus:
        raise PyyntoVirhe("Täytä sekä kysymys että vastaus.")
    if not kanta.execute("SELECT 1 FROM lauseet WHERE id = ?", (runko.get("lause_id"),)).fetchone():
        raise PyyntoVirhe("Valitse ensin lause, johon vastaus perustuu.")
    with kanta:
        kanta.execute("INSERT INTO esimerkit (lause_id, kysymys, vastaus) VALUES (?, ?, ?)",
                      (runko["lause_id"], kysymys, vastaus))
    return {}


def post_malli(kanta, runko):
    if runko.get("malli") not in MALLIT:
        raise PyyntoVirhe("Tuntematon malli.")
    rag.kirjoita_asetus(kanta, "malli", runko["malli"])
    return {}


def post_tyo(kanta, runko):
    tyyppi, malli = runko.get("tyyppi"), MALLIT[malliavain(kanta)]
    if tyyppi == "lataa":
        if runko.get("malli") not in [UPOTUSMALLI] + [m["ollama"] for m in MALLIT.values()]:
            raise PyyntoVirhe("Tuntematon malli.")
        tehtava = lataa_malli(runko["malli"])
    elif tyyppi == "asenna":
        tehtava = asenna
    elif tyyppi == "hienosaada":
        kierrokset = min(10, max(1, int(runko.get("kierrokset", 3))))
        kirjoita_aineisto(kanta)
        shutil.rmtree(DATA / "lora", ignore_errors=True)
        tehtava = lambda tyo: tyo.komento(  # noqa: E731
            opetus_python(), JUURI / "hienosaato.py", "--malli", os.environ.get("OMA_TEKOALY_HF", malli["hf"]),
            "--opetus", DATA / "opetus.jsonl", "--koe", DATA / "koe.jsonl", "--ulos", DATA / "lora",
            "--kierrokset", kierrokset)
    elif tyyppi == "vie":
        tehtava = lambda tyo: tyo.komento(opetus_python(), JUURI / "vie_ollamaan.py", "--nimi", OMA_MALLI)  # noqa: E731
    elif tyyppi == "arvioi":
        tehtava = arvioi(malli["ollama"])
    else:
        raise PyyntoVirhe("Tuntematon työ.")
    Tyo.aloita(tyyppi, tehtava)
    return {}


def get_tyo(kanta, haku):
    tyo, alku = Tyo.nykyinen, int(haku.get("alku", ["0"])[0])
    if not tyo:
        return {"tyyppi": None, "tila": "ei", "tapahtumat": [], "seuraava": 0}
    uudet = tyo.tapahtumat[alku:]
    return {"tyyppi": tyo.tyyppi, "tila": tyo.tila, "tapahtumat": uudet, "seuraava": alku + len(uudet)}


def post_keskeyta(kanta, runko):
    if Tyo.nykyinen:
        Tyo.nykyinen.keskeyta()
    return {}


# Sivun "Näytä koodi" -kohdat lukevat oikean koodin suoraan tiedostoista.
KOODIT = {"tallenna": (rag, "tallenna_lause"), "vektorit": (rag, "muuta_vektoreiksi"),
          "samankaltaisuus": (rag, "samankaltaisuus"), "hae": (rag, "hae"), "viesti": (kehote, "tee_viesti"),
          "kehote": (kehote, "tee_kehote"), "esimerkit": (esimerkit, "esimerkit_lauseesta"),
          "arvostele": (esimerkit, "arvostele"), "opeta": ("hienosaato.py", "opeta"),
          "sulauta": ("vie_ollamaan.py", "sulauta"), "vie": ("vie_ollamaan.py", "vie")}


def get_koodi(kanta, haku):
    lahde, nimi = KOODIT[haku["nimi"][0]]
    if not isinstance(lahde, str):
        return {"tiedosto": Path(lahde.__file__).name, "koodi": inspect.getsource(getattr(lahde, nimi))}
    # Näitä ei tuoda moduuleina, koska ne tarvitsevat opetuspaketit.
    rivit = (JUURI / lahde).read_text(encoding="utf-8").splitlines()
    alku = next(i for i, r in enumerate(rivit) if r.startswith(f"def {nimi}("))
    loppu = next((i for i in range(alku + 1, len(rivit)) if rivit[i] and not rivit[i][0].isspace()
                  and not rivit[i].startswith(")")), len(rivit))
    return {"tiedosto": lahde, "koodi": "\n".join(rivit[alku:loppu]).rstrip()}


REITIT = {
    ("GET", "/api/tila"): get_tila,
    ("GET", "/api/lauseet"): get_lauseet,
    ("POST", "/api/lauseet"): post_lauseet,
    ("POST", "/api/lauseet/muokkaa"): muokkaa_lause,
    ("POST", "/api/lauseet/poista"): poista("lauseet"),
    ("POST", "/api/vektorit"): lambda kanta, _: {"tehty": rag.muuta_vektoreiksi(kanta)},
    ("POST", "/api/hae"): post_hae,
    ("GET", "/api/esimerkit"): get_esimerkit,
    ("POST", "/api/esimerkit"): post_esimerkit,
    ("POST", "/api/esimerkit/poista"): poista("esimerkit"),
    ("POST", "/api/malli"): post_malli,
    ("GET", "/api/tyo"): get_tyo,
    ("POST", "/api/tyo"): post_tyo,
    ("POST", "/api/keskeyta"): post_keskeyta,
    ("GET", "/api/opetushistoria"): lambda *_: lue_json("opetushistoria.json"),
    ("GET", "/api/koetulos"): lambda *_: lue_json("koetulos.json"),
    ("GET", "/api/koodi"): get_koodi,
}
SIVUT = {"/": ("index.html", "text/html"), "/tyyli.css": ("tyyli.css", "text/css"),
         "/sovellus.js": ("sovellus.js", "text/javascript")}


class Kasittelija(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def laheta(self, koodi, runko, laji="application/json"):
        data = runko if isinstance(runko, bytes) else json.dumps(runko, ensure_ascii=False).encode()
        self.send_response(koodi)
        self.send_header("Content-Type", laji + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def oma_kone(self):
        """Muut verkkosivut eivät saa lukea tai muuttaa lauseitasi selaimen kautta."""
        sallitut = {f"127.0.0.1:{PORTTI}", f"localhost:{PORTTI}"}
        alkupera = self.headers.get("Origin")
        return self.headers.get("Host") in sallitut and (not alkupera or urlparse(alkupera).netloc in sallitut)

    def kasittele(self, tapa):
        osoite = urlparse(self.path)
        if not self.oma_kone():
            return self.laheta(403, {"virhe": "Ohjelmaa voi käyttää vain omalta koneelta."})
        if tapa == "GET" and osoite.path in SIVUT:
            tiedosto, laji = SIVUT[osoite.path]
            return self.laheta(200, (JUURI / "web" / tiedosto).read_bytes(), laji)
        try:
            tiedot = parse_qs(osoite.query)
            if tapa == "POST":
                tiedot = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
            with closing(rag.avaa()) as kanta:
                if (tapa, osoite.path) == ("POST", "/api/vastaa"):
                    return self.virtaa(vastaa_virtana(kanta, tiedot))
                reitti = REITIT.get((tapa, osoite.path))
                if not reitti:
                    return self.laheta(404, {"virhe": "Sivua ei ole."})
                return self.laheta(200, reitti(kanta, tiedot))
        except (PyyntoVirhe, ollama.OllamaVirhe) as e:
            self.laheta(400, {"virhe": str(e)})
        except (KeyError, ValueError, TypeError, AttributeError) as e:
            self.laheta(400, {"virhe": f"Pyyntö oli virheellinen ({e})."})
        except (BrokenPipeError, ConnectionResetError):
            pass

    def virtaa(self, rivit):
        """Lähettää mallin tekstin sivulle sitä mukaa kuin se syntyy."""
        ensimmainen = next(rivit)       # virheet ennen ensimmäistä riviä näkyvät tavallisina virheinä
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.end_headers()

        def kirjoita(rivi):
            self.wfile.write(json.dumps(rivi, ensure_ascii=False).encode() + b"\n")
            self.wfile.flush()
        kirjoita(ensimmainen)
        try:
            for rivi in rivit:
                kirjoita(rivi)
        except ollama.OllamaVirhe as e:
            kirjoita({"tyyppi": "virhe", "viesti": str(e)})

    def do_GET(self):
        self.kasittele("GET")

    def do_POST(self):
        self.kasittele("POST")


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    try:
        palvelin = ThreadingHTTPServer(("127.0.0.1", PORTTI), Kasittelija)
    except OSError:
        raise SystemExit(f"Portti {PORTTI} on varattu. Onko ohjelma jo auki? Kokeile http://127.0.0.1:{PORTTI}")
    osoite = f"http://127.0.0.1:{PORTTI}"
    print(f"Ohjelma on käynnissä: {osoite}\nLopeta painamalla Ctrl+C.")
    if "--ei-selainta" not in sys.argv:
        webbrowser.open(osoite)
    try:
        palvelin.serve_forever()
    except KeyboardInterrupt:
        print("\nLopetettu.")


if __name__ == "__main__":
    main()
