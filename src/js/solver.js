/* ---------------- suggestions ---------------- */
function deficits(p, tg){
  const tot = totals(p); tg = tg || targets();
  const out = {};
  COUNTED.forEach(n => { if (tg[n] && tot[IDX[n]] < tg[n]) out[n] = tg[n] - tot[IDX[n]]; });
  return out;
}
const UNCOMMON_WEIGHT = 0.5;   // foods.json `common: 0`; tuned on the 288-day sweep
function suggest(p, poolKeys, sc, ul, tg, more){
  sc = sc || SCARCE;
  tg = tg || targets(); ul = ul || limits();
  const def = deficits(p, tg), tot = totals(p);
  const names = Object.keys(def);
  if (!names.length) return [];
  const load = ulLoad(p, ul);
  return (poolKeys || FOODS.map(f => f.k))
    // more: a food already in the day can be suggested again (one more serving, within its cap)
    .filter(k => (more ? !p[k] || p[k] + BY[k].serv <= capOf(k) : !p[k]) && !sugOff.has(groupOf(k))).map(k => {
    const f = BY[k], g = f.serv / 100;
    let score = 0; const fixes = [];
    names.forEach(n => {
      const add = f.n[IDX[n]] * g; if (add <= 0) return;
      const frac = Math.min(add, def[n]) / tg[n];
      const severity = 1 + 2.5 * (def[n] / tg[n]);   // far-from-target outranks nearly-there
      score += frac * (0.3 + sc[n] * 6) * severity;
      if (add >= def[n] * 0.5) fixes.push(META[n].label);
    });
    // Under a carb cap, a food that eats much of what's left of the budget crowds out every
    // later choice (keto days used to spend all 30 g on soybeans and edamame first)
    if (ul.netcarb) score *= Math.max(0.05, 1 - netCarbOf(f, f.serv) / Math.max(1, ul.netcarb - load.netcarb));
    // A softer version for every upper limit: a heavily fortified cereal (33 mg iron per 100 g)
    // left no iron room for the calorie top-up, so vegan and vegetarian days stalled near 60%
    // kcal. The 1.5 power spares foods using a small share of the room (a linear discount cost
    // 7-food days their dense picks); chosen by the 288-day sweep in tests/smoke.js.
    // A limit the day is already over can't rule foods out (nearly every food has some sodium, so
    // the panel went empty): rank by how little a serving adds, as a share of the limit.
    for (const n in ul) if (n !== "netcarb")
      score *= load[n] > ul[n]
        ? Math.max(0.05, 1 - ulAmount(f, n, f.serv) / (0.1 * ul[n]))
        : Math.max(0.1, 1 - (ulAmount(f, n, f.serv) / Math.max(1e-9, ul[n] - load[n])) ** 1.5);
    // Prefer foods people actually buy: an uncommon one (beef spleen, starfruit, wheat germ oil)
    // only wins when it closes much more of the gap. Your own foods count as everyday.
    if (f.common === 0) score *= UNCOMMON_WEIGHT;
    // disqualify anything that would push a limit over (one the day is already over is ranked above)
    for (const n in ul) if (load[n] <= ul[n] && load[n] + ulAmount(f, n, f.serv) > ul[n]) score = -1;
    return {k, score, more: !!p[k], fixes: fixes.slice(0, 4), kcal: Math.round(f.n[IDX.kcal] * g)};
  }).filter(s => s.score > 0).sort((a, b) => b.score - a.score).slice(0, 10);
}
document.getElementById("sugchips").innerHTML = GROUPS.map(g =>
  `<button class="chip" data-sugoff="${g}" aria-pressed="false">${g}</button>`).join("");
document.getElementById("sugchips").addEventListener("click", e => {
  const c = e.target.closest("[data-sugoff]"); if (!c) return;
  const g = c.dataset.sugoff;
  if (sugOff.has(g)) sugOff.delete(g); else sugOff.add(g);
  c.setAttribute("aria-pressed", String(sugOff.has(g)));
  persistLocal(); renderSuggestions();
});
// "Foods I have": when the list has any, suggestions and swaps come only from it
let pantry = [];
const cleanPantry = list => (Array.isArray(list) ? [...new Set(list.filter(k => typeof k === "string").map(renamed))] : [])
  .filter(k => Object.prototype.hasOwnProperty.call(BY, k)).slice(0, 60);
// share of the counted targets covered, each capped at 100%: what a swap is judged by
const coverage = (p, tg) => { const t = totals(p);
  return COUNTED.reduce((a, n) => a + (tg[n] ? Math.min(1, t[IDX[n]] / tg[n]) : 0), 0); };
