"""Kehote = teksti, jonka malli lukee ennen kuin se alkaa kirjoittaa.

Samaa kehotetta käytetään kolmessa paikassa: kun malli vastaa, kun sitä opetetaan
ja kun sitä testataan. Siksi se tehdään vain täällä.
"""

EI_TIETOA = "Muistiinpanoissa ei ole tätä tietoa."

YHTEINEN = "Olet muistiinpanoavustaja. Käytä vain annettuja muistiinpanoja, älä muuta tietoa."

# Taidot: mitä haetuilla lauseilla voi tehdä. Jokaisessa ohjeessa on esimerkki, koska pieni malli
# ymmärtää esimerkin paremmin kuin kuvauksen. Kuvaus "<yksi lyhyt virke>" päätyi vastaukseen sellaisenaan.
TAIDOT = {
    "vastaa": {
        "nimi": "Vastaa kysymykseen",
        "ohje": YHTEINEN + "\nVastaa kahdella rivillä: ensin vastaus yhtenä lyhyenä virkkeenä, sitten lähteen numero.\n"
                "Esimerkki:\nVastaus: Pyörä on autotallissa.\nLähde: [2]\n"
                f"Jos vastausta ei löydy muistiinpanoista, kirjoita:\nVastaus: {EI_TIETOA}\nLähde: -",
        "pyynto": "Kysymys: {teksti}",
    },
    "tiivista": {
        "nimi": "Tiivistä",
        "ohje": YHTEINEN + "\nTiivistä muistiinpanot yhdeksi virkkeeksi ja merkitse lähteet.\n"
                "Esimerkki:\nTiivistelmä: Pyörä on autotallissa ja lukko laatikossa.\nLähde: [1] [2]",
        "pyynto": "Tehtävä: Tiivistä nämä muistiinpanot.",
    },
    "visa": {
        "nimi": "Tee visakysymys",
        "ohje": YHTEINEN + "\nTee yksi tietovisakysymys ja kerro oikea vastaus.\n"
                "Esimerkki:\nKysymys: Missä pyörä on?\nOikea vastaus: Pyörä on autotallissa.\nLähde: [2]",
        "pyynto": "Tehtävä: Tee tietovisakysymys muistiinpanosta [{numero}].",
    },
    "muistutus": {
        "nimi": "Kirjoita muistutus",
        "ohje": YHTEINEN + "\nKirjoita lyhyt muistutusviesti.\n"
                "Esimerkki:\nMuistutus: Hae pyörä autotallista.\nLähde: [2]",
        "pyynto": "Tehtävä: Kirjoita muistutus muistiinpanosta [{numero}].",
    },
}


def tee_viesti(taito, teksti, lauseet, numero=1):
    """Käyttäjän viesti: ensin numeroidut muistiinpanot, sitten pyyntö."""
    muistiinpanot = "\n".join(f"[{i}] {lause}" for i, lause in enumerate(lauseet, 1)) or "(ei muistiinpanoja)"
    pyynto = TAIDOT[taito]["pyynto"].format(teksti=teksti, numero=numero)
    return f"Muistiinpanot:\n{muistiinpanot}\n\n{pyynto}"


def tee_kehote(ohje, viesti):
    """Kokoaa kehotteen Qwen-mallien keskustelumuotoon.

    <|im_start|> ja <|im_end|> ovat erikoismerkkejä, joista malli tietää, kuka puhuu.
    Tyhjä <think>-lohko kertoo Qwen3:lle, että se saa vastata suoraan ilman pohdintaa.
    """
    return (f"<|im_start|>system\n{ohje}<|im_end|>\n"
            f"<|im_start|>user\n{viesti}<|im_end|>\n"
            f"<|im_start|>assistant\n<think>\n\n</think>\n\n")


# Sama muoto Ollaman omana mallineena, jotta `ollama run oma-malli` toimii myös ilman tätä ohjelmaa.
OLLAMA_MALLINE = (
    "{{ if .System }}<|im_start|>system\n{{ .System }}<|im_end|>\n{{ end }}"
    "{{ if .Prompt }}<|im_start|>user\n{{ .Prompt }}<|im_end|>\n{{ end }}"
    "<|im_start|>assistant\n<think>\n\n</think>\n\n{{ .Response }}<|im_end|>\n"
)
