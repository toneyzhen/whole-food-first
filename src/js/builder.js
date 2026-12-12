/* ---------------- plan list ---------------- */
const GRIP = `<svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true" fill="currentColor">
  <circle cx="2.5" cy="3" r="1.5"/><circle cx="7.5" cy="3" r="1.5"/><circle cx="2.5" cy="8" r="1.5"/>
  <circle cx="7.5" cy="8" r="1.5"/><circle cx="2.5" cy="13" r="1.5"/><circle cx="7.5" cy="13" r="1.5"/></svg>`;
// The plan is an object whose key order is the display order, so reordering = rebuilding it.
function setOrder(keys){
  const next = {};
  keys.forEach(k => { if (k in plan) next[k] = plan[k]; });
  Object.keys(plan).forEach(k => { if (!(k in next)) next[k] = plan[k]; });
  plan = next;
}
/* ---------------- meals ---------------- */
const kcalOf = (k, g) => BY[k].n[IDX.kcal] * g / 100;
const BREAKFASTY = /oat|cereal|granola|muesli|bread|bagel|muffin|yogurt|milk|kefir|juice|bran/i;
// A first guess at where a food belongs; anything not obviously breakfast or a snack goes to
// lunch or dinner: a meat or fish main to whichever has fewer mains, the rest to whichever
// has fewer calories so far.
function guessMeal(k){
  const f = BY[k];
  if (f.cat === "Fruit" || f.cat === "Nuts & seeds") return 3;
  if (f.cat === "Eggs" || f.cat === "Dairy alternatives"
      || ((f.cat === "Dairy" || f.cat === "Grains & starches") && BREAKFASTY.test(f.name))) return 0;
  return null;
}
// The same food can sit in several meals (oats at breakfast and again at lunch), so meals[k] is a
// split: meal index -> grams. plan[k] stays the day's total for that food, which is all the
// coverage panel, suggestions and solver need. Older data stored one meal index per food.
const MEAL_IDS = ["0", "1", "2", "3"];
// rough calorie shares of breakfast, lunch, dinner and snacks, used to place a solved day's foods
const MEAL_SHARE = [0.25, 0.30, 0.35, 0.10];
const SPLIT_AT = 2.2;   // servings: a guessed portion bigger than this is split over two meals
// splits for every food in p: keep m's split (an old single index counts as the whole amount),
// scaled to p's total if they disagree; guess a meal for the rest
function fillMeals(p, m){
  const out = {}, kc = [0, 0, 0, 0], mains = [0, 0, 0, 0];
  const put = (k, i, g) => { (out[k] = out[k] || {})[i] = (out[k][i] || 0) + g;
    kc[i] += kcalOf(k, g); if (isMain(k)) mains[i]++; };
  for (const k in p){
    const v = m && m[k];
    if (Number.isInteger(v) && MEALS[v]){ put(k, v, p[k]); continue; }
    if (!v || typeof v !== "object") continue;
    const parts = MEAL_IDS.filter(i => +v[i] > 0), sum = parts.reduce((a, i) => a + +v[i], 0);
    parts.forEach(i => put(k, +i, +v[i] * p[k] / sum));
  }
  // Foods with no meal yet (a solved day, older data) are placed so the day reads like meals:
  // mains first, then the biggest foods, each into the meal furthest below its calorie share,
  // and a portion over SPLIT_AT servings goes in two pieces (three cups of milk: breakfast and a
  // snack, not all at breakfast).
  const goal = MEAL_SHARE.map(s => s * Object.keys(p).reduce((a, k) => a + kcalOf(k, p[k]), 0));
  const room = i => goal[i] - kc[i];
  const rest = Object.keys(p).filter(k => !(k in out))
    .sort((a, b) => isMain(b) - isMain(a) || kcalOf(b, p[b]) - kcalOf(a, p[a]));
  // a meal marked eaten is closed: a guessed food goes to the next open meal
  const open = i => !locked.has(i) ? i : [1, 2, 0, 3].find(x => !locked.has(x)) ?? i;
  for (const k of rest){
    if (isMain(k)){   // one main each for lunch and dinner, then by calories
      put(k, open(mains[1] !== mains[2] ? (mains[1] < mains[2] ? 1 : 2) : room(1) >= room(2) ? 1 : 2), p[k]);
      continue;
    }
    const g0 = guessMeal(k);
    // where this kind of food goes: breakfast foods to breakfast (then a snack), fruit and nuts to
    // snacks (then breakfast), everything else to lunch or dinner
    const opts = g0 === 0 ? [0, 3] : g0 === 3 ? [3, 0] : [1, 2];
    const pieces = p[k] > SPLIT_AT * BY[k].serv
      ? [Math.round(p[k] / 2 / 5) * 5, 0].map((g, j, a) => j ? p[k] - a[0] : g) : [p[k]];
    let used = null;
    for (const g of pieces){
      // first choice of its kind unless that meal is already well past its share; a second piece
      // goes to the other meal of its kind
      const i = used !== null ? opts.find(x => x !== used)
              : g0 !== null ? (room(opts[0]) > -0.3 * goal[opts[0]] ? opts[0] : opts[1])
              : room(1) >= room(2) ? 1 : 2;
      const j = open(i); put(k, j, g); used = j;
    }
  }
  // keep the plan's own order for display: rebuild out in p's key order
  const ordered = {}; for (const k in p) ordered[k] = out[k];
  return ordered;
}
// Set one meal's portion of a food (0 removes it) and keep plan[k] equal to the sum.
function setPortion(k, i, g){
  meals = fillMeals(plan, meals);
  const s = Object.assign({}, meals[k]);
  if (g >= 0.5) s[i] = g; else delete s[i];
  const total = Object.values(s).reduce((a, b) => a + b, 0);
  if (total >= 0.5){ plan[k] = total; meals[k] = s; } else { delete plan[k]; delete meals[k]; }
}
// Foods in meal i, in display order. Rows are ordered by rowOrder ("food@meal" tokens), not by
// plan's key order: with oats at breakfast and lunch, plan has one place for oats, so lunch could
// never put anything above it. Rows rowOrder doesn't list yet (new ones) follow, in plan order.
function mealRows(i){
  const pos = new Map(rowOrder.map((x, n) => [x, n])), keys = Object.keys(plan);
  const at = k => pos.has(k + "@" + i) ? pos.get(k + "@" + i) : rowOrder.length + keys.indexOf(k);
  return keys.filter(k => meals[k] && meals[k][i] > 0).sort((a, b) => at(a) - at(b));
}
// The list is a token sequence: "#i" opens meal i, then one "food@meal" token per row. Drag and
// arrow keys both edit this sequence, then it is written back to meals, rowOrder and plan order in
// one place. A row moved into a meal that already has that food merges into it.
function mealTokens(){
  meals = fillMeals(plan, meals);
  const t = [];
  MEALS.forEach((_, i) => { t.push("#" + i); mealRows(i).forEach(k => t.push(k + "@" + i)); });
  return t;
}
function applyTokens(t){
  const old = fillMeals(plan, meals), next = {}, keys = [], order = [];
  let cur = 0;
  t.forEach(x => {
    if (x[0] === "#"){ cur = +x.slice(1); return; }
    const [k, from] = x.split("@"), g = old[k] && old[k][from];
    if (!(g > 0)) return;
    if (!next[k]){ next[k] = {}; keys.push(k); }
    if (!next[k][cur]) order.push(k + "@" + cur);
    next[k][cur] = (next[k][cur] || 0) + g;
  });
  meals = Object.assign(old, next);
  rowOrder = order;
  setOrder(keys);
}
// rowOrder from outside (storage, saved day, link, backup): a short list of well-formed tokens
const cleanOrder = o => Array.isArray(o)
  ? [...new Set(o.filter(x => typeof x === "string" && /^[A-Za-z0-9_-]{1,40}@[0-3]$/.test(x)).slice(0, 400)
      .map(x => { const [k, i] = x.split("@"); return renamed(k) + "@" + i; }))] : [];
