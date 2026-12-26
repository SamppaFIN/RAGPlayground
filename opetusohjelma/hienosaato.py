"""Hienosäätö: opettaa pienelle mallille uuden tavan toimia. Tätä ajetaan omana prosessinaan.

    python hienosaato.py --malli Qwen/Qwen3-0.6B --kierrokset 3

Jokainen tulosteen rivi on JSON-olio, jonka ohjelman sivu piirtää näkyviin.
"""
import argparse
import json
import math
import random
import time
from pathlib import Path

import torch
from peft import LoraConfig, get_peft_model
from transformers import AutoModelForCausalLM, AutoTokenizer

import kehote


def kerro(tyyppi, **tiedot):
    print(json.dumps({"tyyppi": tyyppi, **tiedot}, ensure_ascii=False), flush=True)


def valitse_laite():
    if torch.cuda.is_available():
        nopea = torch.cuda.is_bf16_supported(including_emulation=False)
        return "cuda", torch.bfloat16 if nopea else torch.float32, "näytönohjain"
    if torch.backends.mps.is_available():
        return "mps", torch.float32, "Applen näytönohjain"
    # Uusimmat suorittimet laskevat 16-bittisillä luvuilla noin kaksi kertaa nopeammin.
    kyvyt = torch.cpu.get_capabilities() if hasattr(torch.cpu, "get_capabilities") else {}
    nopea = kyvyt.get("avx512_bf16") or kyvyt.get("amx_bf16")
    return "cpu", torch.bfloat16 if nopea else torch.float32, "suoritin"


def numeroiksi(sanasto, esimerkki):
    """Muuttaa esimerkin sanapaloiksi eli numeroiksi, joita malli lukee.

    Kehotteen kohdalle merkitään -100. Se tarkoittaa: lue tämä, mutta älä opettele
    kirjoittamaan sitä. Malli oppii vain vastauksen tuottamisen.
    """
    alku = sanasto(kehote.tee_kehote(esimerkki["ohje"], esimerkki["viesti"]), add_special_tokens=False).input_ids
    loppu = sanasto(esimerkki["vastaus"] + "<|im_end|>", add_special_tokens=False).input_ids
    return {"luku": alku + loppu, "tavoite": [-100] * len(alku) + loppu}


def tee_era(esimerkit, tayte, laite):
    """Niputtaa muutaman esimerkin yhteen ja täyttää lyhyet samanmittaisiksi."""
    pituus = max(len(e["luku"]) for e in esimerkit)
    return {
        "input_ids": torch.tensor([e["luku"] + [tayte] * (pituus - len(e["luku"])) for e in esimerkit], device=laite),
        "labels": torch.tensor([e["tavoite"] + [-100] * (pituus - len(e["tavoite"])) for e in esimerkit], device=laite),
        "attention_mask": torch.tensor([[1] * len(e["luku"]) + [0] * (pituus - len(e["luku"])) for e in esimerkit],
                                       device=laite),
    }


def laske_virhe(malli, era):
    """Kuinka yllättynyt malli oli oikeista sanoista? 0 = arvasi kaiken oikein.

    Sanaennusteet lasketaan vain vastauksen kohdalta. Kehotteen kohdalla niitä ei tarvita,
    ja niiden laskeminen veisi turhaan aikaa ja muistia.
    """
    runko = malli.get_base_model()
    tila = runko.model(input_ids=era["input_ids"], attention_mask=era["attention_mask"]).last_hidden_state
    tavoite = era["labels"][:, 1:]              # sanapalan i kohdalla ennustetaan sanapalaa i + 1
    mukana = tavoite != -100
    ennuste = runko.lm_head(tila[:, :-1][mukana])
    return torch.nn.functional.cross_entropy(ennuste.float(), tavoite[mukana])


@torch.no_grad()
def mittaa_virhe(malli, koe, tayte, laite, erakoko):
    """Virhe esimerkeillä, joita ei ole opetettu. Jos tämä nousee, malli opettelee ulkoa."""
    malli.eval()
    virheet = [laske_virhe(malli, tee_era(koe[i:i + erakoko], tayte, laite)).item() for i in range(0, len(koe), erakoko)]
    malli.train()
    return sum(virheet) / len(virheet)


@torch.no_grad()
def kirjoita_nayte(malli, sanasto, esimerkki, laite):
    """Antaa mallin vastata kesken opetuksen, jotta muutoksen näkee."""
    malli.eval()
    luku = sanasto(kehote.tee_kehote(esimerkki["ohje"], esimerkki["viesti"]), add_special_tokens=False,
                   return_tensors="pt").to(laite)
    ulos = malli.generate(**luku, max_new_tokens=80, do_sample=False, temperature=None, top_p=None, top_k=None,
                          pad_token_id=sanasto.pad_token_id,
                          eos_token_id=sanasto.convert_tokens_to_ids("<|im_end|>"))
    malli.train()
    return sanasto.decode(ulos[0][luku.input_ids.shape[1]:], skip_special_tokens=True).strip()


