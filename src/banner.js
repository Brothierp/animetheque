// Bannière de profil : l'image d'un animé (bannière AniList, sinon affiche) ou l'un de ses fan arts publiés.
// Affichée en haut de « Mon compte », de la page d'un ami et du profil public. Pas d'envoi d'image libre.
import { supabase } from "./supabase.js";
import { A, byId, titleOf, hdUrl, norm } from "./data.js";
import { ME } from "./state.js";
import { esc } from "./ui.js";
import { toast } from "./toast.js";
import { fanartUrl, listFanarts } from "./fanart-api.js";

// ---------- Image d'une bannière ----------
const animeBanner = new Map();
/** Bannière AniList de l'animé (grand format), sinon son affiche. */
function animeImage(id) {
  if (!animeBanner.has(id)) {
    const a = byId.get(id), fallback = hdUrl(a, "large") || "";
    const p = id >= 900000 ? Promise.resolve(fallback)
      : fetch("https://graphql.anilist.co", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ query: "query($id:Int){ Media(id:$id){ bannerImage } }", variables: { id } }) })
        .then(r => r.json()).then(d => (d && d.data && d.data.Media && d.data.Media.bannerImage) || fallback).catch(() => fallback);
    animeBanner.set(id, p);
  }
  return animeBanner.get(id);
}
/** URL de l'image d'une bannière { banner: "a:123" | "f:<id>", fanart_path }. */
export async function bannerSrc(b) {
  if (!b || !b.banner) return "";
  if (b.banner.startsWith("a:")) return animeImage(+b.banner.slice(2));
  return b.fanart_path ? fanartUrl(b.fanart_path) : "";
}
export async function bannersOf(ids) {
  if (!supabase || !ids.length) return new Map();
  const { data, error } = await supabase.rpc("profile_banners", { ids });
  return new Map((error ? [] : data || []).map(r => [r.user_id, r]));
}
export async function publicBanner(name) {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("public_profile_banner", { name });
  return error ? null : (data || [])[0] || null;
}

/** Affiche une bannière dans `box`. editable : boutons pour la choisir (son propre profil). */
export async function paintBanner(box, b, editable = false, onChange = null) {
  if (!box) return;
  const src = await bannerSrc(b);
  if (!box.isConnected) return;
  if (!src && !editable) { box.hidden = true; box.innerHTML = ""; return; }
  box.hidden = false;
  box.className = "pbanner" + (src ? "" : " empty");
  box.innerHTML = (src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer">` : "")
    + (editable ? `<span class="pb-act"><button type="button" class="btn sm" data-banner="pick">🖼️ ${src ? "Changer la bannière" : "Ajouter une bannière"}</button>${b && b.banner ? `<button type="button" class="btn sm" data-banner="remove">Retirer</button>` : ""}</span>` : "");
  const img = box.querySelector("img"); if (img) img.onerror = () => { img.remove(); box.classList.add("empty"); };
  if (editable) box.onclick = async e => {
    const k = e.target.closest("[data-banner]"); if (!k) return;
    if (k.dataset.banner === "pick") openPicker(async v => { await save(v); onChange && onChange(); });
    else if (confirm("Retirer ta bannière ?")) { await save(null); onChange && onChange(); }
  };
}

async function save(banner) {
  const { error } = await supabase.from("profiles").update({ banner }).eq("user_id", ME.user.id);
  if (error) {
    toast(/banner_fanart/.test(error.message) ? "Seul un de tes fan arts publiés (hors 18+) peut servir de bannière."
      : /banner|42703|PGRST204/.test(error.message + error.code) ? "La bannière sera disponible après la mise à jour de la base de données (script 20261219000000)."
      : "La bannière n'a pas pu être enregistrée.");
    throw error;
  }
  toast(banner ? "🖼️ Bannière enregistrée" : "Bannière retirée");
}

// ---------- Choix de la bannière ----------
function openPicker(onPick) {
  const dlg = document.createElement("dialog"); dlg.className = "fb-dlg pb-dlg";
  const mine = [...ME.entries.entries()].filter(([, e]) => e.f || e.r >= 4 || e.s === "watched" || e.s === "watching")
    .sort((x, y) => (y[1].f - x[1].f) || (y[1].r - x[1].r) || y[1].t - x[1].t).map(([id]) => byId.get(id)).filter(a => a && !a.adult);
  dlg.innerHTML = `<h2>Ta bannière</h2><p class="hint">Choisis l'image d'un animé ou l'un de tes fan arts publiés. Elle s'affiche en haut de ton profil, pour toi, tes amis et sur ton profil public.</p>
    <nav class="tabs2"><a href="#" data-tab="anime" class="on">🎬 Animés</a><a href="#" data-tab="fa">🎨 Mes fan arts</a></nav>
    <input type="search" class="pb-q" placeholder="Rechercher un animé…" aria-label="Rechercher un animé">
    <div class="pb-grid" id="pbGrid"></div>
    <div class="pb-f"><button type="button" class="btn" data-x>Annuler</button></div>`;
  document.body.appendChild(dlg); dlg.showModal();
  const grid = dlg.querySelector("#pbGrid"), q = dlg.querySelector(".pb-q");
  const tile = (v, src, label) => `<button type="button" class="pb-it" data-v="${esc(v)}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}<small>${esc(label)}</small></button>`;
  const showAnime = () => {
    const words = norm(q.value).split(" ").filter(Boolean);
    const list = words.length ? A.filter(a => !a.adult && words.every(w => a.hay.includes(w))).slice(0, 36) : (mine.length ? mine : A.filter(a => !a.adult)).slice(0, 36);
    grid.innerHTML = (!words.length && mine.length ? `<p class="hint pb-h">Tes coups de cœur et titres préférés</p>` : "")
      + (list.length ? list.map(a => tile("a:" + a.id, hdUrl(a, "medium"), titleOf(a))).join("") : `<p class="hint">Aucun animé trouvé.</p>`);
  };
  const showFanarts = async () => {
    grid.innerHTML = `<p class="hint">Chargement…</p>`;
    const L = (await listFanarts({ user: ME.user.id, limit: 60 }).catch(() => [])).filter(f => f.status === "approved" && !f.adult);
    grid.innerHTML = L.length ? L.map(f => tile("f:" + f.id, f.url, f.title)).join("")
      : `<p class="hint">Aucun fan art publié pour l'instant. <a href="#/fanarts/publier">Partage un dessin</a> : une fois validé, tu pourras en faire ta bannière.</p>`;
  };
  let tab = "anime"; showAnime();
  let t; q.oninput = () => { clearTimeout(t); t = setTimeout(showAnime, 150); };
  dlg.addEventListener("click", async e => {
    const tb = e.target.closest("[data-tab]");
    if (tb) { e.preventDefault(); tab = tb.dataset.tab; dlg.querySelectorAll("[data-tab]").forEach(x => x.classList.toggle("on", x === tb)); q.hidden = tab !== "anime"; tab === "anime" ? showAnime() : showFanarts(); return; }
    if (e.target.closest("[data-x]") || e.target === dlg) return dlg.close();
    if (e.target.closest("a[href^='#/']")) return dlg.close();
    const it = e.target.closest(".pb-it"); if (!it) return;
    try { await onPick(it.dataset.v); dlg.close(); } catch { /* message déjà affiché */ }
  });
  dlg.addEventListener("close", () => dlg.remove());
}