function mealHeader(i, kcal, empty, tools){
  const t = !tools ? "" : `<span class="mtools">${empty ? "" : `<button class="mini" data-savemeal="${i}"
      title="Save this meal with its portions, to add again in one tap">Save</button>`}<button class="mini"
      data-lock="${i}" aria-pressed="${locked.has(i)}" title="Already eaten: Auto-solve keeps it exactly">Eaten</button></span>`;
  return `<div class="mealhd${tools && locked.has(i) ? " eaten" : ""}" data-meal="${i}"><span>${MEALS[i]}${t}</span>
    <span class="mk">${empty ? "" : Math.round(kcal) + " kcal"}</span></div>`
    + (empty ? `<div class="mealempty">Nothing yet</div>` : "");
}

function renderPlan(){
  dropLocksFromBefore();
  meals = fillMeals(plan, meals);
  const keys = Object.keys(plan);
  const box = document.getElementById("planlist");
  if (!keys.length){
    box.innerHTML = `<p class="empty">Nothing added yet. Search above, let <b>Auto-solve</b> build a
      complete day for you, or <button class="mini" id="btn-sample">Try a sample day</button></p>`;
  } else {
    box.innerHTML = MEALS.map((_, i) => {
      const mk = mealRows(i);
      return mealHeader(i, mk.reduce((a, k) => a + kcalOf(k, meals[k][i]), 0), !mk.length, true) + mk.map(k => {
      const f = BY[k], g = meals[k][i];
      // grams: one decimal under 10 g (salt and spices come in 0.5 g steps); servings: up to 2 decimals
      const amt = inGrams ? (g < 10 ? +g.toFixed(1) : Math.round(g)) : +(g / f.serv).toFixed(2);
      return `<div class="prow" data-k="${k}" data-m="${i}">
        <button class="grip" data-grip="${k}@${i}" title="Drag to reorder"
          aria-label="Move ${f.name}, now in ${MEALS[i]}. Use the up and down arrow keys to move it.">${GRIP}</button>
        <span><span class="pname">${f.name}</span>${novaTag(f)}
          <span class="pmeta">1 serving = ${f.sl} (${+f.serv.toFixed(1)} g) · ${Math.round(g)} g ·
            ${Math.round(f.n[IDX.kcal]*g/100)} kcal</span></span>
        <span style="display:flex;align-items:center;gap:7px">
          <span class="amt">
            <button data-step="-1" title="One less serving (${f.serv} g)"
              aria-label="Remove one serving of ${f.name} at ${MEALS[i]}, ${f.serv} grams">&minus;</button>
            <span class="amtfield"><input type="number" data-sv value="${amt}" inputmode="decimal"
              min="0" max="${inGrams ? Math.round(50 * f.serv) : 50}" step="${inGrams ? 5 : 0.25}"
              aria-label="${inGrams ? "Grams" : "Servings"} of ${f.name} at ${MEALS[i]} (one serving is ${f.sl}, ${+f.serv.toFixed(1)} g)"><span
              class="u">${inGrams ? "g" : "srv"}</span></span>
            <button data-step="1" title="One more serving (${f.serv} g)"
              aria-label="Add one serving of ${f.name} at ${MEALS[i]}, ${f.serv} grams">+</button>
          </span>
          <button class="del" data-del aria-label="Remove ${f.name} from ${MEALS[i]}">&times;</button>
        </span></div>`;
      }).join("");
    }).join("");
  }
  // pin the order just shown: new rows keep their place, removed rows don't linger
  rowOrder = MEALS.flatMap((_, i) => mealRows(i).map(k => k + "@" + i));
  if (!replacing) undoDay = null;   // any other change ends the chance to undo
  document.getElementById("undobar").hidden = !undoDay;
  if (undoDay) document.getElementById("undotext").textContent = undoDay.what + ".";
  renderCoverage();
  renderRecent();
  renderSavedMeals();
  renderCompare();
  persistLocal();
}