def opeta(opetus, koe, mallin_nimi, ulos, kierrokset=2, erakoko=4, oppimisnopeus=2e-4, siemen=7):
    random.seed(siemen)
    torch.manual_seed(siemen)
    laite, tarkkuus, laitteen_nimi = valitse_laite()

    kerro("tila", viesti=f"Avataan malli {mallin_nimi}. Ensimmäisellä kerralla se ladataan Hugging Facesta.")
    sanasto = AutoTokenizer.from_pretrained(mallin_nimi)
    malli = AutoModelForCausalLM.from_pretrained(mallin_nimi, dtype=tarkkuus).to(laite)
    malli.config.use_cache = False

    # LoRA: alkuperäiset painot lukitaan, ja niiden viereen lisätään pienet opetettavat kerrokset.
    # Ne tulevat huomiokerroksiin, joissa malli päättää, mitä kohtaa tekstistä se katsoo.
    malli = get_peft_model(malli, LoraConfig(
        task_type="CAUSAL_LM", r=16, lora_alpha=32, target_modules=["q_proj", "k_proj", "v_proj", "o_proj"]))
    opetettavat = [p for p in malli.parameters() if p.requires_grad]
    kerro("malli", laite=laitteen_nimi, opetettavia=sum(p.numel() for p in opetettavat),
          kaikkiaan=sum(p.numel() for p in malli.parameters()))

    opetusluvut = [numeroiksi(sanasto, e) for e in opetus]
    koeluvut = [numeroiksi(sanasto, e) for e in koe]
    nayte_esim = next(e for e in koe if e["taito"] == "vastaa")
    tayte = sanasto.pad_token_id

    askelia = math.ceil(len(opetusluvut) / erakoko) * kierrokset
    lammittely = max(1, askelia // 20)
    saadin = torch.optim.AdamW(opetettavat, lr=oppimisnopeus, weight_decay=0.01)
    # Oppimisnopeus nousee ensin nopeasti ja laskee sitten tasaisesti kohti nollaa.
    aikataulu = torch.optim.lr_scheduler.LambdaLR(
        saadin, lambda a: min((a + 1) / lammittely, max(0.05, (askelia - a) / askelia)))

    kerro("nayte", kierros=0, kehote=nayte_esim["viesti"], tavoite=nayte_esim["vastaus"],
          teksti=kirjoita_nayte(malli, sanasto, nayte_esim, laite))
    kerro("koe", askel=0, virhe=mittaa_virhe(malli, koeluvut, tayte, laite, erakoko))

    askel, alku = 0, time.time()
    malli.train()
    for kierros in range(1, kierrokset + 1):
        random.shuffle(opetusluvut)
        for i in range(0, len(opetusluvut), erakoko):
            era = tee_era(opetusluvut[i:i + erakoko], tayte, laite)
            virhe = laske_virhe(malli, era)  # 1. Kuinka pieleen malli arvasi vastauksen sanat?
            virhe.backward()                 # 2. Mihin suuntaan kutakin lukua pitäisi muuttaa?
            torch.nn.utils.clip_grad_norm_(opetettavat, 1.0)
            saadin.step()                    # 3. Muutetaan lukuja vähän siihen suuntaan.
            aikataulu.step()
            saadin.zero_grad()
            askel += 1
            kerro("askel", askel=askel, kaikkiaan=askelia, kierros=kierros, virhe=virhe.item(),
                  jaljella=round((time.time() - alku) / askel * (askelia - askel)))
        kerro("koe", askel=askel, virhe=mittaa_virhe(malli, koeluvut, tayte, laite, erakoko))
        kerro("nayte", kierros=kierros, teksti=kirjoita_nayte(malli, sanasto, nayte_esim, laite))

    malli.save_pretrained(ulos)
    (Path(ulos) / "pohjamalli.txt").write_text(mallin_nimi, encoding="utf-8")
    kerro("valmis", viesti=f"Opetus valmis. Opitut muutokset ovat kansiossa {ulos}.",
          kesto=round(time.time() - alku))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--malli", required=True)
    p.add_argument("--opetus", default="data/opetus.jsonl")
    p.add_argument("--koe", default="data/koe.jsonl")
    p.add_argument("--ulos", default="data/lora")
    p.add_argument("--kierrokset", type=int, default=2)
    a = p.parse_args()

    def lue(tiedosto):
        return [json.loads(r) for r in Path(tiedosto).read_text(encoding="utf-8").splitlines() if r]

    opeta(lue(a.opetus), lue(a.koe), a.malli, a.ulos, a.kierrokset)
