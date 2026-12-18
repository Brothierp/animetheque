// Personnages : index statique (characters.json) + détails chargés en direct depuis l'API AniList.
import { A, byId, norm, loadCatalogue, dataUrl } from "./data.js";

export let CH = [];               // personnages, triés par popularité (nombre de fans AniList)
export const charById = new Map();
export const charsByAnime = new Map();   // id animé → [{ c, role }]
export let TAGS = [], CATS = [], IMG = "";
export const chReady = { loaded: false, full: false, total: 0 };
let p = null, pAll = null;
const fullListeners = new Set();
/** Appelé quand les personnages restants (au-delà des 3 000 premiers) sont chargés. */
export const onCharsComplete = fn => { fullListeners.add(fn); return () => fullListeners.delete(fn); };

const getJSON = url => fetch(url).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
// Texte de recherche préparé à la demande (coûteux à calculer pour 90 000 personnages sur un téléphone).
const HAY = Symbol("hay");
const proto = { get hay() { return this[HAY] || (this[HAY] = norm([this.name, this.native, ...this.alt].join(" "))); } };
function ingest(rows, startRank) {
  let k = 0;
  for (const [id, name, native, img, fav, tags, apps, alt] of rows) {
    if (charById.has(id)) continue;          // jamais de doublon, même avec un fichier ancien en cache
    const c = Object.create(proto);
    Object.assign(c, { id, name, native, img, fav, tags, rank: startRank + k++, alt: alt || [], apps: decodeApps(apps) });
    CH.push(c); charById.set(c.id, c);
    for (const { a, role } of c.apps) {
      if (!charsByAnime.has(a.id)) charsByAnime.set(a.id, []);
      charsByAnime.get(a.id).push({ c, role });
    }
  }
}
function sortByAnime() {
  const order = { M: 0, S: 1, B: 2 };
  for (const l of charsByAnime.values()) l.sort((x, y) => order[x.role] - order[y.role] || x.c.rank - y.c.rank);
}

/** Charge les 3 000 personnages les plus aimés (rapide), puis lance le chargement des autres en arrière-plan. */
export function loadCharacters() {
  if (!p) p = Promise.all([loadCatalogue(), getJSON(dataUrl("/characters.json"))]).then(([, d]) => {
    IMG = d.img; CATS = d.cats; chReady.total = d.total || d.chars.length;
    TAGS = d.tags.map(([cat, label, n], i) => ({ i, cat, label, n }));
    ingest(d.chars, 0); sortByAnime();
    chReady.loaded = true;
  }).catch(e => { p = null; throw e; });
  return p;
}
/** Tous les personnages (≈ 90 000). */
export function loadAllCharacters() {
  if (!pAll) pAll = Promise.all([loadCharacters(), getJSON(dataUrl("/characters-more.json"))]).then(([, d]) => {
    // découpe le traitement pour ne pas figer la page
    return new Promise(res => {
      const rows = d.chars, start = CH.length; let i = 0;
      const step = () => {
        const end = Math.min(rows.length, i + 8000);
        ingest(rows.slice(i, end), start + i); i = end;
        if (i < rows.length) setTimeout(step, 0); else { sortByAnime(); chReady.full = true; fullListeners.forEach(f => f()); res(); }
      };
      step();
    });
  }).catch(e => { pAll = null; throw e; });
  return pAll;
}

const ROLES = ["M", "S", "B"];
/** Apparitions codées « index de l'animé × 4 + rôle (0 principal, 1 secondaire, 2 figurant) ». */
const decodeApps = L => L.map(v => ({ a: A[v >> 2], role: ROLES[v & 3] })).filter(x => x.a);

/** Petit fichier des personnages les plus aimés (accueil), sans charger l'index complet. */
let topP = null;
export function loadTopCharacters() {
  if (!topP) topP = Promise.all([loadCatalogue(), fetch(dataUrl("/characters-top.json")).then(r => r.json())]).then(([, d]) => {
    if (!IMG) IMG = d.img;
    return d.chars.map(([id, name, native, img, fav, apps]) => ({ id, name, native, img, fav, tags: [], alt: [], apps: decodeApps(apps) }));
  }).catch(e => { topP = null; throw e; });
  return topP;
}

/** Personnages d'un animé (fichier découpé, léger). Renvoie [{ c: {id, name, img}, role }]. */
const shardP = new Map();
export function charsOfAnime(anime) {
  if (chReady.full) return Promise.resolve(charsByAnime.get(anime.id) || []);
  const n = anime.rank % 64;
  if (!shardP.has(n)) shardP.set(n, fetch(dataUrl(`/cshards/${n}.json`)).then(r => r.json()).catch(e => { shardP.delete(n); throw e; }));
  return shardP.get(n).then(d => {
    if (!IMG) IMG = d.img;
    return (d.a[anime.rank] || []).map(([id, name, img, role]) => ({ c: { id, name, img }, role: ROLES[role] }));
  });
}

