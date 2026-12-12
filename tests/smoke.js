// Smoke test: loads index.html in headless Chromium and runs the solver for every diet pattern.
// Needs Playwright:  npm i -D playwright@1.48.2 && npx playwright install chromium
// Run:               node tests/smoke.js
const { chromium } = require('playwright');
const path = require('path');
const DIETS = ["anything","pescatarian","vegetarian","vegan","paleo","whole30","mediterranean",
               "keto","lowcarb","highprotein","carnivore","raw"];
(async () => {
  const browser = await chromium.launch(); const page = await browser.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  // Google Fonts only styles the page; a slow request stalled a load past the 30 s timeout
  const noFonts = pg => pg.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await noFonts(page);
  await page.goto('file://' + path.resolve(__dirname, '..', 'index.html'));
  for (const diet of DIETS) {
    const r = await page.evaluate(diet => {
      const p = solveDay({diet, maxFoods: 14, style: "balanced", seed: null, avoid: new Set()});
      const e = evaluate(p, diet);
      return {met: TARGETS - e.short.length, total: TARGETS, short: e.short, over: e.over, foods: Object.keys(p).length,
              kcalPct: Math.round(100 * e.kcal / targets().kcal),
              uncommon: Object.keys(p).filter(k => BY[k].common === 0)};
    }, diet);
    console.log(`${diet.padEnd(14)} ${r.met}/${r.total}  foods ${r.foods}  kcal ${r.kcalPct}%` +
      (r.uncommon.length ? `  uncommon: ${r.uncommon.join(', ')}` : '') +
      (r.short.length ? `  short: ${r.short.join(', ')}` : '') + (r.over.length ? `  OVER: ${r.over}` : ''));
    if (r.over.length) errors.push(`${diet}: over an upper limit`);
    // the solver prefers everyday foods (UNCOMMON_WEIGHT); before it, a default day held ~3
    // uncommon ones (mamey sapote, cottonseed oil, goose egg). Carnivore needs organ meats.
    if (diet !== "carnivore" && r.uncommon.length > 1) errors.push(`${diet}: ${r.uncommon.length} uncommon foods`);
    if (r.kcalPct > 105) errors.push(`${diet}: calories ${r.kcalPct}% of target`);
  }
  // Upper limits are a hard rule for every bias and profile, not just the default one.
  // (female 31-50 + raw once put 5 g of iodized salt in the day; ordinary + raw rounded calcium over)
  const breaches = await page.evaluate(DIETS => {
    const out = []; let low7 = 0;
    for (const [sex, age, kcal] of [["male", 40, 2500], ["female", 40, 2000], ["female", 75, 1600]]){
      profile = {sex, age, kcal};
      for (const style of ["balanced", "fewest", "light", "ordinary"])
        for (const maxFoods of [14, 7]) for (const diet of DIETS){
          const p = solveDay({diet, maxFoods, style, seed: null, avoid: new Set()});
          const e = evaluate(p, diet), at = `${sex} ${age} ${kcal} kcal, ${style}, ${maxFoods} foods, ${diet}`;
          if (e.over.length) out.push(`OVER ${at}: ${e.over}`);
          // calories are a ceiling too: carnivore chasing fiber once reached 132% (fitKcal)
          const kcalPct = Math.round(100 * e.kcal / targets().kcal);
          if (kcalPct > 105) out.push(`KCAL ${at}: ${kcalPct}%`);
          if (maxFoods === 7 && kcalPct < 90) low7++;
          // realistic portions: nothing past its serving cap (5 g of rounding allowed), and at
          // most two meat or fish mains outside carnivore
          const big = Object.keys(p).filter(k => p[k] > capOf(k) + 5);
          if (big.length) out.push(`PORTION ${at}: ${big.map(k => `${k} ${p[k]} g`)}`);
          if (diet !== "carnivore" && Object.keys(p).filter(isMain).length > MAX_MAINS) out.push(`MAINS ${at}`);
          // meals: every food's pieces add up to its total, no piece is past SPLIT_AT servings
          // (2-3 servings of a food once all landed in one meal), and lunch and dinner both exist
          const m = fillMeals(p, {}), keys = Object.keys(p);
          const badSum = keys.filter(k => Math.abs(Object.values(m[k]).reduce((a, g) => a + g, 0) - p[k]) > 0.5);
          const tooBig = keys.filter(k => Object.values(m[k]).some(g => g > SPLIT_AT * BY[k].serv + 5));
          if (badSum.length || tooBig.length) out.push(`MEALS ${at}: ${badSum.concat(tooBig)}`);
          if (keys.length >= 6 && ![1, 2].every(i => keys.some(k => m[k][i] > 0))) out.push(`NO LUNCH/DINNER ${at}`);
          if (diet === "carnivore" && keys.some(k => /\b(grain|addedsugar)\b/.test(BY[k].tags))) out.push(`CARNIVORE GRAIN ${at}`);
        }
    }
    // a 7-food day of greens and skim yogurt can max every portion at 70% kcal; swapDenser and the
    // spare-slot retries in solveDay brought these from 68 to 28 of 144 (all at 2,500 kcal)
    if (low7 > 28) out.push(`LOW KCAL: ${low7} of 144 seven-food days under 90% (was 28)`);
    return out;
  }, DIETS);
  console.log(`limit/portion sweep: ${breaches.length} problems`);
  breaches.forEach(b => errors.push(b));

  // Your-own-food input is the one place user text reaches food names, which are put into
  // HTML unescaped everywhere; meal moves rewrite plan order and meals together.
  const unit = await page.evaluate(() => {
    const fails = [], ok = (cond, what) => { if (!cond) fails.push(what); };
    const zeros = () => new Array(ORDER.length).fill(0);
    // a first visit starts empty, with a button for the sample day (it used to load 8 foods unasked)
    ok(!Object.keys(plan).length && document.getElementById("btn-sample"), "first visit isn't an empty day");
    ok(!/[<>"&]/.test(cleanText('Bar<script>alert(1)</script> "x" & <img src=y onerror=z>')),
       "cleanText leaves markup characters");
    ok(normCustom({k: "c-x1", cls: "plant", serv: 10, n: [1, 2]}) === null, "normCustom accepts a short nutrient list");
    ok(normCustom({k: "oats", cls: "plant", serv: 10, n: zeros()}) === null, "normCustom accepts a built-in key");
    ok(normCustom({k: "c-x2", cls: "plant", serv: 0, n: zeros()}) === null, "normCustom accepts a 0 g serving");
    ok(normCustom({k: "c-x3", cls: "alien", serv: 10, n: zeros()}) === null, "normCustom accepts an unknown class");
    const f = normCustom({k: "c-x4", name: "<b>Granola</b>", cls: "plant", serv: 50, tags: "treenut bogus", n: zeros()});
    ok(f && f.name === "Granola" && f.tags === "treenut" && f.custom, "normCustom doesn't clean a valid food");
    const k = knownOnly({oats: 40, nosuchfood: 10, milk: "x", egg: -5});
    ok(JSON.stringify(k) === '{"oats":40}', "knownOnly keeps unknown, non-numeric or negative entries");
    // share links are attacker-controlled: inherited names must not pass, amounts are clamped
    const h = knownOnly(JSON.parse('{"toString":5,"constructor":3,"__proto__":4,"oats":1e9}'));
    ok(JSON.stringify(h) === JSON.stringify({oats: 50 * BY.oats.serv}), "knownOnly lets inherited names or huge amounts through");
    const day = {v: 1, plan: {oats: 40, salmon: 113}, meals: {oats: 0, salmon: 2}, foods: []};
    ok(JSON.stringify(JSON.parse(b64dec(b64enc(JSON.stringify(day))))) === JSON.stringify(day), "share link round trip");
    ok(b64dec(b64enc("Annie’s café")) === "Annie’s café", "share link loses non-ASCII text");
    // moving the first lunch food up one step puts it at the end of breakfast (old single-index
    // meals still load)
    plan = {oats: 40, egg: 50, salmon: 113}; meals = {oats: 0, egg: 0, salmon: 1};
    const t = mealTokens(), i = t.indexOf("salmon@1");
    t.splice(i - 1, 0, t.splice(i, 1)[0]); applyTokens(t);
    ok(meals.salmon[0] === 113 && !meals.salmon[1] && Object.keys(plan).join() === "oats,egg,salmon",
       "moving past a meal header");
    // the same food in two meals: separate rows, plan[k] is the sum, removing one keeps the other,
    // and moving one into the other's meal merges them
    addMeal = 1; addFood("oats");
    ok(meals.oats[0] === 40 && meals.oats[1] === BY.oats.serv && plan.oats === 40 + BY.oats.serv,
       "adding a food already at breakfast to lunch");
    ok(mealTokens().filter(x => x.startsWith("oats@")).length === 2, "two rows for one food");
    const u = mealTokens(), j = u.indexOf("oats@1"), lunch = u.indexOf("#1");
    u.splice(lunch, 0, u.splice(j, 1)[0]); applyTokens(u);   // drag lunch oats up into breakfast
    ok(meals.oats[0] === 40 + BY.oats.serv && !meals.oats[1] && plan.oats === 40 + BY.oats.serv, "merging rows");
    addFood("oats"); setPortion("oats", 0, 0);
    ok(!meals.oats[0] && meals.oats[1] === BY.oats.serv && plan.oats === BY.oats.serv, "removing one meal's row");
    addMeal = 0;
    // reordering inside a meal when a food is also in an earlier meal (oats at breakfast and lunch
    // used to pin lunch oats to the top, so salmon snapped back below it)
    plan = {oats: 80, egg: 50, salmon: 113}; meals = {oats: {0: 40, 1: 40}, egg: 0, salmon: 1}; rowOrder = [];
    const v = mealTokens(), sal = v.indexOf("salmon@1"), lo = v.indexOf("oats@1");
    v.splice(lo, 0, v.splice(sal, 1)[0]); applyTokens(v);
    ok(mealRows(1).join() === "salmon,oats" && mealRows(0).join() === "oats,egg", "reordering within a meal with a shared food");
    // a removed food key still loads as the food that replaced it (days saved before the change)
    ok(Object.values(RENAMED).every(k => Object.prototype.hasOwnProperty.call(BY, k)) &&
       Object.keys(RENAMED).every(k => !Object.prototype.hasOwnProperty.call(BY, k)), "RENAMED points at a missing or live key");
    ok(JSON.stringify(knownOnly({salmon_farmed: 85, salmon: 50})) === JSON.stringify({salmon: 135}), "renamed key in a plan");
    ok(JSON.stringify(cleanMeals({salmon_farmed: {1: 85}})) === JSON.stringify({salmon: {1: 85}}), "renamed key in meals");
    ok(cleanOrder(["salmon_farmed@1", "salmon@1"]).join() === "salmon@1", "renamed key in row order");
    // ultra-processed foods (NOVA 4) are out; a day that used one loads and names what was left out
    ok(FOODS.every(f => f.custom || [1, 2, 3].includes(f.nova) || (f.nova === 4 && f.exc)), "NOVA group 4 food without an exception");
    noteRemoved({oats: 40, potatochips: 28});
    ok(!document.getElementById("removedmsg").hidden &&
       document.getElementById("removedmsg").textContent.includes(REMOVED.potatochips), "removed food not named");
    noteRemoved({});
    ok(/aria-label="NOVA group 1, unprocessed/.test(novaTag(BY.oats)), "badge has no spoken label");
    // a day already over a limit (sodium, with canned food) still gets suggestions; ruling out
    // every food with any sodium used to leave the panel empty
    profile = {sex: "male", age: 40, kcal: 2500};
    const salty = {oats: 80, blackbean_can: 240, tomatosauce: 244, salmon: 113, spinach: 180, cheddar: 56};
    ok(ulLoad(salty, limits()).Na > limits().Na && suggest(salty).length > 0, "no suggestions for a day over a limit");
    // whole-food score: share of calories from NOVA 1-2 (oats 1, cheddar 3)
    const wf = wholeFoodPct({oats: 100, cheddar: 100}), kO = BY.oats.n[IDX.kcal], kC = BY.cheddar.n[IDX.kcal];
    ok(BY.oats.nova === 1 && BY.cheddar.nova === 3 && wf === Math.round(100 * kO / (kO + kC)), "whole-food score");
    ok(wholeFoodPct({}) === null, "whole-food score of an empty day");
    // oil and sugar are NOVA 2, so they count as whole food; the score names their share apart
    const wo = wholeFood({oats: 100, oliveoil: 10, honey: 21});
    ok(wo.oil > 0 && wo.sugar > 0 && wo.pct === 100 && /added fat/.test(wholeFoodSub(wo)) && /sugar/.test(wholeFoodSub(wo)),
       "oil and sugar shares: " + JSON.stringify(wo));
    // your own foods from a link or file: a key listed twice comes in once (a second copy outlived
    // deleting the first and broke search, suggestions and the solver)
    const cf = {k: "c-dup1", name: "Dup", cls: "plant", serv: 30, n: new Array(ORDER.length).fill(1)};
    ok(importFoods([cf, Object.assign({}, cf)]) === 1 && FOODS.filter(f => f.k === "c-dup1").length === 1,
       "a food listed twice was imported twice");
    const savedPlan = plan, realConfirm = window.confirm;
    plan = {oats: 40}; window.confirm = () => true;
    document.querySelector('[data-cfdel="c-dup1"]').click();
    window.confirm = realConfirm;
    ok(!BY["c-dup1"] && !FOODS.some(f => f.k === "c-dup1"), "deleting your own food left a copy behind");
    ok(Object.keys(cleanMeals({oats: {"0": 1e999, "1": 40}}).oats).join() === "1", "cleanMeals let Infinity through");
    plan = savedPlan;
    // restoring a backup only adds: a saved day already here is skipped, a new one is added
    const sc0 = savedCache;
    savedCache = [{id: "local-1", name: "Mine", plan: {oats: 40}, meals: {}, order: [], count: 1}];
    const rm = restoreBackup({app: "the-complete-day",
      saved: [{name: "Mine", plan: {oats: 40}}, {name: "New", plan: {salmon: 113}}]});
    ok(savedCache.map(s => s.name).join() === "Mine,New" && savedCache[0].id === "local-1"
       && /1 saved day, 0 saved meals and 0 foods/.test(rm), "restore: " + rm);
    ok(/isn't a backup/.test(restoreBackup({app: "other"})), "restore accepts another app's file");
    savedCache = sc0;
    // search: every word must match, and the plain cooked everyday food ranks first
    search.value = "chicken breast"; runSearch();
    ok(hits.length && hits.every(f => /chicken/i.test(f.name) && /breast/i.test(f.name)) &&
       !/\braw\b/i.test(hits[0].name) && hits[0].common !== 0, "search ranking");
    search.value = "spleen"; runSearch();   // uncommon foods are never hidden, only ranked lower
    ok(hits.length > 0 && hits.every(f => f.common === 0), "uncommon-only search");
    search.value = "liver"; runSearch();
    ok(hits.length > 0, "uncommon foods findable");
    search.value = ""; runSearch();
    // recent foods: every add moves the food to the front; stored keys are cleaned like any input
    plan = {}; meals = {}; rowOrder = []; recent = [];
    addFood("oats"); addFood("salmon"); addFood("oats");
    ok(recent.join() === "oats,salmon", "recent order");
    ok(cleanRecent(["salmon_farmed", "toString", "oats", 5, "oats"]).join() === "salmon,oats", "cleanRecent");
    plan = {}; meals = {}; rowOrder = []; recent = [];
    // overall nutrient density: averaged % of targets, each capped at 100%; oil scores near zero,
    // and per 100 kcal the leaders are vegetables
    const tg = targets(), dSp = densityOf(BY.spinach, BY.spinach.serv, tg), dOil = densityOf(BY.oliveoil, BY.oliveoil.serv, tg);
    ok(dSp.score > 0 && dSp.score <= 100 && dOil.score < dSp.score && dSp.top.length > 0, "density score");
    document.getElementById("br-nut").value = "density"; document.getElementById("br-basis").value = "kcal";
    brCats.clear(); renderBrowse();
    const lead = [...document.querySelectorAll("#brtable tbody tr")].slice(0, 5).map(r => r.querySelector(".cat").textContent);
    ok(lead.length === 5 && lead.filter(c => c === "Vegetables").length >= 3, "density per 100 kcal leaders: " + lead);
    // categories: any number at once, none meaning all
    // (Eggs has under 40 foods, so the top-40 table must also show Fruit)
    brCats.add("Fruit"); brCats.add("Eggs"); renderBrowse();
    const cats = new Set([...document.querySelectorAll("#brtable tbody .cat")].map(td => td.textContent));
    ok(cats.size === 2 && cats.has("Fruit") && cats.has("Eggs"), "two categories at once: " + [...cats]);
    brCats.clear(); renderBrowse();
    // "Keep my current day": opening the result keeps your meals (oats you put at lunch stay there)
    profile = {sex: "male", age: 40, kcal: 2500};
    plan = {oats: 60, salmon: 113}; meals = {oats: {1: 60}, salmon: {2: 113}}; rowOrder = [];
    const keepSel = document.getElementById("sv-keep");
    document.getElementById("sv-diet").value = "anything"; document.getElementById("sv-max").value = "10";
    keepSel.value = "yes"; document.getElementById("btn-solve").click();
    document.querySelector("#solveout [data-load]").click();
    ok(meals.oats[1] > 0 && !meals.oats[0] && meals.salmon[2] > 0 && Object.keys(plan).length > 2,
       "kept day lost its meals: " + JSON.stringify({oats: meals.oats, salmon: meals.salmon}));
    // a kept result can't be opened once the day has changed: deleting salmon after solving used to
    // bring it back
    plan = {oats: 60, salmon: 113, spinach: 150}; meals = {}; rowOrder = []; renderPlan();
    document.getElementById("btn-solve").click();
    setPortion("salmon", +Object.keys(meals.salmon)[0], 0); renderPlan();
    document.querySelector("#solveout [data-load]").click();
    ok(!("salmon" in plan) && !document.querySelector("#solveout [data-load]"), "a kept result reopened a deleted food");
    keepSel.value = "no"; plan = {}; meals = {}; rowOrder = [];
    // grams mode shows small portions to 0.1 g (1.5 g of salt read "2")
    plan = {iodizedsalt: 1.5}; meals = {}; inGrams = true; renderPlan();
    ok(document.querySelector("#planlist [data-sv]").value === "1.5", "1.5 g shown as " + document.querySelector("#planlist [data-sv]").value);
    inGrams = false; plan = {}; meals = {}; rowOrder = []; renderPlan();
    // the calorie trim never removes a food the user kept
    profile = {sex: "male", age: 40, kcal: 2500};
    const seed = {oliveoil: 10, butter: 10, walnut: 200, peanut: 200, milk: 244};
    const p = solveDay({diet: "anything", maxFoods: 14, style: "balanced", seed, avoid: new Set()});
    ok(Object.keys(seed).every(s => p[s] > 0), "kept foods removed by the solver");
    // ---- a food with no iodine measurement is named, not silently counted as 0 (zeroIodine foods were
    // measured at 0); blank label fields on your own food are remembered
    const noI = FOODS.find(f => !f.custom && !f.n[IDX.I] && !ZERO_I.has(f.k)), zI = FOODS.find(f => ZERO_I.has(f.k));
    plan = {[noI.k]: noI.serv, [zI.k]: zI.serv}; meals = {}; rowOrder = []; renderPlan();
    const iRow = [...document.querySelectorAll("#coverage .nrow")].find(r => r.querySelector('[data-note="I"]'));
    ok(/· 1 not measured/.test(iRow.textContent), "iodine row: " + iRow.textContent.replace(/\s+/g, " ").slice(0, 80));
    ok(normCustom({k: "c-nm1", cls: "plant", serv: 10, nm: ["I", "bogus"], n: zeros()}).nm.join() === "I", "custom blanks");
    // ---- headline: calories left and the biggest gaps; a limit within 10% is named
    ok(/left/.test(document.getElementById("s-kcal-sub").textContent)
       && document.getElementById("s-gaps").textContent.length > 2, "headline cells");
    plan = {iodizedsalt: 0.92 * limits().Na / BY.iodizedsalt.n[IDX.Na] * 100}; meals = {}; rowOrder = []; renderPlan();
    ok(/^Near the limit: Sodium/.test(document.getElementById("covhint").textContent),
       "near-limit hint: " + document.getElementById("covhint").textContent);
    // ---- Fix my gaps: every suggestion previews its effect; "foods I have" narrows the list
    plan = Object.assign({}, SAMPLE_DAY); meals = {}; rowOrder = []; renderPlan();
    document.getElementById("sv-diet").value = "anything"; pantry = []; renderSuggestions();
    const sugs = [...document.querySelectorAll("#suglist .sug")];
    ok(sugs.length && sugs.every(x => /Calories \d+ → \d+ of \d+/.test(x.textContent)), "suggestion preview");
    pantry = ["egg", "lentil", "spinach", "chia"]; renderSuggestions();
    const pk = [...document.querySelectorAll("#suglist [data-add]")].map(x => x.dataset.add);
    ok(pk.length && pk.every(k => pantry.includes(k)), "suggestion outside foods I have: " + pk);
    pantry = [];
    const tgA = dietTargets("anything"), sw = swapIdeas(pool("anything", "balanced", new Set()), tgA, limits());
    ok(sw.every(w => coverage(w.q, tgA) > coverage(plan, tgA) && shortCount(w.q, tgA) <= shortCount(plan, tgA)),
       "a swap that covers less or leaves more targets short");
    if (sw.length){   // apply the best swap, then undo it
      renderSuggestions(); const sb = document.querySelector("#suglist [data-swap]"), [sf, st] = sb.dataset.swap.split("|");
      sb.click();
      ok(!(sf in plan) && plan[st] > 0, "swap not applied");
      document.getElementById("btn-undo").click();
      ok(sf in plan, "undo after a swap");
    }
    document.getElementById("sugcard").hidden = true;
    // ---- saved meals keep their portions and go into the meal picked next to search
    plan = {oats: 60, milk: 240}; meals = {oats: {0: 60}, milk: {0: 240}}; rowOrder = []; renderPlan();
    const realPrompt = window.prompt; window.prompt = () => "Usual breakfast";
    document.querySelector('[data-savemeal="0"]').click(); window.prompt = realPrompt;
    ok(savedMeals.length === 1 && savedMeals[0].foods.oats === 60 && savedMeals[0].foods.milk === 240,
       "saved meal: " + JSON.stringify(savedMeals));
    plan = {}; meals = {}; rowOrder = []; addMeal = 1; renderPlan();
    document.querySelector('#mealsrow [data-usemeal="0"]').click();
    ok(plan.oats === 60 && meals.oats[1] === 60 && plan.milk === 240, "adding a saved meal: " + JSON.stringify(meals));
    addMeal = 0;
    // ---- compare: the saved meal in place of lunch; Use puts it there, Undo takes it back
    plan = {salmon: 113, brownrice: 195}; meals = {salmon: {1: 113}, brownrice: {1: 195}}; rowOrder = []; renderPlan();
    document.getElementById("cmp-slot").value = "1"; renderCompare();
    const use = document.querySelector('#cmpout [data-cmpuse="0"]');
    ok(!document.getElementById("cmpcard").hidden && use, "compare card");
    use.click();
    ok(plan.oats === 60 && meals.oats[1] === 60 && !plan.salmon, "compare Use: " + JSON.stringify(plan));
    document.getElementById("btn-undo").click();
    ok(plan.salmon === 113 && !plan.oats, "undo after compare");
    // ---- eaten meals: Auto-solve keeps breakfast exactly and plans the rest around it
    plan = {oats: 60, milk: 240}; meals = {oats: {0: 60}, milk: {0: 240}}; rowOrder = []; locked = new Set(); renderPlan();
    document.querySelector('[data-lock="0"]').click();
    document.getElementById("sv-keep").value = "no"; document.getElementById("sv-max").value = "10";
    document.getElementById("btn-solve").click();
    document.querySelector("#solveout [data-load]").click();
    const bf = Object.keys(meals).filter(k => meals[k][0] > 0).sort();
    ok(locked.has(0) && bf.join() === "milk,oats" && meals.oats[0] === 60 && meals.milk[0] === 240 && Object.keys(plan).length > 4,
       "eaten breakfast changed: " + JSON.stringify(bf.map(k => [k, meals[k][0]])));
    // a lock from an earlier day is dropped even when the page never reloaded (an open phone tab)
    lockDay = "Mon Jan 01 2001"; renderPlan();
    ok(!locked.size && !document.querySelector('[data-lock="0"][aria-pressed="true"]'), "yesterday's eaten meal still locked");
    // deleting your own food also takes it out of saved meals and Foods I have (both broke the app)
    const gn = new Array(ORDER.length).fill(0); gn[IDX.kcal] = 300;
    importFoods([{k: "c-gran", name: "My granola", cls: "plant", serv: 50, n: gn}]);
    savedMeals = [{name: "Breakfast", foods: {"c-gran": 50, oats: 40}}]; pantry = ["c-gran", "egg"];
    plan = {oats: 40}; meals = {}; rowOrder = []; renderPlan();
    const realConfirm2 = window.confirm; window.confirm = () => true;
    let delOk = true;
    try { document.querySelector('[data-cfdel="c-gran"]').click(); renderSuggestions(); addFood("egg"); } catch (e) { delOk = false; }
    window.confirm = realConfirm2;
    ok(delOk && JSON.stringify(savedMeals[0].foods) === '{"oats":40}' && pantry.join() === "egg",
       "deleted food left in saved meals or foods I have: " + JSON.stringify({savedMeals, pantry}));
    document.getElementById("sugcard").hidden = true; pantry = [];
    locked = new Set(); savedMeals = []; plan = {}; meals = {}; rowOrder = []; renderPlan();
    // a kept day follows the rules picked: vegan without dairy drops your milk, eggs and salmon, and
    // the card names them (they used to ride through, and the day was called complete)
    const vs = {diet: "vegan", maxFoods: 10, style: "balanced", avoid: new Set(["dairy"]),
                seed: {milk: 240, egg: 100, salmon: 113, oats: 60}};
    const vp = solveDay(vs), vok = new Set(pool("vegan", "balanced", vs.avoid)), vcard = planCard(vp, vs);
    ok(Object.keys(vp).every(k => vok.has(k)) && vp.oats > 0, "kept day broke the diet rules: " + Object.keys(vp));
    ok(vcard.includes("Left out of your day") && vcard.includes(BY.salmon.name), "kept foods left out without saying so");
    // "Complete day" means calories fit too: 300 g more oats puts a met day well over its target
    const dp = solveDay({diet: "anything", maxFoods: 14, style: "balanced", seed: null, avoid: new Set()});
    ok(planCard(dp, {diet: "anything"}).includes("Complete day"), "a complete day isn't called complete");
    const fat = Object.assign({}, dp, {oats: (dp.oats || 0) + 300}), fcard = planCard(fat, {diet: "anything"});
    ok(fcard.includes("Best found") && /Calories \d+% of your/.test(fcard), "a day far over its calories called complete");
    // the builder never says "Every target met" past an upper limit (14 g of salt)
    plan = Object.assign({}, dp, {iodizedsalt: 14}); meals = {}; rowOrder = []; renderCoverage();
    ok(/^Over the limit: Sodium/.test(document.getElementById("covhint").textContent),
       "sodium over its limit not in the hint: " + document.getElementById("covhint").textContent);
    plan = {}; meals = {}; rowOrder = [];
    // five options never pass the food limit you picked (they used to add up to 3 more)
    document.getElementById("sv-max").value = "3"; document.getElementById("sv-keep").value = "no";
    document.getElementById("btn-solve5").click();
    const heads = [...document.querySelectorAll("#solveout h3")].map(h => h.textContent);
    ok(heads.length && heads.every(h => +h.match(/(\d+) foods/)[1] <= 3), "five options past the food limit: " + heads);
    ok(heads.length === 5 || /Only \d+ different day/.test(document.getElementById("solveout").textContent),
       "fewer than five options without saying so");
    document.getElementById("sv-max").value = "10";
    // your own foods have no NOVA group: the score leaves them out and says how much that is
    const ug = new Array(ORDER.length).fill(0); ug[IDX.kcal] = 900;
    importFoods([{k: "c-ug1", name: "Mine", cls: "plant", serv: 100, n: ug}]);
    const w2 = wholeFood({oats: 100, "c-ug1": 100});
    ok(w2.pct === 100 && w2.ungraded > 50 && /ungraded/.test(wholeFoodSub(w2)) && wholeFood({"c-ug1": 100}).pct === null,
       "ungraded share: " + JSON.stringify(w2));
    // undo: clearing (or opening another day) can be undone until the next change
    plan = {oats: 40}; meals = {}; rowOrder = []; renderPlan();
    document.getElementById("btn-clear").click();
    const undoShown = !document.getElementById("undobar").hidden && !Object.keys(plan).length;
    document.getElementById("btn-undo").click();
    ok(undoShown && plan.oats === 40 && document.getElementById("undobar").hidden, "undo after clearing the day");
    document.getElementById("btn-clear").click(); addFood("salmon");
    ok(document.getElementById("undobar").hidden, "undo still offered after a new change");
    // grams: with Grams on, the amount boxes show and take grams
    plan = {oats: 40}; meals = {}; rowOrder = []; document.getElementById("btn-grams").click();
    const gbox = document.querySelector("#planlist [data-sv]");
    ok(gbox.value === "40", "grams box shows " + gbox.value);
    gbox.value = "75"; gbox.dispatchEvent(new Event("change", {bubbles: true}));
    ok(plan.oats === 75, "typed 75 g, got " + plan.oats);
    document.getElementById("btn-grams").click(); plan = {}; meals = {}; rowOrder = []; renderPlan();
    // results solved under other rules are cleared when the rules change (vegan opened a salmon day)
    const dietSel = document.getElementById("sv-diet"), setDiet = d => { dietSel.value = d; dietSel.dispatchEvent(new Event("change")); };
    setDiet("anything"); document.getElementById("sv-max").value = "10"; document.getElementById("btn-solve").click();
    setDiet("vegan");
    ok(!document.querySelector("#solveout [data-load]"), "an old result stayed openable after the rules changed");
    setDiet("anything");
    // Fix my gaps follows the pattern: on keto no suggestion may push net carbs past 30 g
    profile = {sex: "male", age: 40, kcal: 2500};
    const kd = solveDay({diet: "keto", maxFoods: 14, style: "balanced", seed: null, avoid: new Set()});
    // without spinach the old top suggestion was squash, +15 g net carbs; this keto day solves the same
    // way every time, so if spinach ever leaves it, the empty-list check below fails loudly
    delete kd.spinach;
    plan = kd; meals = {}; rowOrder = []; renderPlan();
    dietSel.value = "keto"; renderSuggestions();
    const ncOf = q => Object.keys(q).reduce((a, k) => a + netCarbOf(BY[k], q[k]), 0);
    const sk = [...document.querySelectorAll("#suglist [data-add]")].map(b => b.dataset.add);
    ok(sk.length && sk.every(k => ncOf(plan) + netCarbOf(BY[k], BY[k].serv) <= 30 + 1e-6), "keto suggestion past the carb cap: " + sk);
    setDiet("anything"); document.getElementById("sugcard").hidden = true;
    plan = {}; meals = {}; rowOrder = []; renderPlan();
    // a day of only your own foods has no whole-food grade: a dash, not "null%"
    plan = {"c-ug1": 100}; meals = {}; rowOrder = []; renderCoverage();
    ok(document.getElementById("s-whole").textContent === "—", "whole-food cell: " + document.getElementById("s-whole").textContent);
    plan = {}; meals = {}; rowOrder = [];
    return fails;
  });
  console.log(`unit checks: ${unit.length ? unit.join('; ') : 'ok'}`);
  unit.forEach(u => errors.push(u));
  // a day you cleared stays clear after a reload (the sample day used to come back)
  await page.evaluate(() => { plan = {}; renderPlan(); });
  await page.reload();
  if (await page.evaluate(() => Object.keys(plan).length)) errors.push("a cleared day came back after a reload");

  // A phone (375 px, touch): nothing may widen the page (a one-line row of recent foods once
  // stretched the layout grid to 1,200 px), and inputs need 16 px text or iOS zooms on focus.
  const phone = await browser.newPage({viewport: {width: 375, height: 812}, hasTouch: true, isMobile: true});
  phone.on('pageerror', e => errors.push(e.message));
  await noFonts(phone);
  await phone.goto('file://' + path.resolve(__dirname, '..', 'index.html'));
  const mobile = await phone.evaluate(() => {
    ["oats", "salmon", "spinach", "lentil", "almond", "egg", "sweetpot", "milk", "blueberry", "tilapia"].forEach(k => addFood(k));
    // the nutrient summary comes right after today's food, not under saved days and backups
    const covTop = document.querySelector("#p-build .cov").getBoundingClientRect().top;
    const summaryUp = covTop >= document.getElementById("planlist").getBoundingClientRect().bottom
      && covTop < document.getElementById("btn-backup").getBoundingClientRect().top;
    return {summaryUp, wide: document.documentElement.scrollWidth > innerWidth,
            small: [...document.querySelectorAll("input:not([type=checkbox]):not([type=file]),select")]
              .filter(el => el.offsetParent && parseFloat(getComputedStyle(el).fontSize) < 16).map(el => el.id || el.className)};
  });
  console.log(`phone layout: ${mobile.wide ? "WIDER THAN THE SCREEN" : "fits"}, inputs under 16 px: ${mobile.small.length}`);
  if (mobile.wide) errors.push("phone: page wider than the screen");
  if (!mobile.summaryUp) errors.push("phone: the nutrient summary isn't right after today's food");
  if (mobile.small.length) errors.push("phone: inputs under 16 px: " + mobile.small.join(", "));
  await browser.close();
  if (errors.length){ console.error(errors); process.exit(1); }
})();
