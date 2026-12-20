// Bannière de profil : l'image d'un animé (bannière AniList, sinon affiche) ou l'un de ses fan arts publiés.
// Affichée en haut de « Mon compte », de la page d'un ami et du profil public. Pas d'envoi d'image libre.
import { supabase } from "./supabase.js";
import { A, byId, titleOf, hdUrl, norm } from "./data.js";
import { ME } from "./state.js";
import { esc } from "./ui.js";
import { toast } from "./toast.js";
import { fanartUrl, listFanarts } from "./fanart-api.js";
import { scanImage, NSFW } from "./nsfw.js";
import { tooYoungYear } from "./profile.js";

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
  if (b.banner === "u") return b.upload_path ? uploadUrl(b.upload_path) : "";
  return b.fanart_path ? fanartUrl(b.fanart_path) : "";
}
// Image personnelle : stockage privé, lien signé (valable une heure).
const signed = new Map();
function uploadUrl(path) {
  if (!signed.has(path)) signed.set(path, supabase.storage.from("banners").createSignedUrl(path, 3600).then(r => (r.data && r.data.signedUrl) || "").catch(() => ""));
  return signed.get(path);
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
  const st = editable && b && b.banner === "u" ? b.upload_status : null;
  const pos = posOf(b);
  box.innerHTML = (src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" draggable="false" style="object-position:${pos[0]}% ${pos[1]}%">` : "")
    + (st === "pending" ? `<span class="pb-st">⏳ En vérification : visible seulement par toi pour l'instant</span>` : "")
    + (editable ? `<span class="pb-act">${src ? `<button type="button" class="btn sm" data-banner="move" aria-label="Repositionner">↕<span class="pb-long"> Repositionner</span></button>` : ""}<button type="button" class="btn sm" data-banner="pick">🖼️ ${src ? `Changer<span class="pb-long"> la bannière</span>` : "Ajouter une bannière"}</button>${b && b.banner ? `<button type="button" class="btn sm" data-banner="remove">Retirer</button>` : ""}</span>` : "");
  const img = box.querySelector("img"); if (img) img.onerror = () => { img.remove(); box.classList.add("empty"); };
  if (editable) box.onclick = async e => {
    const k = e.target.closest("[data-banner]"); if (!k) return;
    if (k.dataset.banner === "move") return reposition(box, pos, onChange);
    if (k.dataset.banner === "pick") openPicker(async (v, uploaded) => { if (!uploaded) await save(v); onChange && onChange(); });
    else if (confirm("Retirer ta bannière ?")) { await save(null); onChange && onChange(); }
  };
}

const posOf = b => { const m = /^(\d+) (\d+)$/.exec((b && b.banner_pos) || ""); return m ? [+m[1], +m[2]] : [50, 50]; };

/** Mode « repositionner » : on fait glisser l'image (souris ou doigt) pour choisir la partie visible. */
function reposition(box, start, onChange) {
  const img = box.querySelector("img"); if (!img) return;
  let [x, y] = start;
  box.classList.add("moving");
  const act = box.querySelector(".pb-act"), old = act.innerHTML;
  act.innerHTML = `<button type="button" class="btn sm primary" data-mv="ok">✓ Enregistrer</button><button type="button" class="btn sm" data-mv="cancel">Annuler</button>`;
  const hint = document.createElement("span"); hint.className = "pb-hint"; hint.textContent = "Fais glisser l'image pour choisir la partie visible"; box.appendChild(hint);
  const apply = () => { img.style.objectPosition = `${x}% ${y}%`; };
  let drag = null;
  const room = () => {   // débordement de l'image (en px) de chaque côté, selon son format et celui de la bannière
    const bw = box.clientWidth, bh = box.clientHeight, k = Math.max(bw / img.naturalWidth, bh / img.naturalHeight);
    return [img.naturalWidth * k - bw, img.naturalHeight * k - bh];
  };
  const down = e => { if (e.target.closest("button")) return; drag = { px: e.clientX, py: e.clientY, x, y, r: room() }; box.setPointerCapture(e.pointerId); e.preventDefault(); };
  const move = e => {
    if (!drag) return;
    const [rx, ry] = drag.r;
    if (rx > 1) x = Math.round(Math.min(100, Math.max(0, drag.x - (e.clientX - drag.px) / rx * 100)));
    if (ry > 1) y = Math.round(Math.min(100, Math.max(0, drag.y - (e.clientY - drag.py) / ry * 100)));
    apply();
  };
  const up = () => { drag = null; };
  const stop = () => {
    box.classList.remove("moving"); hint.remove(); act.innerHTML = old;
    box.removeEventListener("pointerdown", down); box.removeEventListener("pointermove", move); box.removeEventListener("pointerup", up); box.removeEventListener("pointercancel", up);
    box.onclick = saved;
  };
  box.addEventListener("pointerdown", down); box.addEventListener("pointermove", move); box.addEventListener("pointerup", up); box.addEventListener("pointercancel", up);
  const saved = box.onclick;
  box.onclick = async e => {
    const b = e.target.closest("[data-mv]"); if (!b) return;
    if (b.dataset.mv === "cancel") { [x, y] = start; apply(); stop(); return; }
    const { error } = await supabase.from("profiles").update({ banner_pos: `${x} ${y}` }).eq("user_id", ME.user.id);
    if (error) { toast(/banner_pos|42703|PGRST204/.test(error.message + error.code) ? "Le repositionnement sera disponible après la mise à jour de la base de données (script 20261219020000)." : "La position n'a pas pu être enregistrée."); return; }
    toast("Position enregistrée"); stop(); onChange && onChange();
  };
}

async function save(banner) {
  const { error } = await supabase.from("profiles").update({ banner, ...(banner ? { banner_pos: null } : {}) }).eq("user_id", ME.user.id);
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
    <nav class="tabs2"><a href="#" data-tab="anime" class="on">🎬 Animés</a><a href="#" data-tab="fa">🎨 Mes fan arts</a><a href="#" data-tab="up">📷 Mon image</a></nav>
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
  const showUpload = () => {
    if (tooYoungYear(ME.profile && ME.profile.birth_year)) { grid.innerHTML = `<p class="hint">🔒 Envoyer une image est réservé aux 15 ans et plus.</p>`; return; }
    grid.innerHTML = `<div class="pb-up"><p>Choisis une image (JPG, PNG ou WebP). Tu pourras ensuite la faire glisser pour choisir la partie visible.</p>
      <label class="btn primary" for="pbFile">📷 Choisir une image</label><input type="file" id="pbFile" accept="image/jpeg,image/png,image/webp" hidden>
      <p class="hint">L'image est d'abord analysée sur ton appareil, puis vérifiée par l'équipe de modération : tu la vois tout de suite, les autres membres la verront une fois validée. Pas de contenu choquant, sexuel ou violent, ni de photo d'une autre personne sans son accord.</p>
      <p class="pb-msg" id="pbMsg"></p></div>`;
    grid.querySelector("#pbFile").onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      const msg = grid.querySelector("#pbMsg");
      try { msg.textContent = "Préparation et analyse de l'image…"; await uploadBanner(f); dlg.close(); onPick(null, true); }
      catch (err) { msg.textContent = err.message === "nsfw" ? "🤖 L'analyse automatique a repéré une image inappropriée : elle ne peut pas servir de bannière."
        : err.message === "format" ? "Format non pris en charge : choisis un JPG, PNG ou WebP." : err.message === "trop_lourd" ? "Image trop lourde (15 Mo maximum)."
        : /banners|bucket|submit_banner|PGRST202|42883/i.test(err.message || "") ? "L'envoi d'image sera disponible après la mise à jour de la base de données (script 20261219010000)."
        : "L'image n'a pas pu être envoyée. Réessaie dans un instant."; }
    };
  };
  let tab = "anime"; showAnime();
  let t; q.oninput = () => { clearTimeout(t); t = setTimeout(showAnime, 150); };
  dlg.addEventListener("click", async e => {
    const tb = e.target.closest("[data-tab]");
    if (tb) { e.preventDefault(); tab = tb.dataset.tab; dlg.querySelectorAll("[data-tab]").forEach(x => x.classList.toggle("on", x === tb)); q.hidden = tab !== "anime"; tab === "anime" ? showAnime() : tab === "fa" ? showFanarts() : showUpload(); return; }
    if (e.target.closest("[data-x]") || e.target === dlg) return dlg.close();
    if (e.target.closest("a[href^='#/']")) return dlg.close();
    const it = e.target.closest(".pb-it"); if (!it) return;
    try { await onPick(it.dataset.v); dlg.close(); } catch { /* message déjà affiché */ }
  });
  dlg.addEventListener("close", () => dlg.remove());
}

