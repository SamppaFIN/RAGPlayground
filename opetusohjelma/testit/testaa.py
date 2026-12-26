"""Aja: python -m unittest testit.testaa"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ["OMA_TEKOALY_DATA"] = tempfile.mkdtemp()
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import esimerkit  # noqa: E402
import kehote  # noqa: E402
import ollama  # noqa: E402
import rag  # noqa: E402
from aineisto import ALOITUSLAUSEET, KOE, OPETUS  # noqa: E402


class Aineisto(unittest.TestCase):
    def test_avain_on_lauseessa_ja_vastauksessa(self):
        for aihe in OPETUS + KOE:
            for lause, _, vastaus, avain in aihe["lauseet"]:
                self.assertIn(avain, lause.lower(), lause)
                self.assertIn(avain, vastaus.lower(), lause)

    def test_lahde_osoittaa_oikeaan_lauseeseen(self):
        kaikki = {k: l[0] for a in OPETUS + KOE for l in a["lauseet"] for k in l[1]}
        self.assertEqual(len(kaikki), sum(len(l[1]) for a in OPETUS + KOE for l in a["lauseet"]))
        for e in esimerkit.opetusaineisto() + esimerkit.koeaineisto():
            if e["taito"] != "vastaa":
                continue
            kysymys = e["viesti"].split("Kysymys: ")[1]
            if e["lahde"] == "-":
                self.assertNotIn(kaikki[kysymys], e["viesti"])
            else:
                self.assertIn(f"[{e['lahde']}] {kaikki[kysymys]}\n", e["viesti"])

    def test_mallivastaukset_saavat_taydet_pisteet(self):
        for e in esimerkit.koeaineisto():
            if e["taito"] == "vastaa":
                self.assertTrue(all(esimerkit.arvostele(e, e["vastaus"]).values()), e)

    def test_vaara_vastaus_ei_saa_pisteita(self):
        e = next(e for e in esimerkit.koeaineisto() if e["taito"] == "vastaa" and e["avain"])
        self.assertFalse(any(esimerkit.arvostele(e, "Hei! Miten voin auttaa?").values()))
        kielto = esimerkit.arvostele(e, f"Vastaus: {kehote.EI_TIETOA}\nLähde: -")
        self.assertFalse(kielto["sisalto"] or kielto["lahde"])

    def test_kokeen_aiheita_ei_ole_opetuksessa(self):
        opetus = {l[0] for a in OPETUS for l in a["lauseet"]}
        self.assertFalse(opetus & {l[0] for a in KOE for l in a["lauseet"]})
        self.assertFalse(opetus & set(ALOITUSLAUSEET))

    def test_omasta_parista_nelja_esimerkkia(self):
        omat = [("Musti syö kuudelta.", "Milloin Musti syö?", "Musti syö kuudelta.")]
        lisa = [e for e in esimerkit.opetusaineisto(omat, ["Musti syö kuudelta.", "Auto on tallissa."]) if e["oma"]]
        self.assertEqual([e["taito"] for e in lisa], ["vastaa", "vastaa", "vastaa", "visa"])
        self.assertNotIn("kuudelta", lisa[2]["viesti"])

    def test_kokeessa_puolet_ilman_vastausta(self):
        koe = esimerkit.koekysymykset()
        self.assertEqual((len(koe), sum(e["avain"] is None for e in koe)), (40, 20))

    def test_vastauksia_kaksi_kertaa_kieltaytymisia(self):
        vastaa = [e["avain"] is None for e in esimerkit.opetusaineisto() if e["taito"] == "vastaa"]
        self.assertEqual(vastaa.count(False), 2 * vastaa.count(True))

    def test_lauseiden_maara_vaihtelee_kuten_oikeassa_haussa(self):
        maarat = {e["viesti"].count("\n[") for e in esimerkit.opetusaineisto() if e["taito"] == "vastaa"}
        self.assertEqual(maarat, {0, 1, 2, 3})


class Tietokanta(unittest.TestCase):
    def setUp(self):
        self.alkuperainen = ollama.upota
        sanat = ["koira", "auto", "sauna"]
        ollama.upota = lambda malli, tekstit: [[float(t.lower().count(s)) + 0.01 for s in sanat] for t in tekstit]
        self.kanta = rag.avaa()

    def tearDown(self):
        ollama.upota = self.alkuperainen
        self.kanta.close()

    def test_tallenna_vektoroi_hae(self):
        for lause in ("Koira nukkuu.", "Auto on tallissa.", "Sauna on kuuma."):
            self.assertTrue(rag.tallenna_lause(self.kanta, lause))
        self.assertFalse(rag.tallenna_lause(self.kanta, "  Koira   nukkuu. "))
        self.assertFalse(rag.tallenna_lause(self.kanta, "   "))
        self.assertEqual(rag.muuta_vektoreiksi(self.kanta), 3)
        self.assertEqual(rag.muuta_vektoreiksi(self.kanta), 0)
        osumat, _ = rag.hae(self.kanta, "Missä koira on?", monta=2, vahintaan=0.5)
        self.assertEqual(osumat[0]["teksti"], "Koira nukkuu.")
        self.assertEqual([o["valittu"] for o in osumat], [True, False, False])

    def test_samankaltaisuus(self):
        self.assertAlmostEqual(rag.samankaltaisuus([1, 2], [2, 4]), 1)
        self.assertAlmostEqual(rag.samankaltaisuus([1, 0], [0, 1]), 0)
        self.assertEqual(rag.samankaltaisuus([0, 0], [1, 1]), 0)


if __name__ == "__main__":
    unittest.main()