// What adding g grams of k does: the gaps it closes most, calories, and any limit it brings near
function previewOf(k, g, tg, ul){
  const q = Object.assign({}, plan); q[k] = (q[k] || 0) + g;
  const before = totals(plan), after = totals(q), la = ulLoad(q, ul);
  const pc = (t, n) => Math.min(999, Math.round(100 * t[IDX[n]] / tg[n]));
  const gains = COUNTED.filter(n => tg[n] && before[IDX[n]] < tg[n] * 0.995 && after[IDX[n]] > before[IDX[n]])
    .sort((a, b) => (after[IDX[b]] - before[IDX[b]]) / tg[b] - (after[IDX[a]] - before[IDX[a]]) / tg[a]).slice(0, 3)
    .map(n => `${META[n].label} ${pc(before, n)}→${pc(after, n)}%`);
  const near = Object.keys(ul).filter(n => la[n] > 0.9 * ul[n])
    .map(n => `${META[n] ? META[n].label : "net carbs"} at ${Math.round(100 * la[n] / ul[n])}% of its limit`);
  return `<span class="sugwhy">${gains.join(" · ") || "Closes no gap by much"}</span>
    <span class="sugwhy">Calories ${Math.round(before[IDX.kcal])} → ${Math.round(after[IDX.kcal])} of ${Math.round(tg.kcal)}${
      near.length ? " · " + near.join(", ") : ""}</span>`;
}
// Swapping one food (not from an eaten meal) for the best replacement, kept when it covers clearly
// more and leaves no more targets short (more coverage alone once offered lentils -> walnuts, 18 -> 16 met)
const shortCount = (p, tg) => Object.keys(deficits(p, tg)).length;
function swapIdeas(ks, tg, ul){
  const now = coverage(plan, tg), short = shortCount(plan, tg), m = fillMeals(plan, meals), out = [];
  for (const k of Object.keys(plan)){
    if (SEASONING.has(k) || [...locked].some(i => m[k] && m[k][i] > 0)) continue;
    const q = Object.assign({}, plan); delete q[k];
    const s = suggest(q, ks.filter(x => x !== k), null, ul, tg)[0];
    if (!s) continue;
    q[s.k] = BY[s.k].serv;
    const gain = coverage(q, tg) - now;
    if (gain > 0.25 && shortCount(q, tg) <= short) out.push({from: k, to: s.k, gain, q});
  }
  return out.sort((a, b) => b.gain - a.gain).slice(0, 2);
}
function renderSuggestions(){
  const card = document.getElementById("sugcard");
  // the pattern picked in Auto-solve applies here too: keto's carb cap, high-protein's protein target
  const diet = document.getElementById("sv-diet").value, tg = dietTargets(diet);
  const ul = Object.assign({}, limits(), dietCaps(diet)), load = ulLoad(plan, ul);
  const ks = pool(diet, "balanced", avoid).filter(k => !pantry.length || pantry.includes(k));
  const list = suggest(plan, ks, null, ul, tg, true), swaps = swapIdeas(ks, tg, ul);
  const names = document.getElementById("foodnames");
  if (!names.children.length) names.innerHTML = FOODS.map(f => `<option value="${esc(f.name)}">`).join("");
  document.getElementById("pantrychips").innerHTML = pantry.map(k => `<button class="chip" data-unpantry="${k}"
    aria-label="Remove ${esc(BY[k].name)} from foods I have">${esc(BY[k].name)} &times;</button>`).join("");
  const over = Object.keys(ul).filter(n => load[n] > ul[n]).map(n => META[n] ? META[n].label : "Net carbs");
  card.hidden = false;
  document.getElementById("suglist").innerHTML = (over.length
    ? `<p class="rowhint" style="margin-bottom:12px">Your day is over the upper limit for ${over.join(", ")}.
        These suggestions add as little of it as possible.</p>` : "") + (list.length
    ? list.map(s => `<div class="sug">
        <span><span class="sugname">${s.more ? "One more serving of " : ""}${BY[s.k].name}</span>
          <span class="sugwhy">1 &times; ${BY[s.k].sl} &middot; ${s.kcal} kcal</span>
          ${previewOf(s.k, BY[s.k].serv, tg, ul)}</span>
        <button class="btn ghost" data-add="${s.k}">Add</button></div>`).join("")
      + (swaps.length ? `<p class="sughead">Or swap one food</p>` + swaps.map(w => `<div class="sug">
        <span><span class="sugname">${BY[w.from].name} &rarr; ${BY[w.to].name}</span>
          <span class="sugwhy">1 &times; ${BY[w.to].sl} instead &middot; targets met ${
            TARGETS - evaluate(plan, diet).short.length} &rarr; ${TARGETS - evaluate(w.q, diet).short.length}</span>
          <span class="sugwhy">Calories ${Math.round(totals(plan)[IDX.kcal])} → ${Math.round(totals(w.q)[IDX.kcal])} of ${
            Math.round(tg.kcal)}</span></span>
        <button class="btn ghost" data-swap="${w.from}|${w.to}">Swap</button></div>`).join("") : "")
    : (Object.keys(deficits(plan, tg)).length
        ? `<p class="empty">No food left to suggest &mdash; everything that would help is
             switched off above, excluded by your diet rules${pantry.length ? ", or not on your list" : ""}.</p>`
        : `<p class="empty">Nothing left to fix &mdash; every target is met.</p>`));
}
document.getElementById("btn-suggest").addEventListener("click", () => {
  renderSuggestions();
  document.getElementById("sugcard").scrollIntoView({behavior:"smooth", block:"nearest"});
});
document.getElementById("suglist").addEventListener("click", e => {
  const b = e.target.closest("[data-add]"), w = e.target.closest("[data-swap]");
  if (w){
    // the new food takes the old one's (first) meal; Undo brings the old one back
    const [from, to] = w.dataset.swap.split("|"), m = JSON.parse(JSON.stringify(fillMeals(plan, meals)));
    const p = Object.assign({}, plan), mi = Object.keys(m[from] || {0: 1})[0];
    delete p[from]; delete m[from];
    p[to] = (p[to] || 0) + BY[to].serv; m[to] = m[to] || {}; m[to][mi] = (m[to][mi] || 0) + BY[to].serv;
    replaceDay(p, m, rowOrder.slice(), `Swapped ${BY[from].name} for ${BY[to].name}`, true);
    return renderSuggestions();
  }
  if (!b) return;
  addFood(b.dataset.add);
  renderSuggestions();
});
document.getElementById("pantryadd").addEventListener("change", e => {
  const v = e.target.value.trim().toLowerCase(), f = FOODS.find(x => x.name.toLowerCase() === v);
  if (!f) return;   // only a name picked from the list
  if (!pantry.includes(f.k)) pantry = pantry.concat([f.k]).slice(-60);
  e.target.value = ""; persistLocal(); renderSuggestions();
});
document.getElementById("pantrychips").addEventListener("click", e => {
  const c = e.target.closest("[data-unpantry]"); if (!c) return;
  pantry = pantry.filter(k => k !== c.dataset.unpantry); persistLocal(); renderSuggestions();
});