/** Réduit l'image (1600 px au plus), l'analyse, l'envoie, puis fait de l'image la bannière (en vérification). */
async function uploadBanner(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("format");
  if (file.size > 15 * 1024 * 1024) throw new Error("trop_lourd");
  const bmp = await createImageBitmap(file);
  // image entière, réduite à 1600 px au plus : on choisit ensuite la partie visible en la faisant glisser
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height)), W = Math.round(bmp.width * k), H = Math.round(bmp.height * k);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  c.getContext("2d").drawImage(bmp, 0, 0, W, H);
  bmp.close && bmp.close();
  const ai = await scanImage(c);
  if (ai && ai.score >= NSFW.BLOCK) throw new Error("nsfw");
  let blob = await new Promise(r => c.toBlob(r, "image/webp", 0.85));
  if (!blob || blob.type !== "image/webp") blob = await new Promise(r => c.toBlob(r, "image/jpeg", 0.86));
  const path = `${ME.user.id}/${Date.now()}.${blob.type === "image/webp" ? "webp" : "jpg"}`;
  const up = await supabase.storage.from("banners").upload(path, blob, { contentType: blob.type, upsert: false });
  if (up.error) throw up.error;
  const { error } = await supabase.rpc("submit_banner", { p_path: path, p_ai: ai ? ai.score : null });
  if (error) { await supabase.storage.from("banners").remove([path]); throw error; }
  // anciennes images du membre : supprimées
  const { data } = await supabase.storage.from("banners").list(ME.user.id, { limit: 100 });
  const old = (data || []).map(f => `${ME.user.id}/${f.name}`).filter(p => p !== path);
  if (old.length) await supabase.storage.from("banners").remove(old);
  toast("📷 Bannière envoyée : visible par toi tout de suite, par les autres après vérification");
}
/** Supprime les images de bannière du membre (avant suppression du compte). */
export async function removeAllBanners(userId) {
  const { data } = await supabase.storage.from("banners").list(userId, { limit: 100 });
  if (data && data.length) await supabase.storage.from("banners").remove(data.map(f => `${userId}/${f.name}`));
}