/** URL de l'image ; « b~xx.jpg » signifie « b<id>-xx.jpg » (identifiant retiré pour alléger les fichiers). */
export const imgUrl = (c, size = "large") => {
  if (!c || !c.img) return "";
  if (c.img.startsWith("http")) return c.img;
  return IMG.replace("/medium/", `/${size}/`) + c.img.replace("~", c.id + "-");
};
export const ROLE_FR = { M: "Principal", S: "Secondaire", B: "Figurant" };
/** Un personnage n'est visible que s'il apparaît dans au moins un animé visible (contenu adulte réservé aux majeurs). */
export const visibleApps = (c, adultOk) => c.apps.filter(x => !x.a.adult || adultOk);
export const mainAnime = (c, adultOk) => { const v = visibleApps(c, adultOk); return (v.find(x => x.role === "M") || v[0] || {}).a; };

/** Personnages proches : étiquettes de nature, métier, physique, personnalité en commun. */
export function similarChars(c, n = 14, adultOk = false) {
  const strong = new Set(c.tags.filter(t => !["Genre", "Rôle dans l'histoire", "Signe", "Groupe sanguin", "Âge"].includes(CATS[TAGS[t].cat])));
  if (!strong.size) return [];
  const same = new Set(c.tags), out = [];
  for (const d of CH) {
    if (d.id === c.id || !d.img || !visibleApps(d, adultOk).length) continue;
    let s = 0;
    for (const t of d.tags) if (strong.has(t)) s += 3; else if (same.has(t)) s += 0.5;
    if (s < 3) continue;
    out.push([s - d.rank / 20000, d]);
  }
  return out.sort((x, y) => y[0] - x[0]).slice(0, n).map(x => x[1]);
}

// ---------- Recherche ----------
/** Texte « replié » : sans accents ni ponctuation, et sans voyelles longues japonaises (Shouto = Shoto, Gojou = Gojo, Yuuji = Yuji). */
export const fold = s => norm(s).replace(/ou|oo|uu|aa|ii|ee|oh(?=\s|$)/g, m => m[0]);
const F = Symbol("fold");
function folded(c) {
  if (!c[F]) {
    const name = fold(c.name || ""), alt = fold([c.native, ...c.alt].join(" "));
    c[F] = { name, toks: name.split(" ").filter(Boolean), alt, atoks: alt.split(" ").filter(Boolean) };
  }
  return c[F];
}
const AF = new WeakMap();   // animé → titres repliés
const animeFold = a => { let v = AF.get(a); if (v === undefined) { v = fold([a.romaji, a.english, ...(a.syn || [])].join(" ")); AF.set(a, v); } return v; };

// Vocabulaire des noms (pour corriger les fautes de frappe), reconstruit quand l'index complet arrive.
let vocab = null, vocabSize = 0;
function vocabulary() {
  if (!vocab || vocabSize !== CH.length) { vocab = new Set(); for (const c of CH) for (const t of folded(c).toks) if (t.length >= 3) vocab.add(t); vocabSize = CH.length; }
  return vocab;
}
function close(a, b, max) {   // distance d'édition (Levenshtein) ≤ max ?
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (cur[j] < best) best = cur[j]; }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}
function fuzzyTokens(w) {
  const max = w.length >= 7 ? 2 : 1, out = new Set();
  for (const t of vocabulary()) if (t[0] === w[0] && close(w, t, max)) out.add(t);   // même première lettre : rapide et peu de faux amis
  return out;
}

/** Score d'un mot de la recherche pour un personnage (plus petit = meilleur ; -1 = absent). */
function wordScore(c, w, fz) {
  const f = folded(c);
  if (f.toks.includes(w)) return 0;                                  // mot exact du nom
  if (f.toks.some(t => t.startsWith(w))) return 1;                   // début d'un mot du nom
  if (f.name.includes(w)) return 2;                                  // ailleurs dans le nom
  if (f.atoks.includes(w)) return 0.5;                               // surnom exact (« Kirito », « Endeavor »)
  if (f.atoks.some(t => t.startsWith(w))) return 2.5;                // début d'un autre nom, surnom, nom japonais
  if (f.alt.includes(w)) return 3.5;
  if (w.length >= 3) for (const { a, role } of c.apps) if (animeFold(a).includes(w)) return role === "M" ? 4 : role === "S" ? 4.5 : 5;   // titre de l'animé
  if (fz && fz.size && f.toks.some(t => fz.has(t))) return 6;        // faute de frappe probable
  return -1;
}

/**
 * Recherche de personnages, triée par pertinence puis popularité.
 * Comprend : nom dans n'importe quel ordre (« Gojo Satoru »), début de nom (« todo »), surnoms (« Straw Hat »),
 * variantes d'écriture (Shoto / Shouto), nom de l'animé (« Levi Attack on Titan », « Naruto »), petites fautes (« Kakashy »).
 */