/* ---------------- solver ---------------- */
function pool(diet, style, av){
  const d = DIETS[diet] || DIETS.anything;
  av = av || avoid;
  let ks = FOODS.filter(f => d.cls.includes(f.cls)).map(f => f.k);
  if (d.no)      ks = ks.filter(k => !tagsOf(k).some(t => d.no.includes(t)));
  if (d.rawOnly) ks = ks.filter(k => BY[k].raw);
  // your own foods carry no grain/legume/sugar/red-meat tags, so rule-based patterns skip them
  if (d.no) ks = ks.filter(k => !BY[k].custom);
  if (av && av.size) ks = ks.filter(k => !tagsOf(k).some(t => av.has(t)));
  if (style === "ordinary") ks = ks.filter(k => ORDINARY.has(k));
  return ks;
}
// A net-carb ceiling behaves exactly like an upper limit, so it rides the same machinery.
function dietCaps(diet){
  const d = DIETS[diet] || DIETS.anything;
  return d.netCarbMax ? {netcarb: d.netCarbMax} : {};
}
function dietTargets(diet){
  const d = DIETS[diet] || DIETS.anything, t = targets();
  if (d.proteinPct) t.protein = Math.max(t.protein, d.proteinPct / 100 * t.kcal / 4);
  return t;
}
function capOf(k){ return BY[k].serv * (MAXSERV[k] || CAT_MAXSERV[BY[k].cat] || DEFAULT_MAXSERV); }

function solveDay(opts){
  const {diet, style, seed} = opts, base = opts.base || {};
  const ks = pool(diet, style, opts.avoid), tg = dietTargets(diet),
        ul = Object.assign({}, limits(), dietCaps(diet));
  // eaten meals (base) are fixed: plan the rest against what they leave of each target, limit and
  // the food limit, then add them back unchanged
  const bt = totals(base), bl = ulLoad(base, ul);
  for (const n in tg) if (IDX[n] !== undefined) tg[n] = Math.max(0, tg[n] - bt[IDX[n]]);
  for (const n in ul) ul[n] -= bl[n];
  const maxFoods = Math.max(1, opts.maxFoods - countFoods(base));
  const sc = scarcityFor(ks);
  // a kept day keeps only foods these rules allow (vegan drops the milk); planCard names the rest.
  // The bias's narrower pool ("ordinary") limits new picks only.
  const allowed = new Set(pool(diet, "balanced", opts.avoid)), kept = {};
  for (const k in seed || {}) if (allowed.has(k)) kept[k] = seed[k];
  const keep = new Set(Object.keys(kept));
  // `reserve` stops picking that many foods early, leaving the slots to topUp's energy staples
  const solve = reserve => {
  const p = Object.assign({}, kept), picks = maxFoods - reserve;
  // Alternate: add the food that best closes the remaining gap, then re-tune portions,
  // then look again. Tuning between picks stops the solver from adding a food for a gap
  // that a portion increase would already have closed.
  for (let round = 0; round < maxFoods + 2; round++){
    if (!Object.keys(deficits(p, tg)).length) break;
    if (countFoods(p) < picks){
      const s = suggest(p, mainsFull(p, diet) ? ks.filter(k => !isMain(k)) : ks, sc, ul, tg);
      if (!s.length){ tune(p, tg, ul, sc); break; }
      let pick = s[0];
      if (style === "light"){
        pick = s.slice(0, 4).sort((a, b) =>
          b.score / BY[b.k].serv - a.score / BY[a.k].serv)[0];
      } else if (style === "fewest"){
        pick = s.slice(0, 3).sort((a, b) => b.fixes.length - a.fixes.length)[0];
      }
      p[pick.k] = BY[pick.k].serv;
    }
    tune(p, tg, ul, sc);
    if (countFoods(p) >= picks) break;
  }
  tune(p, tg, ul, sc);
  trimKcal(p, tg);
  swapLeaner(p, tg, ul, ks, sc, diet, keep);
  fitKcal(p, tg, sc, keep);
  topUp(p, tg, ul, ks, maxFoods, diet);
  swapDenser(p, tg, ul, ks, maxFoods, diet, keep);
  roundPortions(p, ul);
  return p;
  };
  // Calories count as a target like any other: a day of seven nutrient-dense foods can max every
  // portion and still sit at 80% of calories. Then also try keeping slots for topUp's staples,
  // and take the day with the least total shortfall.
  let p = solve(0);
  for (let r = 1; r <= 3 && totals(p)[IDX.kcal] < tg.kcal * KCAL_LOW && maxFoods - r >= 3; r++){
    const q = solve(r);
    if (shortfall(q, tg) < shortfall(p, tg) - 1e-9) p = q;
  }
  for (const k in base) p[k] = (p[k] || 0) + base[k];
  return p;
}

