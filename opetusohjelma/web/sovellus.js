"use strict";
const $ = id => document.getElementById(id);

// Tekee elementin. Teksti lisätään aina tekstinä, ei koskaan HTML:nä.
function el(nimi, ominaisuudet = {}, ...lapset) {
  const e = document.createElement(nimi);
  for (const [k, v] of Object.entries(ominaisuudet)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...lapset.filter(l => l != null));
  return e;
}
function svg(nimi, ominaisuudet = {}, ...lapset) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", nimi);
  for (const [k, v] of Object.entries(ominaisuudet)) e.setAttribute(k, v);
  e.append(...lapset);
  return e;
}
const luku = (x, d = 2) => x.toLocaleString("fi-FI", { minimumFractionDigits: d, maximumFractionDigits: d });
const kesto = s => s < 90 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`;

function ilmoita(viesti) {
  $("ilmoitus").textContent = viesti || "";
  $("ilmoitus").hidden = !viesti;
  if (viesti) $("ilmoitus").scrollIntoView({ block: "nearest" });
}
async function api(polku, runko) {
  let vastaus;
  try {
    vastaus = await fetch("/api/" + polku, runko === undefined ? {} : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(runko) });
  } catch { throw new Error("Ohjelmaan ei saada yhteyttä. Onko pääteikkuna vielä auki?"); }
  if (!vastaus.ok) throw new Error((await vastaus.json().catch(() => ({}))).virhe || "Jokin meni vikaan.");
  return vastaus;
}
const hae = async (polku, runko) => (await api(polku, runko)).json();

// Ajaa napin toiminnon, estää tuplapainallukset ja näyttää virheen ihmiselle.
async function tee(nappi, toiminto) {
  ilmoita();
  if (nappi) nappi.disabled = true;
  try { return await toiminto(); }
  catch (e) { ilmoita(e.message); }
  finally { if (nappi) nappi.disabled = false; }
}
function lomake(id, toiminto) {
  $(id).addEventListener("submit", e => { e.preventDefault(); tee(e.submitter || $(id).querySelector("button"), toiminto); });
}

/* ---------- Kartta ja sivunvaihto ---------- */
const ASEMAT = [
  { id: "alku", nimi: "Alku", x: 60, y: 110, tehty: t => t.ollama.kaynnissa && t.upotusmalli.asennettu && t.mallit[t.valittu].asennettu },
  { id: "lauseet", nimi: "Lauseet", x: 250, y: 50, tehty: t => t.lauseita > 0 },
  { id: "vektorit", nimi: "Vektorit", x: 400, y: 50, tehty: t => t.lauseita > 0 && t.vektoreita === t.lauseita },
  { id: "haku", nimi: "Haku", x: 550, y: 50, tehty: () => kayty.has("haku") },
  { id: "vastaus", nimi: "Vastaus", x: 700, y: 50, tehty: () => kayty.has("vastaus") },
  { id: "esimerkit", nimi: "Esimerkit", x: 250, y: 170, tehty: t => t.omia_esimerkkeja > 0 || t.opetettu },
  { id: "opetus", nimi: "Opetus", x: 475, y: 170, tehty: t => t.opetettu },
  { id: "vienti", nimi: "Vienti", x: 700, y: 170, tehty: t => t.oma.asennettu },
  { id: "vertailu", nimi: "Vertailu", x: 930, y: 110, tehty: t => t.koe_tehty },
  { id: "kaytto", nimi: "Käyttö", x: 1090, y: 110, tehty: () => kayty.has("kaytto") },
];
const kayty = { has: k => { try { return !!localStorage.getItem("kayty-" + k); } catch { return false; } },
                add: k => { try { localStorage.setItem("kayty-" + k, "1"); } catch { /* ei haittaa */ } } };
let tila = null, nyt = "alku";

function piirraKartta() {
  const s = svg("svg", { viewBox: "0 0 1160 222", role: "group" });
  const viiva = (d, c) => s.append(svg("path", { d, class: "reitti", style: `stroke:var(--${c})` }));
  viiva("M60 106 H115 C160 106 155 50 200 50 H740 C800 50 800 105 860 105 H1090", "tieto");
  viiva("M60 115 H115 C160 115 155 170 200 170 H740 C800 170 800 115 860 115 H1090", "taito");
  const nimi = (x, y, t) => { const e = svg("text", { x, y, class: "linjanimi", "text-anchor": "middle" }); e.textContent = t; s.append(e); };
  nimi(475, 16, "Tieto: mitä malli saa luettavaksi"); nimi(475, 216, "Taito: mitä malli osaa tehdä sillä");
  for (const a of ASEMAT) {
    const t = svg("text", { x: a.x, y: a.y === 170 ? a.y - 24 : a.y + 36, "text-anchor": "middle" });
    t.textContent = a.nimi;
    const tehty = tila && a.tehty(tila);
    s.append(svg("a", { href: "#" + a.id, class: (a.id === nyt ? "nyt " : "") + (tehty ? "tehty" : ""),
      "aria-label": a.nimi + (tehty ? ", tehty" : ""), ...(a.id === nyt ? { "aria-current": "step" } : {}) },
      svg("circle", { cx: a.x, cy: a.y, r: 11 }), t));
  }
  const valikko = el("select", { "aria-label": "Vaihe", onchange: e => { location.hash = e.target.value; } },
    ...ASEMAT.map(a => el("option", { value: a.id, selected: a.id === nyt }, (tila && a.tehty(tila) ? "✓ " : "") + a.nimi)));
  $("kartta").replaceChildren(s, valikko);
}
async function paivita() { tila = await hae("tila"); piirraKartta(); return tila; }

async function avaaSivu() {
  const id = location.hash.slice(1);
  nyt = ASEMAT.some(a => a.id === id) ? id : "alku";
  for (const a of ASEMAT) $(a.id).hidden = a.id !== nyt;
  ilmoita();
  const seuraava = ASEMAT[ASEMAT.findIndex(a => a.id === nyt) + 1];
  $("jatko").replaceChildren(...(seuraava ? [el("a", { href: "#" + seuraava.id }, `Seuraavaksi: ${seuraava.nimi.toLowerCase()}`)] : []));
  piirraKartta();
  scrollTo(0, 0);
  await tee(null, async () => { await paivita(); await SIVUT[nyt]?.(); });
}

/* ---------- Pitkien töiden seuranta ---------- */
let seurattu = 0;
async function seuraa(tapahtumalle) {
  const oma = ++seurattu;
  for (let alku = 0; ;) {
    const t = await hae("tyo?alku=" + alku);
    if (oma !== seurattu) return null;        // toinen seuranta alkoi
    for (const x of t.tapahtumat) tapahtumalle(x);
    alku = t.seuraava;
    if (t.tila !== "kaynnissa") {
      if (t.tila === "virhe") ilmoita(t.tapahtumat.findLast(x => x.tyyppi === "virhe")?.viesti || "Työ keskeytyi.");
      return t.tila;
    }
    await new Promise(r => setTimeout(r, 700));
  }
}
function tyonakyma(id) {
  const teksti = el("p"), mittari = el("progress", { max: 1 });
  $(id).replaceChildren(teksti, mittari); $(id).hidden = false;
  return { teksti, mittari, sulje: () => { $(id).hidden = true; } };
}
const kesken = tyyppi => tila.tyo?.tila === "kaynnissa" && tila.tyo.tyyppi === tyyppi;

/* ---------- Alku ---------- */
async function lataa(malli) {
  await hae("tyo", { tyyppi: "lataa", malli });
  await seuraaLatausta();
}
async function seuraaLatausta() {
  const n = tyonakyma("alku-tyo");
  await seuraa(x => {
    if (x.tyyppi !== "lataus") return;
    const mt = b => luku(b / 1e6, 0);
    n.teksti.textContent = x.kaikkiaan ? `Ladataan mallia ${x.malli}: ${mt(x.valmiina)} / ${mt(x.kaikkiaan)} Mt` : `${x.malli}: ${x.viesti}`;
    if (x.kaikkiaan) n.mittari.value = x.valmiina / x.kaikkiaan;
  });
  n.sulje(); await paivita(); if (nyt === "alku") piirraAlku();
}
function piirraAlku() {
  const t = tila;
  const kohta = (ok, otsikko, selitys, nappi, ...muut) => el("li", { class: ok ? "valmis" : "" },
    el("span", { class: "merkki", "aria-label": ok ? "valmis" : "tekemättä" }, ok ? "✓" : "○"),
    el("div", {}, el("strong", {}, otsikko), el("p", {}, ...[].concat(selitys))), nappi || el("span"), ...muut);
  const latausnappi = malli => el("button", { onclick: e => tee(e.target, () => lataa(malli)), disabled: !t.ollama.kaynnissa }, "Lataa");
  const m = t.mallit[t.valittu];
  $("valmistelu").replaceChildren(
    kohta(t.ollama.kaynnissa, t.ollama.kaynnissa ? `Ollama on käynnissä (versio ${t.ollama.versio})` : "Asenna ja käynnistä Ollama",
      ["Ollama ajaa kielimalleja omalla koneellasi. ", t.ollama.kaynnissa ? null : el("a", { href: "https://ollama.com/download", target: "_blank", rel: "noopener" }, "Lataa se osoitteesta ollama.com"), t.ollama.kaynnissa ? null : ", avaa se ja palaa tähän."].filter(Boolean),
      t.ollama.kaynnissa ? null : el("button", { class: "kevyt", onclick: e => tee(e.target, avaaSivu) }, "Tarkista uudelleen")),
    kohta(t.upotusmalli.asennettu, `Upotusmalli ${t.upotusmalli.nimi}`, "Muuttaa lauseet luvuiksi. Noin 600 Mt.",
      t.upotusmalli.asennettu ? null : latausnappi(t.upotusmalli.nimi)),
    kohta(m.asennettu, "Kielimalli, jota opetetaan", "Pieni malli oppii nopeasti, ja opetuksen vaikutus näkyy siinä selvästi.",
      m.asennettu ? null : latausnappi(m.ollama),
      el("div", { class: "valinta" }, ...Object.entries(t.mallit).map(([k, x]) => el("label", {},
        el("input", { type: "radio", name: "malli", value: k, checked: k === t.valittu,
          onchange: () => tee(null, async () => { await hae("malli", { malli: k }); await paivita(); piirraAlku(); }) }),
        el("b", {}, x.nimi), el("span", {}, x.kuvaus))))));
}

/* ---------- Lauseet ---------- */
let lauseet = [];
async function piirraLauseet() {
  lauseet = await hae("lauseet");
  $("lausemaara").textContent = lauseet.length ? `Tietokannassa on ${lauseet.length} ${lauseet.length === 1 ? "lause" : "lausetta"}` : "Tietokanta on tyhjä";
  $("lauselista").replaceChildren(...lauseet.map(lauserivi));
}
function lauserivi(l) {
  const li = el("li");
  const nayta = () => li.replaceChildren(el("span", {}, l.teksti),
    el("button", { class: "kevyt", onclick: muokkaa }, "Muokkaa"),
    el("button", { class: "kevyt", onclick: e => tee(e.target, async () => { await hae("lauseet/poista", { id: l.id }); await paivita(); await piirraLauseet(); }) }, "Poista"));
  const muokkaa = () => {
    const kentta = el("input", { value: l.teksti, "aria-label": "Muokkaa lausetta" });
    const tallenna = nappi => tee(nappi, async () => { await hae("lauseet/muokkaa", { id: l.id, teksti: kentta.value }); await paivita(); await piirraLauseet(); });
    kentta.addEventListener("keydown", e => { if (e.key === "Enter") tallenna(); if (e.key === "Escape") nayta(); });
    li.replaceChildren(kentta, el("button", { onclick: e => tallenna(e.target) }, "Tallenna"), el("button", { class: "kevyt", onclick: nayta }, "Peru"));
    kentta.focus();
  };
  nayta();
  return li;
}
async function lisaaLauseet(runko) {
  const t = await hae("lauseet", runko);
  if (!t.lisatty) ilmoita("Samat lauseet ovat jo tietokannassa.");
  await paivita(); await piirraLauseet();
}
lomake("lause-lomake", async () => { await lisaaLauseet({ teksti: $("uusi-lause").value }); $("uusi-lause").value = ""; $("uusi-lause").focus(); });
$("aloituslauseet").onclick = e => tee(e.target, () => lisaaLauseet({ aloitus: true }));

/* ---------- Vektorit ---------- */
const pistetulo = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const pituus = a => Math.sqrt(pistetulo(a, a)) || 1;
const kosini = (a, b) => pistetulo(a, b) / (pituus(a) * pituus(b));

// Pääkomponenttianalyysi: etsii kaksi suuntaa, joissa lauseet eroavat toisistaan eniten.
function kaksiUlottuvuutta(X) {
  const d = X[0].length, ka = new Float64Array(d);
  for (const x of X) for (let i = 0; i < d; i++) ka[i] += x[i] / X.length;
  let Y = X.map(x => Float64Array.from(x, (v, i) => v - ka[i]));
  return [0, 1].map(k => {
    let v = Float64Array.from({ length: d }, (_, i) => Math.sin(i * (k + 1) + 1));
    for (let kerta = 0; kerta < 60; kerta++) {
      const uusi = new Float64Array(d);
      for (const y of Y) { const p = pistetulo(y, v); for (let i = 0; i < d; i++) uusi[i] += p * y[i]; }
      const n = pituus(uusi); v = uusi.map(z => z / n);
    }
    const arvot = Y.map(y => pistetulo(y, v));
    Y = Y.map((y, j) => y.map((z, i) => z - arvot[j] * v[i]));
    return arvot;
  });
}
function vihje(isanta, teksti, x, y) {
  let v = isanta.querySelector(".vihje");
  if (!teksti) { v?.remove(); return; }
  if (!v) { v = el("div", { class: "vihje" }); isanta.append(v); }
  v.textContent = teksti;
  v.style.left = Math.max(0, Math.min(x + 14, isanta.clientWidth - v.offsetWidth)) + "px";
  v.style.top = Math.max(0, y - v.offsetHeight - 12) + "px";
}
function piirraLausekartta(valmiit) {
  const isanta = $("lausekartta"), L = isanta.clientWidth || 600, K = Math.max(300, Math.min(420, L * .62)), r = 25;
  const [xs, ys] = valmiit.length > 1 ? kaksiUlottuvuutta(valmiit.map(l => l.vektori)) : [[0], [0]];
  const asteikko = (a, koko) => { const lo = Math.min(...a), hi = Math.max(...a); return v => hi - lo < 1e-9 ? koko / 2 : r + (v - lo) / (hi - lo) * (koko - 2 * r); };
  const X = asteikko(xs, L), Y = asteikko(ys, K), paikat = valmiit.map((_, i) => [X(xs[i]), Y(ys[i])]);
  // Työnnetään päällekkäiset pallot hiukan erilleen, jotta jokainen numero näkyy.
  for (let kerta = 0; kerta < 40; kerta++) for (let i = 0; i < paikat.length; i++) for (let j = 0; j < i; j++) {
    const [a, b] = [paikat[i], paikat[j]], dx = a[0] - b[0] || .1, dy = a[1] - b[1], vali = Math.hypot(dx, dy);
    if (vali < 29) for (const [p, s] of [[a, 1], [b, -1]]) {
      p[0] = Math.max(16, Math.min(L - 16, p[0] + s * dx / vali * (29 - vali) / 2));
      p[1] = Math.max(16, Math.min(K - 16, p[1] + s * dy / vali * (29 - vali) / 2));
    }
  }
  const s = svg("svg", { viewBox: `0 0 ${L} ${K}`, height: K, role: "img", "aria-label": "Lauseet kartalla. Numerot vastaavat viereistä luetteloa." },
    svg("rect", { width: L, height: K, rx: 6, fill: "var(--pinta)" }));
  valmiit.forEach((l, i) => {
    const [x, y] = paikat[i], t = svg("text", { x, y: y + 5, "text-anchor": "middle", style: "fill:#fff;font-weight:700;font-size:14px" });
    t.textContent = i + 1;
    const g = svg("g", {}, svg("circle", { cx: x, cy: y, r: 14, fill: "var(--tieto)", stroke: "var(--pinta)", "stroke-width": 2 }), t);
    const rivi = () => $("numerolista").children[i];
    g.addEventListener("pointerenter", () => { vihje(isanta, l.teksti, x, y); rivi()?.classList.add("valittu"); });
    g.addEventListener("pointerleave", () => { vihje(isanta); rivi()?.classList.remove("valittu"); });
    s.append(g);
  });
  isanta.replaceChildren(s);
}
function piirraVektori(canvas, v) {
  const sarakkeita = 64, riveja = Math.ceil(v.length / sarakkeita);
  canvas.width = sarakkeita; canvas.height = riveja;
  const c = canvas.getContext("2d"), kuva = c.createImageData(sarakkeita, riveja);
  const suurin = [...v].map(Math.abs).sort((a, b) => a - b)[Math.floor(v.length * .97)] || 1;
  const tumma = matchMedia("(prefers-color-scheme: dark)").matches, keski = tumma ? [56, 56, 56] : [239, 239, 239];
  v.forEach((x, i) => {
    const k = Math.min(1, Math.abs(x) / suurin), p = x < 0 ? [37, 125, 224] : [236, 70, 71];
    for (let j = 0; j < 3; j++) kuva.data[i * 4 + j] = keski[j] + (p[j] - keski[j]) * k;
    kuva.data[i * 4 + 3] = 255;
  });
  c.putImageData(kuva, 0, 0);
}
let valmiit = [];
function vertaa() {
  const [a, b] = ["a", "b"].map(k => valmiit.find(l => l.id === +$("vertaa-" + k).value));
  if (!a || !b) return;
  piirraVektori($("kuva-a"), a.vektori); piirraVektori($("kuva-b"), b.vektori);
  $("vertailutulos").textContent = `Samankaltaisuus ${luku(kosini(a.vektori, b.vektori))}`;
}
async function piirraVektorit() {
  lauseet = await hae("lauseet");
  valmiit = lauseet.filter(l => l.vektori);
  const puuttuu = lauseet.length - valmiit.length;
  $("tee-vektorit").hidden = !puuttuu;
  $("vektoritila").textContent = !lauseet.length ? "Kirjoita ensin lauseita edellisessä vaiheessa."
    : puuttuu ? `${puuttuu} lausetta odottaa vektoria.` : `Kaikilla ${lauseet.length} lauseella on vektori. Jokaisessa on ${valmiit[0].vektori.length} lukua.`;
  $("tee-vektorit").disabled = !lauseet.length;
  $("vektorinakyma").hidden = !valmiit.length;
  if (!valmiit.length) return;
  $("numerolista").replaceChildren(...valmiit.map((l, i) => el("li", {}, el("span", {}, i + 1), l.teksti)));
  piirraLausekartta(valmiit);
  let pari = [0, 0], paras = -2;      // aluksi näytetään kaksi toisiaan lähinnä olevaa lausetta
  valmiit.forEach((a, i) => valmiit.slice(0, i).forEach((b, j) => { const s = kosini(a.vektori, b.vektori); if (s > paras) { paras = s; pari = [j, i]; } }));
  ["a", "b"].forEach((k, j) => {
    const ennen = $("vertaa-" + k).value;
    $("vertaa-" + k).replaceChildren(...valmiit.map(l => el("option", { value: l.id }, l.teksti)));
    $("vertaa-" + k).value = valmiit.some(l => l.id === +ennen) ? ennen : valmiit[pari[j]].id;
  });
  vertaa();
}
$("tee-vektorit").onclick = e => tee(e.target, async () => { await hae("vektorit", {}); await paivita(); await piirraVektorit(); });
$("vertaa-a").onchange = $("vertaa-b").onchange = vertaa;

/* ---------- Haku ---------- */
async function teeHaku() {
  const kysymys = $("hakukysymys").value.trim(), raja = +$("raja").value;
  const { osumat } = await hae("hae", { kysymys, monta: +$("monta").value, vahintaan: raja });
  if (!osumat.length) throw new Error("Yhdelläkään lauseella ei ole vielä vektoria. Tee edellinen vaihe ensin.");
  kayty.add("haku"); piirraKartta();
  const palkki = o => el("div", { class: "rata" }, el("div", { class: "vali" },
    el("div", { class: "palkki", style: `width:${Math.max(0, o.samankaltaisuus) * 100}%` }), el("i", { style: `left:${raja * 100}%` })),
    el("span", {}, luku(o.samankaltaisuus)));
  const valittuja = osumat.filter(o => o.valittu).length;
  $("hakutulos").replaceChildren(
    el("h2", {}, valittuja ? `Malli saa luettavakseen ${valittuja} ${valittuja === 1 ? "lauseen" : "lausetta"}` : "Mikään lause ei ole tarpeeksi lähellä"),
    el("div", { class: "osuma otsikko" }, el("span", {}, "Lause"), el("span", {}, `Samankaltaisuus, katkoviivalla raja ${luku(raja)}`), el("span", {}, "Sanahaku")),
    ...osumat.slice(0, 12).map(o => el("div", { class: "osuma" + (o.valittu ? "" : " pois") }, el("span", {}, (o.valittu ? "✓ " : "") + o.teksti), palkki(o),
      el("span", {}, o.sanaosuma ? "löytyi" : "ei löydy"))));
}
lomake("hakulomake", teeHaku);
for (const [id, muoto] of [["monta", v => v], ["raja", v => luku(+v)], ["kierrokset", v => v]])
  $(id).addEventListener("input", () => { $(id + "-arvo").textContent = muoto($(id).value); });
for (const id of ["monta", "raja"]) $(id).addEventListener("change", () => { if ($("hakukysymys").value.trim()) tee(null, teeHaku); });

/* ---------- Vastaus ---------- */
async function kysy(runko, tapahtumalle) {
  const vastaus = await api("vastaa", runko), lukija = vastaus.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let puskuri = ""; ;) {
    const { done, value } = await lukija.read();
    if (done) return;
    const rivit = (puskuri + value).split("\n");
    puskuri = rivit.pop();
    for (const r of rivit) {
      const x = JSON.parse(r);
      if (x.tyyppi === "virhe") throw new Error(x.viesti);
      tapahtumalle(x);
    }
  }
}
// Värittää kehotteen osat: oranssi = ohje, sininen = haettu tieto.
function piirraKehote(isanta, teksti) {
  const osat = teksti.split(/(<\|im_(?:start|end)\|>(?:system|user|assistant)?\n?)/);
  let puhuja = "";
  isanta.replaceChildren(...osat.filter(Boolean).flatMap(o => {
    const m = o.match(/^<\|im_start\|>(\w+)/);
    if (m) puhuja = m[1];
    if (o.startsWith("<|im_")) return [el("span", { class: "k-merkki" }, o.trimEnd())];
    if (puhuja === "system") return [el("span", { class: "k-ohje" }, el("b", {}, "Ohje"), o)];
    if (puhuja === "assistant") return [el("span", { class: "k-merkki" }, o.trim())];
    const kohta = o.lastIndexOf("\n\n");
    return kohta < 0 ? [el("span", {}, o)] : [el("span", { class: "k-tieto" }, el("b", {}, "Haetut lauseet"), o.slice(0, kohta)),
      el("span", {}, el("b", {}, "Pyyntö"), o.slice(kohta + 2))];
  }));
}
async function piirraVastaus() {
  if (!$("ohje").value) $("ohje").value = tila.ohje;
}
lomake("vastauslomake", async () => {
  $("vastausteksti").textContent = "Haetaan lauseita ja avataan malli…"; $("vastaustiedot").textContent = "";
  let teksti = "";
  await kysy({ kysymys: $("kysymys").value, ohje: $("ohje").value }, x => {
    if (x.tyyppi === "kehote") { $("vastausalue").hidden = false; piirraKehote($("nahty-kehote"), x.kehote); }
    if (x.tyyppi === "teksti") $("vastausteksti").textContent = teksti += x.teksti;
    if (x.tyyppi === "valmis") $("vastaustiedot").textContent = `Malli luki ${x.luettu ?? "?"} sanapalaa ja kirjoitti ${x.kirjoitettu ?? "?"}. Aikaa kului ${luku(x.kesto, 1)} s.`;
  });
  kayty.add("vastaus"); piirraKartta();
});

/* ---------- Esimerkit ---------- */
let aineisto = [], kohdalla = 0;
function naytaEsimerkki() {
  const e = aineisto[kohdalla];
  $("esim-numero").textContent = `${kohdalla + 1} / ${aineisto.length}${e.oma ? ", oma" : ""}`;
  $("esim-viesti").textContent = e.viesti; $("esim-tulos").textContent = e.vastaus;
}
async function piirraEsimerkit() {
  const [d, l] = await Promise.all([hae("esimerkit"), hae("lauseet")]);
  aineisto = d.aineisto; lauseet = l;
  const maara = k => aineisto.filter(e => e.taito === k).length;
  $("taitolista").replaceChildren(...Object.entries(d.taidot).map(([k, t]) => el("div", {}, el("strong", {}, maara(k)), t.nimi)));
  const ennen = $("esim-lause").value;
  $("esim-lause").replaceChildren(...lauseet.map(x => el("option", { value: x.id }, x.teksti)));
  if (lauseet.some(x => x.id === +ennen)) $("esim-lause").value = ennen;
  $("omat-esimerkit").replaceChildren(...d.omat.map(o => el("li", {}, el("span", {}, o.kysymys, el("small", {}, o.vastaus)),
    el("button", { class: "kevyt", onclick: e => tee(e.target, async () => { await hae("esimerkit/poista", { id: o.id }); await paivita(); await piirraEsimerkit(); }) }, "Poista"))));
  if (!lauseet.length) $("omat-esimerkit").replaceChildren(el("li", { class: "tyhja" }, el("span", {}, "Kirjoita ensin lauseita ensimmäisessä vaiheessa. Valmiilla esimerkeillä voi silti jatkaa.")));
  kohdalla = Math.min(kohdalla, aineisto.length - 1);
  naytaEsimerkki();
}
lomake("esimerkkilomake", async () => {
  await hae("esimerkit", { lause_id: +$("esim-lause").value, kysymys: $("esim-kysymys").value, vastaus: $("esim-vastaus").value });
  $("esim-kysymys").value = $("esim-vastaus").value = "";
  await paivita(); await piirraEsimerkit();
  kohdalla = aineisto.length - 4; naytaEsimerkki();
});
const siirry = n => { kohdalla = (kohdalla + n + aineisto.length) % aineisto.length; naytaEsimerkki(); };
$("edellinen-esim").onclick = () => siirry(-1);
$("seuraava-esim").onclick = () => siirry(1);

/* ---------- Opetus ---------- */
let historia = null;
const tyhjaHistoria = () => ({ askeleet: [], koe: [], naytteet: [], malli: null, kehote: "", tavoite: "" });
function lisaaHistoriaan(h, x) {
  if (x.tyyppi === "askel") h.askeleet.push(x);
  if (x.tyyppi === "koe") h.koe.push(x);
  if (x.tyyppi === "malli") h.malli = x;
  if (x.tyyppi === "nayte") { h.naytteet.push(x); if (x.kehote) { h.kehote = x.kehote; h.tavoite = x.tavoite; } }
  if (x.tyyppi === "tila" || x.tyyppi === "valmis" || x.tyyppi === "loki") h.viesti = x.viesti;
  if (x.tyyppi === "valmis") h.kesto = x.kesto;
}
function piirraVirhe() {
  const isanta = $("virhekuvaaja"), { askeleet, koe } = historia;
  if (!askeleet.length && !koe.length) return isanta.replaceChildren();
  const L = isanta.clientWidth || 800, K = 280, v = 44, o = 16, y0 = 12, a = 30;
  const xMax = askeleet[0]?.kaikkiaan || 1;
  const yMax = Math.ceil(Math.max(...askeleet.map(s => s.virhe), ...koe.map(k => k.virhe), .5) * 2) / 2;
  const X = s => v + s / xMax * (L - v - o), Y = e => y0 + (1 - e / yMax) * (K - y0 - a);
  const s = svg("svg", { viewBox: `0 0 ${L} ${K}`, height: K, role: "img", "aria-label": "Virheen kehitys opetuksen aikana" });
  const teksti = (x, y, t, ankkuri) => { const e = svg("text", { x, y, "text-anchor": ankkuri }); e.textContent = t; s.append(e); };
  const vali = yMax > 4 ? 2 : yMax > 2 ? 1 : .5;
  for (let e = 0; e <= yMax + 1e-9; e += vali) {
    s.append(svg("line", { x1: v, x2: L - o, y1: Y(e), y2: Y(e), stroke: "var(--viiva)" })); teksti(v - 8, Y(e) + 4, luku(e, vali < 1 ? 1 : 0), "end");
  }
  teksti(v, K - 6, "alku", "start"); teksti(L - o, K - 6, `${xMax} askelta`, "end");
  // Yksittäiset askeleet heiluvat, joten viiva on viiden askeleen keskiarvo.
  const tasattu = askeleet.map((_, i) => { const p = askeleet.slice(Math.max(0, i - 4), i + 1); return p.reduce((t, z) => t + z.virhe, 0) / p.length; });
  const polku = p => p.map(([x, y], i) => (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1)).join("");
  const viiva = (p, c) => p.length && s.append(svg("path", { d: polku(p), fill: "none", stroke: `var(--${c})`, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
  viiva(askeleet.map((z, i) => [X(z.askel), Y(tasattu[i])]), "taito");
  viiva(koe.map(k => [X(k.askel), Y(k.virhe)]), "tieto");
  for (const k of koe) s.append(svg("circle", { cx: X(k.askel), cy: Y(k.virhe), r: 5, fill: "var(--tieto)", stroke: "var(--pohja)", "stroke-width": 2 }));
  const kohta = svg("line", { y1: y0, y2: K - a, stroke: "var(--hiljainen)", visibility: "hidden" }); s.append(kohta);
  s.addEventListener("pointermove", e => {
    const x = (e.clientX - s.getBoundingClientRect().left) * L / s.clientWidth;
    const i = Math.max(0, Math.min(askeleet.length - 1, Math.round((x - v) / (L - v - o) * xMax) - 1));
    if (!askeleet.length) return;
    const lahin = koe.findLast(k => k.askel <= askeleet[i].askel), px = X(askeleet[i].askel);
    kohta.setAttribute("x1", px); kohta.setAttribute("x2", px); kohta.setAttribute("visibility", "visible");
    vihje(isanta, `Askel ${askeleet[i].askel}\nOpetettavat: ${luku(tasattu[i])}` + (lahin ? `\nKoe: ${luku(lahin.virhe)}` : ""), px, 90);
  });
  s.addEventListener("pointerleave", () => { kohta.setAttribute("visibility", "hidden"); vihje(isanta); });
  isanta.replaceChildren(s);
}
function piirraOpetusnakyma(kaynnissa) {
  const h = historia, viimeinen = h.askeleet.at(-1);
  $("opetusnakyma").hidden = false;
  $("opetusmittari").value = viimeinen ? viimeinen.askel / viimeinen.kaikkiaan : 0;
  $("opetusmittari").hidden = !kaynnissa;
  $("opetustila").textContent = !kaynnissa ? (h.kesto ? `Opetus valmis. Aikaa kului ${kesto(h.kesto)}.` : "Opetus ei valmistunut.")
    : viimeinen ? `Kierros ${viimeinen.kierros}, askel ${viimeinen.askel} / ${viimeinen.kaikkiaan}. Jäljellä noin ${kesto(viimeinen.jaljella)}.` : h.viesti || "Käynnistetään…";
  const m = h.malli;
  $("opetusluvut").replaceChildren(...(m ? [
    ["Opetettavia lukuja", `${luku(m.opetettavia / 1e6, 1)} milj.`], ["Koko mallissa", `${luku(m.kaikkiaan / 1e6, 0)} milj.`],
    ["Opetettava osuus", `${luku(m.opetettavia / m.kaikkiaan * 100, 1)} %`], ["Laskennan tekee", m.laite]] : [])
    .map(([a, b]) => el("div", {}, el("dt", {}, a), el("dd", {}, b))));
  piirraVirhe();
  $("naytekehote").textContent = h.kehote;
  $("naytteet").replaceChildren(...h.naytteet.map(n => el("li", {}, el("b", {}, n.kierros ? `Kierroksen ${n.kierros} jälkeen` : "Ennen opetusta"), el("p", {}, n.teksti || "(tyhjä vastaus)"))),
    ...(h.tavoite ? [el("li", {}, el("b", {}, "Tavoite"), el("p", {}, h.tavoite))] : []));
}
function opetusnapit(kaynnissa) {
  $("aloita-opetus").disabled = kaynnissa || !tila.paketit; $("keskeyta").hidden = !kaynnissa;
}
async function seuraaOpetusta() {
  historia = tyhjaHistoria();
  opetusnapit(true); piirraOpetusnakyma(true);
  let piirto = 0;
  const lopputila = await seuraa(x => {
    lisaaHistoriaan(historia, x);
    cancelAnimationFrame(piirto); piirto = requestAnimationFrame(() => piirraOpetusnakyma(true));
  });
  if (!lopputila) return;
  cancelAnimationFrame(piirto);
  await paivita(); opetusnapit(false); piirraOpetusnakyma(false);
}
async function seuraaAsennusta() {
  const n = tyonakyma("asennus-tyo");
  await seuraa(x => { if (x.viesti) n.teksti.textContent = x.viesti; });
  await paivita(); if (nyt === "opetus") await piirraOpetus();
}
async function piirraOpetus() {
  $("opetuspaketit").replaceChildren(...(tila.paketit ? [] : [el("aside", {}, el("h2", {}, "Asenna ensin opetuspaketit"),
    el("p", {}, "Opettamiseen tarvitaan kolme avointa Python-pakettia: torch laskee, transformers avaa mallin ja peft lisää LoRA-osan. Ne menevät tämän ohjelman omaan kansioon. Varaa levytilaa muutama gigatavu."),
    el("div", { class: "napit" }, el("button", { onclick: e => tee(e.target, async () => { await hae("tyo", { tyyppi: "asenna" }); await seuraaAsennusta(); }) }, "Asenna")),
    el("div", { class: "tyo", id: "asennus-tyo", hidden: true }))]));
  opetusnapit(false);
  if (kesken("asenna")) return seuraaAsennusta();
  if (kesken("hienosaada")) return seuraaOpetusta();
  const vanha = await hae("opetushistoria");
  if (vanha) { historia = tyhjaHistoria(); vanha.tapahtumat.forEach(x => lisaaHistoriaan(historia, x)); piirraOpetusnakyma(false); }
}
lomake("opetuslomake", async () => { await hae("tyo", { tyyppi: "hienosaada", kierrokset: +$("kierrokset").value }); await seuraaOpetusta(); });
$("keskeyta").onclick = e => tee(e.target, () => hae("keskeyta", {}));

/* ---------- Vienti ---------- */
async function seuraaVientia() {
  const n = tyonakyma("vienti-tyo"), kohdat = [...$("vientivaiheet").children];
  $("vie").disabled = true; $("vienti-valmis").hidden = true;
  kohdat.forEach(k => { k.className = ""; });
  const lopputila = await seuraa(x => {
    if (x.viesti) n.teksti.textContent = x.viesti;
    if (x.tyyppi === "vaihe") kohdat.forEach((k, i) => { k.className = i < x.nro - 1 ? "tehty" : i === x.nro - 1 ? "kesken" : ""; });
    if (x.tyyppi === "valmis") kohdat.forEach(k => { k.className = "tehty"; });
  });
  n.sulje(); $("vie").disabled = false;
  if (lopputila) { await paivita(); $("vienti-valmis").hidden = lopputila !== "valmis"; }
}
async function piirraVienti() {
  $("vie").disabled = !tila.opetettu || !tila.ollama.kaynnissa;
  if (!tila.opetettu) ilmoita("Opeta malli ensin edellisessä vaiheessa.");
  $("vienti-valmis").hidden = !tila.oma.asennettu;
  $("vie").textContent = tila.oma.asennettu ? "Vie uudelleen" : "Vie Ollamaan";
  if (kesken("vie")) await seuraaVientia();
}
$("vie").onclick = () => tee(null, async () => { await hae("tyo", { tyyppi: "vie" }); await seuraaVientia(); });

/* ---------- Vertailu ---------- */
// Sisältö lasketaan kahdessa osassa, koska ne voivat vetää eri suuntiin: jos malli alkaa kieltäytyä
// liian helposti, jälkimmäinen paranee ja edellinen huononee.
const eiTietoa = r => r.oikea.endsWith("Lähde: -");
const MITTARIT = [
  ["Löytää vastauksen, kun se on lauseissa", "sisalto", r => !eiTietoa(r)],
  ["Myöntää, ettei tiedä, kun tietoa ei ole", "sisalto", eiTietoa],
  ["Merkitsee lähteen oikein", "lahde", () => true],
  ["Käyttää täsmälleen pyydettyä muotoa", "muoto", () => true],
];
async function piirraKoetulos() {
  const t = await hae("koetulos");
  $("koetulos").hidden = !t;
  if (!t) return;
  $("koepalkit").replaceChildren(...MITTARIT.map(([nimi, m, mukana]) => {
    const rivit = t.rivit.filter(mukana);
    return el("div", {}, el("h3", {}, nimi), ...["perus", "oma"].map(k => {
      const oikein = rivit.filter(r => r.vastaukset[k][m]).length;
      return el("div", { class: "rata " + k }, el("div", { class: "vali" },
        el("div", { class: "palkki", style: `width:${oikein / rivit.length * 100}%` }), el("b", {}, `${oikein} / ${rivit.length}`)));
    }));
  }));
  const vastaus = v => { const puutteet = [["sisalto", "sisältö"], ["lahde", "lähde"], ["muoto", "muoto"]].filter(([m]) => !v[m]).map(p => p[1]);
    return el("td", {}, v.teksti || "(tyhjä)", el("small", {}, puutteet.length ? "✗ väärin: " + puutteet.join(", ") : "✓ kaikki oikein")); };
  $("koetaulu").replaceChildren(el("tr", {}, ...["Malli luki", "Alkuperäinen malli", "Opetettu malli"].map(x => el("th", {}, x))),
    ...t.rivit.map(r => el("tr", {}, el("td", {}, r.viesti.replace("Muistiinpanot:\n", ""), el("small", {}, "Oikea vastaus: " + r.oikea.replace("Vastaus: ", "").replace("\n", ", "))),
      vastaus(r.vastaukset.perus), vastaus(r.vastaukset.oma))));
}
async function seuraaKoetta() {
  $("aja-koe").disabled = true;
  await seuraa(x => { if (x.tyyppi === "koe") $("koetila").textContent = `${x.malli === "oma" ? "Opetettu" : "Alkuperäinen"} malli: kysymys ${x.nro} / ${x.kaikkiaan}`; });
  $("koetila").textContent = ""; $("aja-koe").disabled = false;
  await paivita(); await piirraKoetulos();
}
async function piirraVertailu() {
  $("aja-koe").disabled = !tila.oma.asennettu;
  if (!tila.oma.asennettu) ilmoita("Vie opetettu malli Ollamaan ennen vertailua.");
  await piirraKoetulos();
  if (kesken("arvioi")) await seuraaKoetta();
}
$("aja-koe").onclick = () => tee(null, async () => { await hae("tyo", { tyyppi: "arvioi" }); await seuraaKoetta(); });
lomake("nelikko-lomake", async () => {
  const kysymys = $("nelikko-kysymys").value;
  if (!tila.oma.asennettu) throw new Error("Vie opetettu malli Ollamaan ennen vertailua.");
  if (!kysymys.trim()) throw new Error("Kirjoita ensin kysymys.");
  const ruudut = [["perus", false, "Alkuperäinen, ei lauseita"], ["oma", false, "Opetettu, ei lauseita"], ["perus", true, "Alkuperäinen ja lauseet"], ["oma", true, "Opetettu ja lauseet"]]
    .map(([malli, rag, nimi]) => { const p = el("p", {}, "…"); return { malli, rag, p, laatikko: el("div", { class: rag && malli === "oma" ? "paras" : "" }, el("h3", {}, nimi), p) }; });
  $("nelikko").replaceChildren(...ruudut.map(r => r.laatikko)); $("nelikko").hidden = false;
  for (const r of ruudut) {       // peräkkäin, jotta Ollama pitää yhden mallin kerrallaan muistissa
    let teksti = "";
    await kysy({ kysymys, malli: r.malli, rag: r.rag }, x => { if (x.tyyppi === "teksti") r.p.textContent = (teksti += x.teksti).trimStart(); });
  }
});

/* ---------- Käyttö ---------- */
function piirraKaytto() {
  const valinnat = (id, nimi, vaihdot, oletus) => {
    const ennen = document.querySelector(`input[name=${nimi}]:checked`)?.value;
    $(id).replaceChildren($(id).firstElementChild, ...vaihdot.map(([arvo, teksti, pois]) =>
      el("label", {}, el("input", { type: "radio", name: nimi, value: arvo, disabled: pois, checked: arvo === (ennen || oletus), onchange: kenttanimi }), teksti)));
  };
  valinnat("taitovalinta", "taito", Object.entries(tila.taidot), "vastaa");
  valinnat("mallivalinta", "kayttomalli", [["oma", tila.oma.asennettu ? "Opetettu malli" : "Opetettu malli (vie se ensin Ollamaan)", !tila.oma.asennettu], ["perus", "Alkuperäinen malli"]],
    tila.oma.asennettu ? "oma" : "perus");
  kenttanimi();
}
const valittu = nimi => document.querySelector(`input[name=${nimi}]:checked`)?.value;
function kenttanimi() {
  const kysymys = valittu("taito") === "vastaa";
  $("kayttokysymys-nimi").textContent = kysymys ? "Kysymys" : "Aihe, jolla lauseet haetaan";
  $("kayttokysymys").placeholder = kysymys ? "Mitä isoäidille ei saa tarjota?" : "isoäiti";
}
lomake("kayttolomake", async () => {
  const kysymys = $("kayttokysymys").value.trim(), taito = valittu("taito");
  if (!kysymys) throw new Error("Kirjoita ensin kysymys tai aihe.");
  const teksti = el("p", { class: "vastausteksti" }, "…"), lahteet = el("ol"), kehote = el("pre", { class: "kehote" });
  const vuoro = el("div", { class: "vuoro" }, el("p", { class: "kysytty" }, taito === "vastaa" ? kysymys : `${tila.taidot[taito]}: ${kysymys}`), teksti,
    el("details", {}, el("summary", {}, "Mitä taustalla tapahtui?"), el("p", {}, "1. Haku löysi nämä lauseet:"), lahteet, el("p", {}, "2. Niistä koottiin tämä kehote, ja malli jatkoi sitä:"), kehote));
  $("keskustelu").prepend(vuoro);
  let kertynyt = "";
  try {
    await kysy({ kysymys, taito, malli: valittu("kayttomalli") }, x => {
      if (x.tyyppi === "kehote") {
        piirraKehote(kehote, x.kehote);
        lahteet.replaceChildren(...x.osumat.map(o => el("li", {}, `${o.teksti} (${luku(o.samankaltaisuus)})`)));
        if (!x.osumat.length) lahteet.replaceWith(el("p", { class: "tyhja" }, "Yksikään lause ei ollut tarpeeksi lähellä."));
      }
      if (x.tyyppi === "teksti") teksti.textContent = (kertynyt += x.teksti).trimStart();
    });
    $("kayttokysymys").value = ""; kayty.add("kaytto"); piirraKartta();
  } catch (e) { vuoro.remove(); throw e; }
});

/* ---------- Koodin näyttäminen ---------- */
const KOODIOTSIKOT = { tallenna: "tallennus", vektorit: "vektorien teko", samankaltaisuus: "vertailu", hae: "haku", viesti: "viestin kokoaminen", kehote: "kehotteen kokoaminen",
  esimerkit: "neljä esimerkkiä yhdestä parista", opeta: "opetussilmukka", sulauta: "sulautus", vie: "vienti Ollamaan", arvostele: "vastauksen tarkistus" };
for (const paikka of document.querySelectorAll("[data-koodi]")) {
  const nimi = paikka.dataset.koodi, pre = el("pre", { tabindex: 0 });
  const d = el("details", {}, el("summary", {}, "Näytä koodi: " + KOODIOTSIKOT[nimi]), pre);
  d.addEventListener("toggle", () => { if (d.open && !pre.textContent) tee(null, async () => { const k = await hae("koodi?nimi=" + nimi); pre.textContent = `# ${k.tiedosto}\n${k.koodi}`; }); });
  paikka.append(d);
}

const SIVUT = {
  alku: async () => { piirraAlku(); if (kesken("lataa")) await seuraaLatausta(); },
  lauseet: piirraLauseet, vektorit: piirraVektorit, vastaus: piirraVastaus, esimerkit: piirraEsimerkit,
  opetus: piirraOpetus, vienti: piirraVienti, vertailu: piirraVertailu, kaytto: piirraKaytto,
};
let koko = 0;
addEventListener("resize", () => { clearTimeout(koko); koko = setTimeout(() => {
  if (nyt === "vektorit" && valmiit.length) piirraLausekartta(valmiit);
  if (nyt === "opetus" && historia) piirraVirhe();
}, 150); });
addEventListener("hashchange", avaaSivu);
avaaSivu();