/* ---------------- search ---------------- */
const search = document.getElementById("search"), results = document.getElementById("results");
let cursor = -1, hits = [];
// Lower is better. With 1,600+ foods a word like "chicken" matches dozens of forms, so: names that
// start with the query, your own foods, everyday foods (uncommon ones sink, never hidden), less
// processed (NOVA 1 before 3), cooked
// before raw meat or fish weights and dry grains or beans, then shorter (more generic) names.
function searchRank(f, words){
  const n = f.name.toLowerCase(), w0 = words[0];
  let r = n.length / 100;
  if (!words.every(w => n.includes(w))) r += 100;                       // matched only by category or tag
  if (!n.startsWith(w0)) r += new RegExp("[\\s(,-]" + w0.replace(/[^a-z0-9]/g, "")).test(n) ? 6 : 20;
  // the query names the food itself ("Brown rice", "Ground beef", "Salmon, cooked"), not a dish made
  // from it ("Rice noodles"): the last word before the first comma
  const head = n.split(",")[0].trim().split(/\s+/).pop();
  if (words.some(w => head === w || head === w + "s" || head + "s" === w)) r -= 7;
  if (f.custom) r -= 5;
  if (f.common === 0) r += 8;
  r += ((f.nova || 1) - 1) * 2;
  if (/\braw\b/.test(n) && (f.cat === "Meat & poultry" || f.cat === "Seafood")) r += 6;
  if (/\bdry\b/.test(n) && (f.cat === "Grains & starches" || f.cat === "Legumes & soy")) r += 4;
  if (/\bcanned\b/.test(n) && !words.includes("canned")) r += 4;
  return r;
}
function runSearch(){
  const q = search.value.trim().toLowerCase();
  if (!q){ results.hidden = true; search.setAttribute("aria-expanded","false"); return; }
  const words = q.split(/\s+/);
  const all = FOODS.filter(f => words.every(w => f.name.toLowerCase().includes(w)
    || f.cat.toLowerCase().includes(w) || (w.length >= 4 && (f.tags || "").includes(w))));
  hits = all.map(f => [searchRank(f, words), f]).sort((a, b) => a[0] - b[0]).map(x => x[1]).slice(0, 40);
  cursor = hits.length ? 0 : -1;
  results.innerHTML = hits.length
    ? hits.map((f,i) => `<button class="res${i === 0 ? " cursor" : ""}" data-add="${f.k}"
        role="option" aria-selected="${i === 0}" id="res-${i}"><span>${f.name}${novaTag(f)}</span>
        <small>${f.cat} &middot; ${f.sl}</small></button>`).join("")
    : `<p class="empty">No food matches &ldquo;${esc(q)}&rdquo;.</p>`;
  results.hidden = false;
  search.setAttribute("aria-expanded","true");
  syncCursor();
}
function syncCursor(){
  [...results.querySelectorAll(".res")].forEach((c, i) => {
    c.classList.toggle("cursor", i === cursor);
    c.setAttribute("aria-selected", String(i === cursor));
  });
  if (cursor >= 0) search.setAttribute("aria-activedescendant", "res-" + cursor);
  else search.removeAttribute("aria-activedescendant");
}
// Adds to the meal picked next to search: a new row there, or more of the row already there.
// Every way of adding a food comes through here, so it also keeps the recent-foods list.
function addFood(k, grams){
  meals = fillMeals(plan, meals);
  const have = (meals[k] && meals[k][addMeal]) || 0;
  setPortion(k, addMeal, have + (grams != null ? grams : BY[k].serv));
  recent = [k, ...recent.filter(x => x !== k)].slice(0, RECENT_MAX);
  renderPlan();
}
// Recent foods: one tap to add again, since most days reuse the same foods. Stored with the day
// (persistLocal); entries from outside go through cleanRecent like any other food key.
const RECENT_MAX = 6;
let recent = [];
// Amount boxes show servings, or grams for people who weigh their food (stored either way in grams).
let inGrams = false;
function showUnits(){
  const b = document.getElementById("btn-grams");
  b.setAttribute("aria-pressed", String(inGrams));
  document.getElementById("unitname").textContent = inGrams ? "grams" : "servings (0.5, 1.25\u2026 work)";
}
document.getElementById("btn-grams").addEventListener("click", () => { inGrams = !inGrams; showUnits(); renderPlan(); });
// Clearing or replacing the day (a saved day, a solved day, a shared link) can be undone until the
// next change: replaceDay keeps the day it replaced, and any other renderPlan forgets it.
let undoDay = null, replacing = false;
// keepLocks: the new day still holds the eaten meals (a solved day built around them)
function replaceDay(p, m, order, what, keepLocks){
  undoDay = {plan, meals, rowOrder, locked: new Set(locked), what};
  plan = p; meals = m; rowOrder = order;
  if (!keepLocks) locked = new Set();
  replacing = true; renderPlan(); replacing = false;
}
document.getElementById("btn-undo").addEventListener("click", () => {
  const d = undoDay; if (!d) return;
  plan = d.plan; meals = d.meals; rowOrder = d.rowOrder; locked = d.locked;
  noteRemoved({}); renderPlan();
});
// Meals marked eaten: Auto-solve keeps them exactly and plans only the open meals. They hold for
// the day they were set: lockDay is the date of the last lock, and dropLocksFromBefore clears them
// once that date has passed (a phone tab can stay open for days without reloading).
let locked = new Set(), lockDay = "";
const today = () => new Date().toDateString();
const dropLocksFromBefore = () => { if (locked.size && lockDay !== today()) locked = new Set(); };
// Saved meals: a usual breakfast with your own portions, added again in one tap.
let savedMeals = [];
const MEALS_MAX = 30;
const cleanSavedMeals = list => (Array.isArray(list) ? list : []).slice(0, MEALS_MAX)
  .map(x => x && typeof x === "object" ? {name: cleanText(x.name) || "Meal", foods: knownOnly(x.foods)} : null)
  .filter(x => x && Object.keys(x.foods).length);