// Once nutrients are covered, bring calories up to the target (aiming 1% over, so rounding
// portions to 5 g can't drop it back under). Grow the food that has been scaled up least
// relative to its serving cap, so extra energy is spread across the day instead of piling
// into one food; if nothing can grow and there is room, add an ordinary staple.
// This is the last step, so no later food needs UL_HEADROOM; keep only a sliver of margin for
// the 5 g rounding that follows.
const KCAL_AIM = 1.01, KCAL_MAX = 1.04, TOPUP_UL = 0.97;
function topUp(p, tg, ul, ks, maxFoods, diet){
  const fits = (k, g) => { const load = ulLoad(p, ul);
    for (const n in ul) if (load[n] + ulAmount(BY[k], n, g) > ul[n] * TOPUP_UL) return false;
    return true; };
  // grams of k that close the gap, at most half a serving, in 5 g steps
  const stepFor = (k, gap) => { const f = BY[k], kc = f.n[IDX.kcal];
    return Math.min(Math.max(5, f.serv / 2), Math.ceil(gap / (kc / 100) / 5) * 5); };
  const trimmed = new Set();   // foods cut back to make room under a limit; never grown again
  let fatsAdded = 0;
  for (let it = 0; it < 300; it++){
    const kc = totals(p)[IDX.kcal], gap = tg.kcal * KCAL_AIM - kc;
    if (gap <= 0) return;
    let best = null, bestR = Infinity;
    Object.keys(p).forEach(k => {
      const f = BY[k], kc100 = f.n[IDX.kcal];
      if (SEASONING.has(k) || trimmed.has(k) || kc100 < 20) return;   // salt and near-zero foods can't carry energy
      const g = stepFor(k, gap);
      if (p[k] + g > capOf(k) || kc + kc100 * g / 100 > tg.kcal * KCAL_MAX || !fits(k, g)) return;
      const r = p[k] / capOf(k);
      if (r < bestR){ bestR = r; best = k; }
    });
    const room = countFoods(p) < maxFoods;
    if (!best && room){
      // shortcut: picks the most energy-dense ordinary food in the pool; upgrade to a
      // nutrient-aware choice if top-ups start looking odd
      const staples = ks.filter(k => !(k in p) && BY[k].n[IDX.kcal] >= 60 && !MAXSERV[k]
        && ORDINARY.has(k) && !(isMain(k) && mainsFull(p, diet)))
        .sort((a, b) => BY[b].n[IDX.kcal] * BY[b].serv - BY[a].n[IDX.kcal] * BY[a].serv);
      const add = staples.find(k => fits(k, stepFor(k, gap)));
      if (add){ p[add] = stepFor(add, gap); continue; }
    }
    if (best){ p[best] += stepFor(best, gap); continue; }
    if (makeRoom(p, tg, ul, trimmed)) continue;
    // Last resort, when no staple fits even after making room (keto's carb ceiling is the usual
    // reason): a cooking fat, energy with no carbohydrate, capped at a few tablespoons by
    // MAXSERV. At most two (three on a carb-capped pattern, which runs on fat), so a day doesn't
    // end up with four different oils. Ordinary foods first, then olive oil, then the fats with
    // the least carbohydrate, since under a carb cap even butter's trace can be one gram too many.
    if (room && fatsAdded < ((DIETS[diet] || {}).netCarbMax ? 3 : 2)){
      const carbPerKcal = k => netCarbOf(BY[k], 100) / BY[k].n[IDX.kcal];
      const fat = ks.filter(k => !(k in p) && isOil(BY[k]))
        .sort((a, b) => ORDINARY.has(b) - ORDINARY.has(a) || (b === "oliveoil") - (a === "oliveoil")
          || carbPerKcal(a) - carbPerKcal(b))
        .find(k => fits(k, stepFor(k, gap)));
      if (fat){ p[fat] = stepFor(fat, gap); fatsAdded++; continue; }
    }
    return;
  }
}
// How far a day falls short, added up over every target, calories included: 82% kcal with
// every nutrient met is 0.18; 91% kcal with vitamin C at 98% is 0.11, the better day.
const shortfall = (p, tg) => { const t = totals(p);
  return COUNTED.concat(["kcal"]).reduce((a, n) => a + (tg[n] ? Math.max(0, 1 - t[IDX[n]] / tg[n]) : 0), 0); };
// The mirror of swapLeaner, for a day still short of calories with every slot used and every
// portion at its cap (seven greens, mushrooms and skim yogurt can't reach 1,600 kcal): drop one
// food, let topUp put in an energy staple, keep the swap that cuts the shortfall most.
const KCAL_LOW = 0.95;
function swapDenser(p, tg, ul, ks, maxFoods, diet, keep){
  for (let pass = 0; pass < SWAP_PASSES; pass++){
    if (totals(p)[IDX.kcal] >= tg.kcal * KCAL_LOW || countFoods(p) < maxFoods) return;
    let best = null, bestS = shortfall(p, tg) - 0.01;
    for (const k of Object.keys(p)){
      if (keep.has(k) || SEASONING.has(k)) continue;
      const q = Object.assign({}, p); delete q[k];
      topUp(q, tg, ul, ks, maxFoods, diet);
      const sq = shortfall(q, tg); if (sq < bestS){ best = q; bestS = sq; }
    }
    if (!best) return;
    for (const k in p) delete p[k];
    Object.assign(p, best);
  }
}
// true if no nutrient target is further from met than it was in `before` (a deficits() result)
const noWorseThan = (p, tg, before) =>
  Object.entries(deficits(p, tg)).every(([n, d]) => n in before && d <= before[n] + 1e-9);
