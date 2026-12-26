"""Vie opetetun mallin Ollamaan: sulauta -> muunna GGUF-muotoon -> luo Ollama-malli.

    python vie_ollamaan.py --lora data/lora --nimi oma-malli
"""
import argparse
import io
import json
import shutil
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

import kehote
import ollama
from asetukset import DATA, LLAMA_CPP_VERSIO


def kerro(tyyppi, **tiedot):
    print(json.dumps({"tyyppi": tyyppi, **tiedot}, ensure_ascii=False), flush=True)


def sulauta(lora, ulos):
    """Laskee LoRA-lisäkerrokset yhteen alkuperäisten painojen kanssa.

    Uusi Ollama ei enää lataa erillisiä LoRA-tiedostoja, joten malli tehdään yhdeksi kokonaisuudeksi.
    """
    import torch
    from peft import PeftModel
    from transformers import AutoModelForCausalLM, AutoTokenizer

    pohja = (lora / "pohjamalli.txt").read_text(encoding="utf-8").strip()
    malli = AutoModelForCausalLM.from_pretrained(pohja, dtype=torch.float32)
    malli = PeftModel.from_pretrained(malli, lora).merge_and_unload()
    malli.to(torch.float16).save_pretrained(ulos)
    AutoTokenizer.from_pretrained(pohja).save_pretrained(ulos)


def hae_muunnin():
    """Lataa llama.cpp-projektin muuntimen kerran. Siitä tarvitaan vain Python-tiedostot."""
    kansio = DATA / "tyokalut" / f"llama.cpp-{LLAMA_CPP_VERSIO}"
    if not (kansio / "convert_hf_to_gguf.py").exists():
        osoite = f"https://codeload.github.com/ggml-org/llama.cpp/zip/refs/tags/{LLAMA_CPP_VERSIO}"
        with urllib.request.urlopen(osoite, timeout=300) as vastaus:
            paketti = zipfile.ZipFile(io.BytesIO(vastaus.read()))
        tarpeen = ("conversion/", "gguf-py/gguf/", "convert_hf_to_gguf.py", "LICENSE")
        for nimi in paketti.namelist():
            if nimi.split("/", 1)[1].startswith(tarpeen):
                paketti.extract(nimi, DATA / "tyokalut")
    return kansio / "convert_hf_to_gguf.py"


def muunna(kansio, gguf):
    """Pakkaa painot 8-bittisiksi: tiedosto pienenee puoleen, eikä laatu juuri muutu."""
    ajo = subprocess.run([sys.executable, str(hae_muunnin()), str(kansio), "--outfile", str(gguf), "--outtype", "q8_0"],
                         capture_output=True, text=True, encoding="utf-8", errors="replace")
    if ajo.returncode:
        raise SystemExit("Muunnos epäonnistui:\n" + ajo.stderr[-1500:])


PARAMETRIT = {"temperature": 0.1, "num_ctx": 2048, "stop": ["<|im_end|>", "<|im_start|>"]}


def tee_modelfile(gguf):
    """Sama resepti Ollaman omassa muodossa, jos haluat ajaa komennon `ollama create` itse."""
    rivit = [f"FROM {gguf.name}", f'TEMPLATE """{kehote.OLLAMA_MALLINE}"""']
    for avain, arvo in PARAMETRIT.items():
        for a in arvo if isinstance(arvo, list) else [arvo]:
            rivit.append(f'PARAMETER {avain} "{a}"' if isinstance(a, str) else f"PARAMETER {avain} {a}")
    return "\n".join(rivit) + "\n"


def vie(lora, nimi):
    kansio, gguf = DATA / "yhdistetty", DATA / f"{nimi}.gguf"
    kerro("vaihe", nro=1, viesti="Sulautetaan opitut muutokset malliin.")
    shutil.rmtree(kansio, ignore_errors=True)
    sulauta(lora, kansio)
    kerro("vaihe", nro=2, viesti="Muunnetaan malli GGUF-muotoon ja pakataan 8-bittiseksi.")
    muunna(kansio, gguf)
    shutil.rmtree(kansio)
    (DATA / "Modelfile").write_text(tee_modelfile(gguf), encoding="utf-8")
    kerro("vaihe", nro=3, viesti=f"Luodaan Ollamaan malli {nimi}.")
    for _ in ollama.luo_gguf(nimi, gguf, kehote.OLLAMA_MALLINE, PARAMETRIT):
        pass
    kerro("valmis", viesti=f"Malli {nimi} on Ollamassa.", koko=gguf.stat().st_size)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--lora", default=str(DATA / "lora"))
    p.add_argument("--nimi", required=True)
    a = p.parse_args()
    vie(Path(a.lora), a.nimi)