export function searchChars(q, adultOk, limit = Infinity) {
  const all = fold(q).split(" ").filter(Boolean);
  if (!all.length) return null;
  // mots très courts (« D. » de Monkey D. Luffy, « on », « of », « re »…) : facultatifs dès qu'il y a d'autres mots
  let words = all.filter(w => w.length > 2), opt = all.filter(w => w.length <= 2);
  if (!words.length) { words = opt; opt = []; }
  const whole = all.join(" ");
  const run = fuzzy => {
    const fz = fuzzy ? words.map(w => (w.length >= 4 ? fuzzyTokens(w) : null)) : [];
    const out = [];
    for (const c of CH) {
      let s = 0;
      for (let i = 0; i < words.length; i++) { const v = wordScore(c, words[i], fz[i]); if (v < 0) { s = -1; break; } s += v; }
      if (s < 0) continue;
      for (const w of opt) if (wordScore(c, w) < 0) s += 0.5;
      const f = folded(c);
      if (all.length > 1 && (f.name === whole || f.toks.slice().reverse().join(" ") === whole)) s -= 3;   // nom complet exact, dans un sens ou dans l'autre
      out.push([s + 0.6 * Math.log10(c.rank + 10), c]);   // à pertinence proche, les personnages les plus aimés d'abord
    }
    return out;
  };
  let hits = run(false);
  if (hits.length < 8 && words.some(w => w.length >= 4)) {
    const seen = new Set(hits.map(h => h[1].id));
    hits = hits.concat(run(true).filter(h => !seen.has(h[1].id)));
  }
  return hits.filter(h => visibleApps(h[1], adultOk).length)
    .sort((x, y) => x[0] - y[0]).slice(0, limit).map(h => h[1]);
}

// ---------- Détails en direct (AniList) ----------
const cache = new Map();
let extraP = null;
/** Personnages des séries ajoutées à la main (Arcane…) : description française locale, lien vers leur wiki. */
function extraCharacter(id) {
  if (!extraP) extraP = fetch(dataUrl("/extra-chars.json")).then(r => r.json()).catch(e => { extraP = null; throw e; });
  return extraP.then(m => { const x = m[id]; if (!x) throw new Error("extra"); return { id, description: x.d, gender: x.g, siteUrl: x.u, local: true }; });
}
export function fetchCharacter(id) {
  if (cache.has(id)) return cache.get(id);
  // fiches locales (Arcane…) : en priorité, même pour un personnage qui existe aussi sur AniList
  const pr0 = extraCharacter(id).catch(() => { if (id >= 900000000) throw new Error("extra"); return null; })
    .then(x => x || anilistCharacter(id));
  cache.set(id, pr0);
  pr0.catch(() => cache.delete(id));
  return pr0;
}
function anilistCharacter(id) {
  const q = `query($id:Int){ Character(id:$id){ id name{ full native alternative alternativeSpoiler } description gender age bloodType dateOfBirth{ year month day } favourites siteUrl } }`;
  const pr = fetch("https://graphql.anilist.co", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ query: q, variables: { id } }) })
    .then(r => r.json()).then(d => { if (!d.data) throw new Error("anilist"); return d.data.Character; })
    .catch(e => { cache.delete(id); throw e; });
  return pr;
}

/** Description AniList (markdown simplifié) → HTML sûr. Les spoilers ~!…!~ sont floutés, à révéler au clic. */
export function descHTML(md) {
  const esc = s => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  let t = esc(md || "");
  t = t.replace(/~!([\s\S]*?)!~/g, (_, x) => `<span class="spoil" tabindex="0" role="button" aria-label="Spoiler : afficher">${x}</span>`);
  // liens vers un autre personnage AniList → fiche interne ; autres liens → texte simple
  t = t.replace(/\[([^\]]*)\]\(https?:\/\/anilist\.co\/character\/(\d+)[^)]*\)/g, (_, txt, id) => `<a href="#/personnage/${id}">${txt}</a>`);
  t = t.replace(/\[([^\]]*)\]\(https?:\/\/anilist\.co\/anime\/(\d+)[^)]*\)/g, (_, txt, id) => byId.has(+id) ? `<a href="#/anime/${id}">${txt}</a>` : txt);
  t = t.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  t = t.replace(/__([^_\n]+?)__/g, "<b>$1</b>").replace(/\*\*([^*\n]+?)\*\*/g, "<b>$1</b>").replace(/(^|[\s(])_([^_\n]+?)_(?=[\s).,;:!?]|$)/g, "$1<i>$2</i>");
  t = t.replace(/&lt;br\s*\/?&gt;/gi, "\n");
  return t.split(/\n{2,}/).map(par => `<p>${par.replace(/\n/g, "<br>")}</p>`).join("");
}
export const GENDER_FR = g => !g ? "" : /^male$/i.test(g) ? "Homme" : /^female$/i.test(g) ? "Femme" : g;
export const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