// The mirror of topUp: when a small food pool needs many whole servings to close the last gaps,
// calories overshoot and tune() never gets to trim them. Cut whatever portion removes the most
// energy without leaving any nutrient worse off, down to KCAL_AIM.
function trimKcal(p, tg){
  for (let it = 0; it < 300; it++){
    const excess = totals(p)[IDX.kcal] - tg.kcal * KCAL_AIM;
    if (excess <= tg.kcal * (KCAL_MAX - KCAL_AIM)) return;
    const before = deficits(p, tg);
    let best = null, bestG = 0, bestCut = 0;
    for (const k in p){
      const kc100 = BY[k].n[IDX.kcal]; if (kc100 <= 0) continue;
      // never below half a serving, the same floor tune() uses, so a food the user kept stays
      const g = Math.min(p[k] - BY[k].serv / 2, Math.max(5, BY[k].serv / 2),
                         Math.ceil(excess / (kc100 / 100) / 5) * 5);
      if (g <= 0) continue;
      const cut = kc100 * g / 100; if (cut <= bestCut) continue;
      p[k] -= g; const ok = noWorseThan(p, tg, before); p[k] += g;
      if (ok){ best = k; bestG = g; bestCut = cut; }
    }
    if (!best) return;
    p[best] -= bestG;
  }
}
// A day still over its calorie ceiling after trimKcal is calorie-bound: every portion is
// carrying some nutrient. Try dropping one food (never one the user kept) and putting in one
// of the best few replacements instead, re-tuned and re-trimmed; keep the swap that saves the
// most calories without leaving any target worse off. Only runs on these few days, since
// each pass re-solves up to ~40 variants.
// fixed sizes, not a time budget, so a given day always solves the same way (and tests can rely on it)
const SWAP_PASSES = 3, SWAP_CANDS = 3;
function swapLeaner(p, tg, ul, ks, sc, diet, keep){
  for (let pass = 0; pass < SWAP_PASSES; pass++){
    const kcal = totals(p)[IDX.kcal];
    if (kcal <= tg.kcal * KCAL_MAX) return;
    const before = deficits(p, tg);
    let best = null, bestKcal = kcal - tg.kcal * 0.02;   // a swap must save at least 2%
    const consider = r => { const kc = totals(r)[IDX.kcal];
      if (kc < bestKcal && noWorseThan(r, tg, before)){ best = r; bestKcal = kc; } };
    for (const k of Object.keys(p)){
      if (keep.has(k) || SEASONING.has(k)) continue;
      const q = Object.assign({}, p); delete q[k];
      consider(q);   // the food may only have been carrying calories
      const cands = suggest(q, mainsFull(q, diet) ? ks.filter(c => !isMain(c)) : ks, sc, ul, tg)
        .filter(s => s.k !== k).slice(0, SWAP_CANDS);
      for (const s of cands){
        const r = Object.assign({}, q); r[s.k] = BY[s.k].serv;
        tune(r, tg, ul, sc); trimKcal(r, tg);
        consider(r);
      }
    }
    if (!best) return;
    for (const k in p) delete p[k];
    Object.assign(p, best);
  }
}
// Last resort for a calorie-bound day that swapLeaner couldn't fix (carnivore chasing fiber it
// can never reach used 14 foods and landed at 132%): cut whatever costs the targets least per
// calorie saved, down to KCAL_MAX, even if a target ends up shorter. A gap shows in the panel;
// 500 extra kcal a day doesn't. Foods the user kept stay at half a serving or more.
function fitKcal(p, tg, sc, keep){
  sc = sc || SCARCE;
  for (let it = 0; it < 300; it++){
    const t = totals(p), excess = t[IDX.kcal] - tg.kcal * KCAL_MAX;
    if (excess <= 0) return;
    let best = null, bestG = 0, bestV = Infinity;
    for (const k in p){
      const f = BY[k], kc100 = f.n[IDX.kcal];
      if (kc100 <= 0 || SEASONING.has(k)) continue;
      const floor = keep.has(k) ? f.serv / 2 : 0;
      let g = Math.min(Math.max(5, f.serv / 2), Math.ceil(excess / (kc100 / 100) / 5) * 5);
      if (p[k] - g < f.serv / 4) g = p[k] - floor;   // no crumbs: what's left goes too
      if (g <= 0) continue;
      // harm counts only what falls below a target; cutting a surplus is free
      let harm = 0;
      COUNTED.forEach(n => { if (!tg[n]) return;
        const now = Math.min(t[IDX[n]], tg[n]), after = Math.min(t[IDX[n]] - f.n[IDX[n]] * g / 100, tg[n]);
        harm += (now - after) / tg[n] * (0.3 + sc[n] * 6); });
      const v = harm / (kc100 * g / 100);
      if (v < bestV){ bestV = v; best = k; bestG = g; }
    }
    if (!best) return;
    p[best] -= bestG; if (p[best] <= 0.01) delete p[best];
  }
}
// Round portions to 5 g, or 0.5 g for foods served by the gram or two (salt is 1.5 g a serving;
// a 5 g floor put 2 g of sodium in some days). A nutrient the solver filled right up to its
// limit can be tipped over by rounding up, so for any limit that ends up breached, round its
// contributors down instead.
function roundPortions(p, ul){
  const raw = Object.assign({}, p);
  const unit = k => BY[k].serv < 10 ? 0.5 : 5;
  const round = (k, how) => Math.max(unit(k), how(raw[k] / unit(k)) * unit(k));
  for (const k in p) p[k] = round(k, Math.round);
  for (const n in ul){
    const up = Object.keys(p).filter(k => p[k] > raw[k])
      .sort((a, b) => ulAmount(BY[b], n, p[b]) - ulAmount(BY[a], n, p[a]));
    for (const k of up){
      if (ulLoad(p, ul)[n] <= ul[n]) break;
      p[k] = round(k, Math.floor);
    }
  }
}
// A limit is nearly full (often iron, after the solver leaned on soybeans and greens): cut half
// a serving of its biggest contributor, as long as no nutrient target ends up worse off.
function makeRoom(p, tg, ul, trimmed){
  const load = ulLoad(p, ul), before = deficits(p, tg);
  const noWorse = () => noWorseThan(p, tg, before);
  for (const n of Object.keys(ul).filter(n => load[n] > ul[n] * 0.9)){
    const ks = Object.keys(p).sort((a, b) => ulAmount(BY[b], n, p[b]) - ulAmount(BY[a], n, p[a]));
    for (const k of ks){
      const step = Math.max(5, BY[k].serv / 2);
      if (p[k] - step < 5 || ulAmount(BY[k], n, step) <= 0) continue;
      p[k] -= step;
      if (noWorse()){ trimmed.add(k); return true; }
      p[k] += step;
    }
  }
  return false;
}