function saveMeal(i){
  const foods = {};
  mealRows(i).forEach(k => { foods[k] = Math.round(meals[k][i] * 10) / 10; });
  if (!Object.keys(foods).length) return;
  const name = cleanText(prompt("Name this meal (it is saved with these portions)", MEALS[i]));
  if (!name) return;
  savedMeals = savedMeals.filter(x => x.name !== name).concat([{name, foods}]).slice(-MEALS_MAX);
  renderSavedMeals(); renderCompare(); persistLocal();
}
function renderSavedMeals(){
  const box = document.getElementById("mealsrow");
  box.hidden = !savedMeals.length;
  box.innerHTML = `<span class="k">Meals</span>` + savedMeals.map((m, j) => `<button data-usemeal="${j}"
      title="Add ${esc(m.name)} to the meal picked above">${esc(m.name)}</button><button class="x" data-dropmeal="${j}"
      aria-label="Delete saved meal ${esc(m.name)}">&times;</button>`).join("");
}
document.getElementById("mealsrow").addEventListener("click", e => {
  const u = e.target.closest("[data-usemeal]"), d = e.target.closest("[data-dropmeal]");
  if (u){
    const m = savedMeals[+u.dataset.usemeal]; if (!m) return;
    for (const k in m.foods){ meals = fillMeals(plan, meals);
      setPortion(k, addMeal, ((meals[k] && meals[k][addMeal]) || 0) + m.foods[k]); }
    renderPlan();
  } else if (d){ savedMeals.splice(+d.dataset.dropmeal, 1); renderSavedMeals(); renderCompare(); persistLocal(); }
});
// Compare two versions of one meal against the rest of today: what's in it now, or a saved meal.
function withMeal(slot, foods){
  const m = JSON.parse(JSON.stringify(fillMeals(plan, meals))), p = Object.assign({}, plan);
  for (const k in m) if (m[k][slot]){
    p[k] -= m[k][slot]; delete m[k][slot];
    if (p[k] < 0.5){ delete p[k]; delete m[k]; }
  }
  for (const k in foods){ p[k] = (p[k] || 0) + foods[k]; m[k] = m[k] || {}; m[k][slot] = (m[k][slot] || 0) + foods[k]; }
  return {p, m};
}
function renderCompare(){
  const card = document.getElementById("cmpcard");
  card.hidden = !savedMeals.length;
  if (card.hidden) return;
  const fill = (id, html) => { const s = document.getElementById(id), was = s.value; s.innerHTML = html;
    if ([...s.options].some(o => o.value === was)) s.value = was; return s; };
  const slot = +fill("cmp-slot", MEALS.map((m, i) => `<option value="${i}">${m}</option>`).join("")).value;
  const opts = `<option value="now">What's in it now</option>`
    + savedMeals.map((m, j) => `<option value="${j}">${esc(m.name)}</option>`).join("");
  const aS = fill("cmp-a", opts), bS = fill("cmp-b", opts);
  if (aS.value === bS.value) bS.value = aS.value === "now" ? "0" : "now";   // two different options
  const a = aS.value, b = bS.value;
  const foodsOf = v => v === "now" ? Object.fromEntries(mealRows(slot).map(k => [k, meals[k][slot]])) : savedMeals[+v].foods;
  const cols = [a, b].map(v => { const e = evaluate(withMeal(slot, foodsOf(v)).p); return {v, e}; });
  const row = (label, f) => `<tr><td>${label}</td>${cols.map(c => `<td>${f(c.e)}</td>`).join("")}</tr>`;
  const names = list => list.length ? list.map(n => META[n] ? META[n].label : n).join(", ") : "&mdash;";
  document.getElementById("cmpout").innerHTML = `<div class="tblwrap"><table class="cmp"><thead><tr><th></th>
    <th>A</th><th>B</th></tr></thead><tbody>
    ${row("Targets met", e => `${TARGETS - e.short.length}/${TARGETS}`)}
    ${row("Calories", e => `${e.kcal} of ${targets().kcal}`)}
    ${row("Still short", e => names(e.short))}
    ${row("Over a limit", e => names(e.over))}
    <tr><td></td>${cols.map((c, j) => `<td>${c.v === "now" ? "" : `<button class="btn ghost" data-cmpuse="${c.v}">Use ${
      j ? "B" : "A"}</button>`}</td>`).join("")}</tr></tbody></table></div>`;
}
["cmp-slot", "cmp-a", "cmp-b"].forEach(id => document.getElementById(id).addEventListener("change", renderCompare));
document.getElementById("cmpout").addEventListener("click", e => {
  const b = e.target.closest("[data-cmpuse]"); if (!b) return;
  const slot = +document.getElementById("cmp-slot").value, m = savedMeals[+b.dataset.cmpuse]; if (!m) return;
  const r = withMeal(slot, m.foods);
  replaceDay(r.p, r.m, rowOrder.slice(), `Put ${m.name} in ${MEALS[slot].toLowerCase()}`, true);
});
const SAMPLE_DAY = {oats: 60, milk: 240, egg: 100, spinach: 150, salmon: 113, sweetpot: 200, almond: 28, lentil: 150};
const cleanRecent = r => Array.isArray(r)
  ? [...new Set(r.filter(k => typeof k === "string").map(renamed))]
      .filter(k => Object.prototype.hasOwnProperty.call(BY, k)).slice(0, RECENT_MAX) : [];
function renderRecent(){
  const box = document.getElementById("recent"), ks = cleanRecent(recent);
  box.hidden = !ks.length;
  // short names ("Black beans" for "Black beans, cooked"), unless two recent foods would then look alike
  const short = k => BY[k].name.split(",")[0];
  const label = k => ks.filter(x => short(x) === short(k)).length > 1 ? BY[k].name : short(k);
  box.innerHTML = `<span class="k">Recent</span>` + ks.map(k =>
    `<button data-recent="${k}" title="${BY[k].name}"
       aria-label="Add one serving of ${BY[k].name} to ${MEALS[addMeal].toLowerCase()}">${label(k)}</button>`).join("");
}
document.getElementById("recent").addEventListener("click", e => {
  const b = e.target.closest("[data-recent]"); if (b) addFood(b.dataset.recent);
});
search.addEventListener("input", runSearch);
search.addEventListener("keydown", e => {
  if (results.hidden || !hits.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp"){
    e.preventDefault();
    cursor = (cursor + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
    syncCursor();
    const el = document.getElementById("res-" + cursor);
    if (el) el.scrollIntoView({block: "nearest"});
  } else if (e.key === "Enter"){
    // no arrow key needed - Enter takes the highlighted hit, or the first one
    e.preventDefault();
    const pick = hits[cursor >= 0 ? cursor : 0];
    if (pick){ addFood(pick.k); search.value = ""; results.hidden = true; hits = []; cursor = -1; }
  } else if (e.key === "Escape"){ results.hidden = true; }
});
document.addEventListener("click", e => {
  if (!e.target.closest(".searchbar")) results.hidden = true;
});
results.addEventListener("click", e => {
  const b = e.target.closest("[data-add]"); if (!b) return;
  addFood(b.dataset.add); search.value = ""; results.hidden = true; search.focus();
});

/* ---------------- plan interactions ---------------- */
// Each row is one meal's portion of a food; its .prow carries data-k (food) and data-m (meal).
const rowOf = el => { const r = el.closest(".prow"); return r && {k: r.dataset.k, m: +r.dataset.m}; };
document.getElementById("planlist").addEventListener("click", e => {
  const lk = e.target.closest("[data-lock]"), sm = e.target.closest("[data-savemeal]");
  if (lk){
    const i = +lk.dataset.lock;
    dropLocksFromBefore();
    if (locked.has(i)) locked.delete(i); else { locked.add(i); lockDay = today(); }
    renderPlan(); rulesChanged();
    const again = planBox.querySelector(`[data-lock="${i}"]`); if (again) again.focus();
    return;
  }
  if (sm) return saveMeal(+sm.dataset.savemeal);
  const s = e.target.closest("[data-step]"), d = e.target.closest("[data-del]");
  const r = (s || d) && rowOf(s || d); if (!r) return;
  const now = meals[r.k][r.m] || 0;
  setPortion(r.k, r.m, d ? 0 : Math.max(0, now + (+s.dataset.step) * BY[r.k].serv));
  renderPlan();
});
const planBox = document.getElementById("planlist");
planBox.addEventListener("keydown", e => {
  const g = e.target.closest("[data-grip]"); if (!g) return;
  if (!["ArrowUp","ArrowDown","Home","End"].includes(e.key)) return;
  e.preventDefault();
  // moving past a meal header moves the food into that meal; index 0 is the first header
  const t = mealTokens(), i = t.indexOf(g.dataset.grip);
  const j = e.key === "Home" ? 1 : e.key === "End" ? t.length - 1
          : i + (e.key === "ArrowUp" ? -1 : 1);
  if (j < 1 || j >= t.length || j === i) return;
  t.splice(j, 0, t.splice(i, 1)[0]);
  // the row now belongs to the meal of the nearest header above it
  const dest = t.slice(0, j).reverse().find(x => x[0] === "#").slice(1);
  applyTokens(t); renderPlan();
  const again = planBox.querySelector(`[data-grip="${g.dataset.grip.split("@")[0]}@${dest}"]`);
  if (again) again.focus();
});
let drag = null;
planBox.addEventListener("pointerdown", e => {
  const g = e.target.closest("[data-grip]"); if (!g || e.button > 0) return;
  e.preventDefault();
  // a touch is captured by the handle automatically; release it, since the row (and the handle
  // with it) moves in the DOM as it is dragged, and the document listeners below do the tracking
  if (g.hasPointerCapture && g.hasPointerCapture(e.pointerId)) g.releasePointerCapture(e.pointerId);
  const row = g.closest(".prow");
  // Listen on the document rather than capturing the pointer: moving the row in the DOM
  // would drop a capture and end the drag after the first step.
  drag = {row, k: g.dataset.grip, startY: e.clientY, moved: false, id: e.pointerId};
  row.classList.add("dragging");
  document.body.classList.add("reordering");
});
document.addEventListener("pointermove", e => {
  if (!drag || e.pointerId !== drag.id) return;
  const y = e.clientY;
  if (Math.abs(y - drag.startY) > 3) drag.moved = true;
  // shift the row under the pointer, comparing against the midpoints of the other rows and the
  // meal headers; starting at 1 keeps every food below the first header
  const kids = [...planBox.children].filter(r => r !== drag.row);
  let before = null;
  for (let i = 1; i < kids.length; i++){ const b = kids[i].getBoundingClientRect();
    if (y < b.top + b.height / 2){ before = kids[i]; break; } }
  if (before !== drag.row.nextElementSibling) planBox.insertBefore(drag.row, before);
  // keep the list in view while dragging near the window edges
  if (y < 40) window.scrollBy(0, -12); else if (y > innerHeight - 40) window.scrollBy(0, 12);
});
function endDrag(){
  if (!drag) return;
  const t = [...planBox.querySelectorAll(".mealhd,.prow")]
    .map(r => r.dataset.k ? r.dataset.k + "@" + r.dataset.m : "#" + r.dataset.meal);
  drag.row.classList.remove("dragging");
  document.body.classList.remove("reordering");
  const changed = t.join() !== mealTokens().join();
  drag = null;
  if (changed){ applyTokens(t); renderPlan(); }
}
document.addEventListener("pointerup", e => { if (drag && e.pointerId === drag.id) endDrag(); });
document.addEventListener("pointercancel", e => { if (drag && e.pointerId === drag.id) endDrag(); });
document.getElementById("planlist").addEventListener("change", e => {
  const i = e.target.closest("[data-sv]"); if (!i) return;
  const r = rowOf(i);
  const v = Math.max(0, parseFloat(String(i.value).replace(",", ".")) || 0), f = BY[r.k];
  setPortion(r.k, r.m, Math.min(50 * f.serv, inGrams ? v : v * f.serv));   // grams stay the stored unit
  renderPlan();
});
document.getElementById("coverage").addEventListener("click", e => {
  const a = e.target.closest("[data-addsrc]");
  if (a){ addFood(a.dataset.addsrc); return; }
  const b = e.target.closest(".info"); if (!b) return;
  const n = b.dataset.note;
  if (openNotes.has(n)) openNotes.delete(n); else openNotes.add(n);
  renderCoverage();
  const again = document.querySelector(`#coverage [data-note="${n}"]`);
  if (again) again.focus();
});
document.getElementById("btn-gapsfirst").addEventListener("click", e => {
  gapsFirst = !gapsFirst;
  e.currentTarget.setAttribute("aria-pressed", String(gapsFirst));
  renderCoverage();
});
document.getElementById("btn-clear").addEventListener("click", () => {
  if (!Object.keys(plan).length) return;
  noteRemoved({}); replaceDay({}, {}, [], "Day cleared");
});
document.getElementById("planlist").addEventListener("click", e => {
  if (e.target.closest("#btn-sample")) replaceDay(Object.assign({}, SAMPLE_DAY), {}, [], "Sample day loaded");
});