function tune(p, tg, ul, sc){
  const keys = Object.keys(p);
  for (let it = 0; it < 400; it++){
    const tot = totals(p);
    // worst-covered counted nutrient
    let worst = null, worstR = 1;
    COUNTED.forEach(n => {
      if (!tg[n]) return;
      const r = tot[IDX[n]] / tg[n];
      if (r < worstR){ worstR = r; worst = n; }
    });
    if (!worst) break;
    // best food for it that has room and won't breach a UL
    const load = ulLoad(p, ul);
    let best = null, bestV = 0;
    keys.forEach(k => {
      const f = BY[k], step = Math.max(5, f.serv / 2);
      if (p[k] + step > capOf(k)) return;
      const per = f.n[IDX[worst]] * step / 100;
      if (per <= 0) return;
      for (const n in ul) if (load[n] + ulAmount(f, n, step) > ul[n] * UL_HEADROOM) return;
      const v = per / Math.max(1, f.n[IDX.kcal] * step / 100);
      if (v > bestV){ bestV = v; best = k; }
    });
    if (!best) break;
    p[best] += Math.max(5, BY[best].serv / 2);
    // keep calories near target by trimming the least useful food
    const kc = totals(p)[IDX.kcal];
    if (kc > tg.kcal * 1.04){
      const t2 = totals(p);
      let drop = null, dropV = Infinity;
      keys.forEach(k => {
        const f = BY[k], step = Math.max(5, f.serv / 2);
        if (p[k] - step < f.serv * 0.5) return;
        let harm = 0;
        COUNTED.forEach(n => {
          if (!tg[n]) return;
          const after = t2[IDX[n]] - f.n[IDX[n]] * step / 100;
          if (after < tg[n]) harm += (tg[n] - after) / tg[n] * (0.3 + (sc||SCARCE)[n] * 6);
        });
        if (harm < dropV){ dropV = harm; drop = k; }
      });
      if (drop) p[drop] -= Math.max(5, BY[drop].serv / 2);
    }
  }
}
function evaluate(p, diet){
  const tot = totals(p), tg = dietTargets(diet || "anything");
  const ul = Object.assign({}, limits(), dietCaps(diet || "anything"));
  // calories count toward the TARGETS too, the same way the builder's coverage panel counts them
  const short = COUNTED.concat(["kcal"]).filter(n => tg[n] && tot[IDX[n]] < tg[n] * 0.995);
  const load = ulLoad(p, ul);
  const over = Object.keys(ul).filter(n => load[n] > ul[n] * 1.001);
  const netcarb = Object.keys(p).reduce((a, k) => a + netCarbOf(BY[k], p[k]), 0);
  return {short, over, kcal: Math.round(tot[IDX.kcal]),
    mass: Math.round(Object.values(p).reduce((a,b)=>a+b,0)),
    mn: tot[IDX.Mn], fe: tot[IDX.Fe], netcarb,
    fatPct: tot[IDX.kcal] ? 900 * tot[IDX.fat] / tot[IDX.kcal] : 0,
    proPct: tot[IDX.kcal] ? 400 * tot[IDX.protein] / tot[IDX.kcal] : 0};
}
// A solved day's meals: eaten (locked) meals exactly as they are; everything else (with a kept day's
// own meal choices) placed in the open meals.
function solvedMeals(p, keep){
  const cur = fillMeals(plan, meals), out = {}, rest = {}, restM = {};
  for (const k in p){
    let g = p[k];
    for (const i of locked) if (cur[k] && cur[k][i] > 0){ (out[k] = out[k] || {})[i] = cur[k][i]; g -= cur[k][i]; }
    if (g < 0.5) continue;
    rest[k] = g;
    const own = {}; if (keep && cur[k]) for (const i in cur[k]) if (!locked.has(+i)) own[i] = cur[k][i];
    if (Object.keys(own).length) restM[k] = own;
  }
  const r = fillMeals(rest, restM);
  for (const k in r) for (const i in r[k]) (out[k] = out[k] || {})[i] = (out[k][i] || 0) + r[k][i];
  return out;
}
function planCard(p, opts){
  const built = opts && (opts.seed || opts.base);
  const e = evaluate(p, opts && opts.diet), keys = Object.keys(p), m = built ? solvedMeals(p, !!opts.seed) : fillMeals(p, {});
  const kcalPct = Math.round(100 * e.kcal / targets().kcal), kcalHigh = kcalPct > 105;
  const ok = !e.short.length && !e.over.length && !kcalHigh;
  const dropped = opts && opts.seed ? Object.keys(opts.seed).filter(k => BY[k] && !(k in p)) : [];
  const flags = [];
  if (e.mn > D.softUl.Mn) flags.push(`Manganese ${Math.round(e.mn)} mg`);
  if (e.fe > 25) flags.push(`Iron ${Math.round(e.fe)} mg`);
  return `<div class="card" style="margin-bottom:14px">
    <h3>${ok ? "Complete day" : "Best found"} &mdash; ${countFoods(p)} foods${
      keys.some(k => SEASONING.has(k)) ? " + iodized salt" : ""}</h3>
    ${dropped.length ? `<div class="solvenote" style="padding-top:12px">Left out of your day because these
      rules don't allow them: ${dropped.map(k => BY[k].name).join(", ")}.</div>` : ""}
    <div>${MEALS.map((_, mi) => {
      const mk = keys.filter(k => m[k][mi] > 0);   // a big portion can be split over two meals
      return mk.length ? mealHeader(mi, mk.reduce((a, k) => a + kcalOf(k, m[k][mi]), 0), false)
        + mk.map(k => `<div class="prow"><span>
      <span class="pname">${BY[k].name}</span>${novaTag(BY[k])}
      <span class="pmeta">${Math.round(m[k][mi])} g &middot; ${(m[k][mi]/BY[k].serv).toFixed(1)} × ${BY[k].sl}</span>
      </span><span class="mono" style="font-size:12.5px;color:var(--muted)">${
        Math.round(kcalOf(k, m[k][mi]))} kcal</span></div>`).join("") : "";
    }).join("")}</div>
    <div class="sum four" style="border-bottom:none;border-top:1px solid var(--rule)">
      <div class="sumcell"><span class="k">Targets met</span>
        <span class="v ${ok?"good":"bad"}">${TARGETS - e.short.length}/${TARGETS}</span></div>
      <div class="sumcell"><span class="k">Calories</span><span class="v">${e.kcal}</span></div>
      <div class="sumcell" title="Share of calories from NOVA group 1 (unprocessed or minimally processed) and group 2 (cooking ingredients)">
        <span class="k">Whole food</span><span class="v">${wholeFoodPct(p) === null ? "—" : wholeFoodPct(p) + "%"}</span>
        <span class="sub">${wholeFoodSub(wholeFood(p))}</span></div>
      <div class="sumcell"><span class="k">Weight</span><span class="v">${e.mass} g</span></div>
    </div>
    <div class="solvenote" style="padding-top:12px">Net carbs
      <b>${Math.round(e.netcarb)} g</b> &middot; ${Math.round(e.proPct)}% of calories from
      protein &middot; ${Math.round(e.fatPct)}% from fat.</div>
    ${kcalHigh ? `<div class="solvenote" style="padding-top:12px">Calories ${kcalPct}% of your
      ${targets().kcal} kcal target.</div>` : ""}
    ${e.over.length ? `<div class="solvenote" style="padding-top:12px">Over the limit:
      ${e.over.map(n => META[n] ? META[n].label : n).join(", ")}.</div>` : ""}
    ${e.short.length ? `<div class="solvenote" style="padding-top:12px">Still short:
      ${e.short.map(n => META[n].label).join(", ")}.${
        e.short.includes("B12") && opts.diet === "vegan"
          ? (opts.avoid && opts.avoid.has("fortified")
              ? " <b>Vitamin B12 cannot be closed on a vegan diet from unfortified food</b> \u2014 no\
 unfortified plant food contains it. Switch <b>Fortified foods</b> back on to let a fortified plant milk cover it."
              : " <b>No food in your allowed set supplies vitamin B12.</b> On a vegan diet it has to come\
 from a fortified food or a supplement.") : ""}${
        e.short.length && e.short.every(n => n === "B12")
          ? "" : " Try raising the food limit."}</div>` : ""}
    ${flags.length ? `<div class="solvenote" style="padding-top:4px">Runs high:
      ${flags.join(", ")}.</div>` : ""}
    <div class="btnrow"><button class="btn" data-load='${JSON.stringify(p)}' data-kept="${built ? 1 : ""}" data-keep="${opts && opts.seed ? 1 : ""}">Open in builder</button></div>
  </div>`;
}
// The day a "keep my current day" result was built on: opening that result after the day changed
// would bring back a food you deleted since.
let keptFrom = null;
function readSolveOpts(){
  dropLocksFromBefore();
  const keep = document.getElementById("sv-keep").value === "yes";
  // eaten meals go in as a fixed base; with "keep", the rest of the day is the seed
  const cur = fillMeals(plan, meals), base = {}, rest = {};
  for (const k in plan){
    let b = 0; for (const i of locked) b += (cur[k] && cur[k][i]) || 0;
    if (b > 0) base[k] = b;
    if (plan[k] - b >= 0.5) rest[k] = plan[k] - b;
  }
  keptFrom = keep || locked.size ? JSON.stringify(plan) + [...locked] : null;
  return {diet: document.getElementById("sv-diet").value,
    maxFoods: +document.getElementById("sv-max").value,
    style: document.getElementById("sv-style").value,
    seed: keep ? rest : null, base: locked.size ? base : null,
    avoid: new Set(avoid)};
}
// A result solved under other rules must not be opened as if it followed these (vegan, then a
// yogurt-and-salmon day from before the change), and open suggestions follow the new pattern.
function rulesChanged(){
  const out = document.getElementById("solveout");
  if (out.querySelector("[data-load]")) out.innerHTML = `<p class="rowhint" style="margin:0 0 12px">The
    settings changed, so the earlier results were cleared. Solve again to see days for these rules.</p>`;
  if (!document.getElementById("sugcard").hidden) renderSuggestions();
}
document.getElementById("sv-diet").addEventListener("change", () => { renderScarcity(); poolNote(); rulesChanged(); });
["sv-max", "sv-style", "sv-keep"].forEach(id => document.getElementById(id).addEventListener("change", rulesChanged));
document.getElementById("btn-solve").addEventListener("click", () => {
  const o = readSolveOpts();
  const p = solveDay(o);
  document.getElementById("solveout").innerHTML = planCard(p, o);
});
document.getElementById("btn-solve5").addEventListener("click", () => {
  const o = readSolveOpts();
  // never more foods than the limit you picked; fewer gives other shapes of day
  const variants = [["balanced", 0], ["fewest", 0], ["light", 0], ["ordinary", 0],
                    ["balanced", -1], ["light", -1], ["balanced", -2]];
  const seen = new Set(), out = [];
  variants.forEach(([st, dMax]) => {
    if (out.length >= 5) return;
    const p = solveDay(Object.assign({}, o, {style: st,
      maxFoods: Math.min(o.maxFoods, Math.max(3, o.maxFoods + dMax))}));
    const sig = Object.keys(p).sort().join("|");
    if (seen.has(sig)) return;
    seen.add(sig); out.push(p);
  });
  document.getElementById("solveout").innerHTML = (out.length < 5
    ? `<p class="rowhint" style="margin:0 0 12px">Only ${out.length} different day${out.length === 1 ? "" : "s"}
        fit${out.length === 1 ? "s" : ""} these rules and this food limit.</p>` : "")
    + out.map(p => planCard(p, o)).join("");
});
document.getElementById("solveout").addEventListener("click", e => {
  const b = e.target.closest("[data-load]"); if (!b) return;
  // built on the current day: keep its meals (fillMeals rescales them and places the new foods)
  const kept = !!b.dataset.kept;
  if (kept && JSON.stringify(plan) + [...locked] !== keptFrom){
    document.getElementById("solveout").innerHTML = `<p class="rowhint" style="margin:0 0 12px">Your day
      changed since these were solved, so they were cleared. Solve again to build on it.</p>`;
    return;
  }
  noteRemoved({});
  const p = knownOnly(JSON.parse(b.dataset.load));
  replaceDay(p, kept ? solvedMeals(p, !!b.dataset.keep) : {}, kept ? rowOrder.slice() : [], "Opened the solved day", kept);
  showTab("build");
  window.scrollTo({top: 0, behavior: "smooth"});
});

/* ---------------- allergen / intolerance exclusions ---------------- */
document.getElementById("avoidchips").innerHTML = AVOIDABLE.map(([t, label]) =>
  `<button class="chip" data-avoid="${t}" aria-pressed="false">${label}</button>`).join("");
function poolNote(){
  const diet = document.getElementById("sv-diet").value;
  const n = pool(diet, "balanced", avoid).length;
  const el = document.getElementById("poolnote");
  el.textContent = `${n} of ${FOODS.length} foods available under these rules.`;
  el.className = "avoidnote" + (n < 25 ? " thin" : "");
}
document.getElementById("avoidchips").addEventListener("click", e => {
  const c = e.target.closest("[data-avoid]"); if (!c) return;
  const t = c.dataset.avoid;
  if (avoid.has(t)) avoid.delete(t); else avoid.add(t);
  c.setAttribute("aria-pressed", String(avoid.has(t)));
  poolNote(); renderScarcity(); persistLocal(); rulesChanged();
});

/* ---------------- scarcity sidebar ---------------- */
function renderScarcity(){
  const t = targets();
  const diet = document.getElementById("sv-diet").value;
  const keys = pool(diet, "balanced", avoid);
  const rows = COUNTED.filter(n => t[n])
    .map(n => ({n, c: supplierCount(n, keys, t)})).sort((a, b) => a.c - b.c);
  const max = Math.max(...rows.map(r => r.c));
  document.getElementById("scarcity").innerHTML = rows.map(r => `<div class="nrow ${r.c<=3?"gap":""}">
    <span class="nlabel"><span>${META[r.n].label}</span></span>
    <span><span class="nbar"><i style="width:${100*r.c/max}%"></i></span></span>
    <span class="npct">${r.c}</span></div>`).join("")
    + `<p class="note" style="padding:12px 14px;display:block">Number of the ${keys.length} foods
       allowed by these rules that supply at least 10% of your target per 100 calories. The short bars at the top are why some diets are
       hard to complete: few foods carry them, so the solver weights them heavily.</p>`;
}

