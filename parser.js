// Turns a recipe web page into { title, ingredients, steps, ... }.
// Works from the page's own structured recipe data, then falls back to its markup.
(function (root) {
  'use strict';

  const arr = v => v == null ? [] : Array.isArray(v) ? v : [v];
  const decoder = {};
  function makeDoc(html) { return new (root.DOMParser || decoder.DOMParser)().parseFromString(html, 'text/html'); }

  function text(v) {
    if (v == null) return '';
    if (typeof v === 'object') v = v['@value'] || v.name || v.text || '';
    v = String(v);
    // Some sites double-escape, so "&amp;frac12;" needs two passes.
    for (let i = 0; i < 2 && /&[#\w]+;|<[a-z/!]/i.test(v); i++) {
      v = v.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<(br|\/p|\/li|\/div|\/h\d)\b[^>]*>/gi, '\n');
      v = makeDoc('<body>' + v).body.textContent;
    }
    return v.replace(/[\u200b\u200c\u200d\ufeff\u00ad]/g, '').replace(/[ \t\u00a0\u2009\u202f]+/g, ' ')
      .replace(/ *\r?\n\s*/g, '\n').trim();
  }
  const line = v => text(v).replace(/\s*\n\s*/g, ' ');

  function minutes(v) {
    if (typeof v === 'number') return v > 0 ? Math.round(v) : null;
    const s = text(v && typeof v === 'object' ? (v.maxValue || v['@value'] || v.name) : v);
    if (!s) return null;
    const iso = s.match(/^-?P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
    let m = 0;
    if (iso) m = (+iso[3] || 0) * 10080 + (+iso[4] || 0) * 1440 + (+iso[5] || 0) * 60 + (+iso[6] || 0) + (+iso[7] || 0) / 60;
    else if (/^\d+$/.test(s)) m = +s;
    else {
      const d = s.match(/(\d+(?:\.\d+)?)\s*d(?:ays?)?\b/i), h = s.match(/(\d+(?:[.,]\d+)?)\s*(?:h|hrs?|hours?)\b/i), n = s.match(/(\d+)\s*(?:m|mins?|minutes?)\b/i);
      m = (d ? +d[1] * 1440 : 0) + (h ? +h[1].replace(',', '.') * 60 : 0) + (n ? +n[1] : 0);
    }
    m = Math.round(m);
    return m > 0 && m < 60 * 24 * 60 ? m : null;
  }

  function parseJson(raw) {
    let s = raw.trim().replace(/^\s*(<!--|\/\/\s*<!\[CDATA\[|<!\[CDATA\[|\/\*\s*<!\[CDATA\[\s*\*\/)/, '').replace(/(-->|\/\/\s*\]\]>|\]\]>|\/\*\s*\]\]>\s*\*\/)\s*$/, '').trim().replace(/;$/, '');
    const tries = [
      s,
      s = s.replace(/[\u0000-\u001f]+/g, ' '),
      s = s.replace(/,\s*([}\]])/g, '$1').replace(/([}\]])\s*(?=\{)/g, '$1,'),
      s = s.replace(/\\(?!["\\/bfnrtu])/g, '\\\\'),
      '[' + s + ']',
    ];
    for (const t of tries) { try { return JSON.parse(t); } catch (e) { /* next repair */ } }
    return null;
  }

  const isType = (o, name) => arr(o && o['@type']).some(t => String(t).replace(/^.*[/#:]/, '').toLowerCase() === name);

  function findAll(node, name, out, depth) {
    if (!node || typeof node !== 'object' || depth > 12) return out;
    if (Array.isArray(node)) { node.forEach(n => findAll(n, name, out, depth + 1)); return out; }
    if (isType(node, name)) out.push(node);
    for (const k in node) if (typeof node[k] === 'object') findAll(node[k], name, out, depth + 1);
    return out;
  }

  // A list of plain strings, with section names kept as "# Name".
  function steps(v, out) {
    out = out || [];
    for (const s of arr(v)) {
      if (s == null) continue;
      if (typeof s === 'string') { splitSteps(s).forEach(x => out.push(x)); continue; }
      const kids = s.itemListElement || s.steps || s.step;
      if (kids && (isType(s, 'howtosection') || isType(s, 'itemlist') || !s.text)) {
        const name = line(s.name);
        const inner = steps(kids, []);
        if (!inner.length && s.text) inner.push(line(s.text));
        if (name && inner.length && isType(s, 'howtosection') && !/^(instructions|directions|method|steps?|preparation)$/i.test(name)) out.push('# ' + name);
        inner.forEach(x => out.push(x));
        continue;
      }
      if (s.item && !s.text) { steps(s.item, out); continue; }
      const body = text(s.text || s.description || (kids ? '' : s.name));
      if (body) splitSteps(body).forEach(x => out.push(x));
    }
    return out;
  }
  function splitSteps(s) {
    // A line starting in lower case is a sentence the site wrapped, not a new step.
    let parts = text(s).replace(/([^.!?:\n])\n(?=\p{Ll})/gu, '$1 ').split('\n').map(x => x.trim()).filter(Boolean);
    if (parts.length === 1 && /(^|\s)1[.)]\s.+\s2[.)]\s/.test(parts[0])) parts = parts[0].split(/\s*(?:^|\s)\d{1,2}[.)]\s+(?=\S)/).filter(Boolean);
    return parts.map(cleanStep).filter(x => /[\p{L}]/u.test(x));
  }
  const cleanStep = s => s.replace(/^(?:step\s*\d+\s*[:.)-]?\s*|\d{1,2}\s*[.)]\s+)/i, '').trim();
  const bareLabel = s => /^(step\s*\d+|instructions|directions|method|ingredients|preparation|print|save|watch|advertisement)\s*:?$/i.test(s);

  function image(v) {
    for (const i of arr(v)) {
      if (!i) continue;
      const u = typeof i === 'string' ? i : image(i.url || i.contentUrl || i['@id'] || i.thumbnailUrl);
      if (u && !/^data:/.test(u)) return u;
    }
    return '';
  }
  function serves(v) {
    const all = arr(v).map(x => line(x && typeof x === 'object' ? [x.value, x.unitText].filter(Boolean).join(' ') : x)).filter(Boolean);
    const best = all.sort((a, b) => b.length - a.length).find(x => /\d/.test(x) && x.length < 80) || all.find(x => x.length < 80) || '';
    return /^\d+$/.test(best) ? (best === '0' ? '' : best + (best === '1' ? ' serving' : ' servings')) : best;
  }
  const words = v => arr(v).flatMap(x => line(x).split(/[,;|]/)).map(x => x.trim()).filter(Boolean);

  function fromJsonLd(doc) {
    const found = [];
    for (const el of doc.querySelectorAll('script[type*="ld+json" i]')) {
      const data = parseJson(el.textContent || '');
      if (data) findAll(data, 'recipe', found, 0);
    }
    return best(found.map(fromSchema));
  }

  // Sites built with Next.js and similar keep the recipe in a page-data script.
  function fromPageData(doc) {
    const found = [];
    const walk = (n, depth) => {
      if (!n || typeof n !== 'object' || depth > 25 || found.length > 50) return;
      if (typeof n === 'string') return;
      if (!Array.isArray(n)) {
        const i = n.recipeIngredient || n.ingredients, s = n.recipeInstructions || n.instructions || n.directions || n.method || n.steps;
        if (i && s && typeof i !== 'number') found.push(Object.assign({}, n, { name: n.name || n.title, recipeIngredient: i, recipeInstructions: s }));
      }
      for (const k in n) if (typeof n[k] === 'object') walk(n[k], depth + 1);
        else if (typeof n[k] === 'string' && n[k].length < 200000 && /"recipeIngredient"/.test(n[k]) && /^\s*[\[{]/.test(n[k])) walk(parseJson(n[k]), depth + 1);
    };
    for (const el of doc.querySelectorAll('script[type="application/json"]')) if (/ingredients?"/i.test(el.textContent)) walk(parseJson(el.textContent), 0);
    return best(found.map(r => { try { return fromSchema(r); } catch (e) { return { ingredients: [], steps: [] }; } }).filter(r => r.ingredients.length > 1 && r.steps.length && r.ingredients.every(x => /\p{L}/u.test(x))));
  }

  function fromSchema(r) {
    const instr = r.recipeInstructions || r.instructions || r.step;
    return {
      title: line(r.name || r.headline),
      image: image(r.image) || image(r.thumbnailUrl),
      author: arr(r.author).map(a => line(a)).filter(a => a && !/^https?:/.test(a)).join(', '),
      serves: serves(r.recipeYield || r.yield),
      prep: minutes(r.prepTime), cook: minutes(r.cookTime), total: minutes(r.totalTime),
      ingredients: arr(r.recipeIngredient || r.ingredients || r.recipeIngredients || r.supply).flatMap(x => typeof x === 'string' ? text(x).split('\n') : [line(x)]).map(x => x.replace(/^[•▢☐*·-]\s*/, '').trim()).filter(x => x && !bareLabel(x)),
      steps: steps(instr).filter(x => !bareLabel(x)),
      rawCuisine: words(r.recipeCuisine), rawCategory: words(r.recipeCategory), keywords: words(r.keywords),
      about: line(r.description),
    };
  }

  function best(list) {
    const score = r => Math.min(r.ingredients.length, 5) * 10 + Math.min(r.steps.length, 5) * 10 + r.ingredients.length + r.steps.length + (r.title ? 5 : 0);
    return list.filter(r => r.ingredients.length || r.steps.length).sort((a, b) => score(b) - score(a))[0] || null;
  }

  function fromMicrodata(doc) {
    const list = [];
    for (const el of doc.querySelectorAll('[itemtype*="schema.org/Recipe" i], [typeof~="Recipe"], [typeof="schema:Recipe"]')) {
      const q = names => names.flatMap(n => [...el.querySelectorAll(`[itemprop~="${n}"],[property="${n}"],[property="schema:${n}"]`)]);
      const val = e => e ? e.getAttribute('content') || e.getAttribute('datetime') || e.innerHTML : '';
      const ins = q(['recipeInstructions', 'instructions']);
      const one = {
        name: val(q(['name'])[0]),
        image: q(['image']).map(e => e.getAttribute('content') || e.getAttribute('src') || e.getAttribute('data-src') || e.getAttribute('href') || (e.querySelector('img') || { getAttribute() { } }).getAttribute('src')).filter(Boolean),
        author: val(q(['author'])[0]), recipeYield: q(['recipeYield', 'yield']).map(val),
        prepTime: val(q(['prepTime'])[0]), cookTime: val(q(['cookTime'])[0]), totalTime: val(q(['totalTime'])[0]),
        recipeIngredient: q(['recipeIngredient', 'ingredients']).flatMap(e => { const li = e.querySelectorAll('li'); return li.length ? [...li].map(x => line(x.innerHTML)) : [line(val(e))]; }),
        recipeInstructions: ins.filter(e => !ins.some(o => o !== e && o.contains(e))).flatMap(blockLines),
        recipeCuisine: q(['recipeCuisine']).map(val), recipeCategory: q(['recipeCategory']).map(val), keywords: q(['keywords']).map(val), description: val(q(['description'])[0]),
      };
      list.push(fromSchema(one));
    }
    return best(list);
  }

  function blockLines(el) {
    const li = [...el.querySelectorAll('li')].filter(x => !x.querySelector('li'));
    const p = [...el.querySelectorAll('p')];
    const use = li.length ? li : p.length ? p : [el];
    return use.map(x => text(x.getAttribute('content') || x.innerHTML)).filter(Boolean);
  }

  // Recipe card plugins, then any "Ingredients" heading followed by a list.
  const CARDS = [
    ['.wprm-recipe-ingredient', '.wprm-recipe-instruction-text', '.wprm-recipe-name'],
    ['.tasty-recipes-ingredients li', '.tasty-recipes-instructions li', '.tasty-recipes-title'],
    ['.mv-create-ingredients li', '.mv-create-instructions li', '.mv-create-title'],
    ['.o-Ingredients__a-Ingredient:not(.o-Ingredients__a-Ingredient--SelectAll)', '.o-Method__m-Step', '.o-AssetTitle__a-HeadlineText'],
    ['li.ingredient, .ingredients li, .ingredient-list li, .recipe-ingredients li', 'li.instruction, .instructions li, .directions li, .recipe-instructions li, .method li, .preparation li', 'h1'],
  ];
  const ING = /^(the )?(ingredients?( list)?|what you('ll)? need|you will need|ingredientes|ingrédients|zutaten|ingredienti|ingrediënten|ingredienser)\b.{0,25}$/i;
  const STEP = /^(the )?(instructions?|directions?|method|preparation|steps|how to make( it)?|procedure|preparación|préparation|zubereitung|preparazione|bereiding|gör så här)\b.{0,40}$/i;

  function fromMarkup(doc) {
    const get = sel => [...doc.querySelectorAll(sel)].map(e => line(e.innerHTML)).filter(x => x && !bareLabel(x));
    const list = CARDS.map(([i, s, t]) => ({ ingredients: [...new Set(get(i))], steps: get(s).map(cleanStep), title: get(t)[0] || '' }));
    const heads = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,strong,b,p,dt,legend')].filter(h => h.textContent.length < 70);
    const after = re => {
      for (const h of heads) {
        if (!re.test(line(h.textContent).replace(/[:：]$/, ''))) continue;
        const out = [];
        for (let n = h, up = 0; n && up < 4 && !out.length; n = n.parentElement, up++) {
          for (let s = n.nextElementSibling; s; s = s.nextElementSibling) {
            const label = line(s.textContent);
            if (out.length && /^H[1-6]$/.test(s.tagName) && (label.length > 60 || ING.test(label) || STEP.test(label) || /note|nutrition|comment|related|more|tips/i.test(label))) break;
            if (STEP.test(label) || ING.test(label)) break;
            const li = [...(s.matches('li') ? [s] : s.querySelectorAll('li'))].filter(x => !x.querySelector('li'));
            if (li.length) li.forEach(x => out.push(line(x.innerHTML)));
            else if (re === STEP && s.tagName === 'P' && label) out.push(label);
          }
        }
        if (out.length > 1) return out.filter(Boolean);
      }
      return [];
    };
    list.push({ ingredients: after(ING), steps: after(STEP).map(cleanStep), title: '' });
    const ok = list.filter(r => r.ingredients.length > 1 && r.ingredients.length < 80 && r.steps.length < 80);
    const r = best(ok);
    return r && fromSchema({ name: r.title, recipeIngredient: r.ingredients, recipeInstructions: r.steps });
  }

  // ---- Sorting -------------------------------------------------------------

  const MEALS = ['Breakfast', 'Lunch', 'Dinner', 'Dessert', 'Snack', 'Side', 'Drink'];
  const MEAL_WORDS = {
    Breakfast: /\b(breakfasts?|brunch|pancakes?|waffles?|granola|omelette?s?|frittatas?|oatmeal|porridge|french toast|scrambled eggs?|overnight oats|hash browns?|petit[- ]d[eé]jeuner|desayuno|fr[uü]hst[uü]ck|colazione)\b/i,
    Lunch: /\b(lunch(es)?|sandwich(es)?|wraps?|panini|quesadillas?|burgers?|paninis|salads?|soups?|almuerzo|mittagessen|pranzo)\b/i,
    Dinner: /\b(dinners?|suppers?|main|mains|main[- ](course|dish|meal)s?|entr[eé]es?|plat principal|plato principal|hauptgericht|hauptspeise|secondi|primi|roast|casseroles?|stews?|chil[il]i|curry|curries|pasta|lasagn[ae]|stir[- ]?fry|meatloaf|pot pie|tacos?|enchiladas?|pizzas?|risotto|steaks?|meatballs?|noodles|ramen|fried rice)\b/i,
    Dessert: /\b(desserts?|sweets|cakes?|cupcakes?|cookies?|brownies?|blondies|pies?|tarts?|puddings?|ice[- ]cream|sorbet|cheesecakes?|candy|fudge|cobbler|crumble|frosting|icing|pastry|pastries|donuts?|doughnuts?|postres?|dolci?|nachspeise|nachtisch|kuchen)\b/i,
    Snack: /\b(snacks?|appeti[sz]ers?|starters?|finger food|dips?|hors d'?oeuvres?|nibbles|canap[eé]s?|popcorn|energy balls|crackers|hummus|antipasti|tapas|vorspeise)\b/i,
    Side: /\b(sides?|side[- ]dish(es)?|accompaniments?|coleslaw|slaw|mashed potatoes|stuffing|dinner rolls|beilage|contorni)\b/i,
    Drink: /\b(drinks?|beverages?|cocktails?|mocktails?|smoothies?|lemonade|margaritas?|milkshakes?|latte|sangria|martini|spritz|bebidas?|getr[aä]nke?)\b/i,
  };
  const CUISINES = {
    American: /\b(american|southern|cajun|creole|tex[- ]mex|soul food|southwestern|hawaiian|midwestern|new england)\b/i,
    Mexican: /\b(mexican|tacos?|enchiladas?|quesadillas?|carnitas|fajitas?|burritos?|carne asada|pozole|tamales|guacamole|birria|elote|salsa verde|barbacoa|chilaquiles)\b/i,
    Italian: /\b(italian|tuscan|sicilian|roman|risotto|lasagn[ae]|gnocchi|carbonara|bolognese|tiramis[uù]|focaccia|cacio e pepe|parmigiana|piccata|minestrone|panna cotta|bruschetta|pesto)\b/i,
    French: /\b(french(?! (toast|fries|fry|onion))|proven[cç]al|ratatouille|coq au vin|bourguignon|cr[eê]pes?|quiche|bouillabaisse|cassoulet|souffl[eé])\b/i,
    Spanish: /\b(spanish|paella|gazpacho|tapas|churros|tortilla espa[nñ]ola)\b/i,
    Greek: /\b(greek(?! yogh?urt)|tzatziki|souvlaki|moussaka|spanakopita|gyros?|baklava)\b/i,
    'Middle Eastern': /\b(middle eastern|lebanese|persian|iranian|turkish|israeli|syrian|iraqi|falafel|shawarma|hummus|tabbouleh|shakshuka|baba gha?noush|fattoush|kofta)\b/i,
    African: /\b(african|moroccan|ethiopian|nigerian|egyptian|tunisian|jollof|tagine|berbere)\b/i,
    Indian: /\b(indian|punjabi|pakistani|bengali|tikka|masala|biryani|paneer|dal|dahl|daal|naan|samosas?|korma|vindaloo|tandoori|chana|saag)\b/i,
    Chinese: /\b(chinese|sichuan|szechuan|cantonese|taiwanese|kung pao|lo mein|chow mein|mapo|dim sum|wontons?|char siu|general tso'?s)\b/i,
    Japanese: /\b(japanese|sushi|ramen|teriyaki|tempura|udon|soba|miso|okonomiyaki|tonkatsu|katsu|donburi|yakitori|gyoza|onigiri)\b/i,
    Korean: /\b(korean|kimchi|bulgogi|bibimbap|gochujang|japchae|tteokbokki)\b/i,
    Thai: /\b(thai|pad thai|tom yum|tom kha|massaman|panang|larb|pad see ew)\b/i,
    Vietnamese: /\b(vietnamese|pho|b[aá]nh m[iì]|bun cha)\b/i,
    'Southeast Asian': /\b(filipino|indonesian|malaysian|singaporean|burmese|adobo|rendang|laksa|nasi goreng|satay|pancit)\b/i,
    Asian: /\basian\b/i,
    Mediterranean: /\bmediterranean\b/i,
    Caribbean: /\b(caribbean|jamaican|cuban|puerto rican|haitian|dominican|trinidadian|jerk chicken|ropa vieja|mofongo)\b/i,
    'Latin American': /\b(latin|brazilian|peruvian|argentin(e|ian)|colombian|chilean|venezuelan|chimichurri|arepas?|ceviche|empanadas?|feijoada)\b/i,
    British: /\b(british|english(?! muffins?)|scottish|welsh|irish|shepherd'?s pie|cottage pie|yorkshire pudding|bangers|scones?|toad in the hole)\b/i,
    German: /\b(german|austrian|swiss|schnitzel|spaetzle|sp[aä]tzle|sauerbraten|bratwurst|strudel)\b/i,
    'Eastern European': /\b(eastern european|polish|russian|ukrainian|hungarian|czech|romanian|pierogi|borscht|goulash|stroganoff|blini)\b/i,
    Scandinavian: /\b(scandinavian|nordic|swedish|danish|norwegian|finnish|icelandic|smorrebrod|lefse)\b/i,
  };

  function matches(table, s) { return Object.keys(table).filter(k => table[k].test(s)); }

  function sort(r) {
    // What the site says wins; the title and keywords only fill gaps.
    const cat = r.rawCategory.join(' , ');
    let meals = matches(MEAL_WORDS, cat);
    if (!meals.length) meals = matches(MEAL_WORDS, r.title);
    if (!meals.length) meals = matches(MEAL_WORDS, r.keywords.join(' , '));
    // A "breakfast casserole" or "dessert pizza" is not also dinner.
    const drop = (when, what) => { if (meals.includes(when)) meals = meals.filter(m => !what.includes(m)); };
    if (!/\b(dinner|supper|main|entr[eé]e)/i.test(cat)) { drop('Breakfast', ['Dinner', 'Dessert']); drop('Dessert', ['Dinner', 'Lunch', 'Breakfast']); }
    let cuisine = '';
    for (const s of [r.rawCuisine.join(' , '), r.title, r.rawCategory.concat(r.keywords).join(' , ')]) {
      const hit = matches(CUISINES, s);
      if (hit.length) { cuisine = hit[0]; break; }
    }
    const own = r.rawCuisine[0];
    if (!cuisine && own && /^\p{L}+( \p{L}+)?(an|ese|ish|ic)$/iu.test(own) && !/vegetarian|vegan|garlic|dish/i.test(own)) cuisine = own[0].toUpperCase() + own.slice(1);
    return { meals: MEALS.filter(m => meals.includes(m)), cuisine };
  }

  function absolute(u, base) { try { const x = new URL(u, base); return /^https?:$/.test(x.protocol) ? x.href.replace(/^http:/, 'https:') : ''; } catch (e) { return ''; } }

  function parse(html, url) {
    const doc = makeDoc(html);
    const meta = n => { const e = doc.querySelector(`meta[property="${n}"],meta[name="${n}"]`); return e ? line(e.getAttribute('content')) : ''; };
    const found = [fromJsonLd(doc)];
    const whole = r => r && r.ingredients.length && r.steps.length;
    if (!whole(found[0])) found.push(fromMicrodata(doc));
    if (!found.some(whole)) found.push(fromPageData(doc));
    if (!found.some(whole)) found.push(fromMarkup(doc));
    const have = found.filter(Boolean);
    if (!have.length || !have.some(r => r.ingredients.length > 1 || r.steps.length > 1)) return null;
    // Fill anything the best source lacks from the others.
    const r = have.find(whole) || have[0];
    for (const o of have) for (const k in o) if (!(Array.isArray(r[k]) ? r[k].length : r[k])) r[k] = o[k];
    if (!r.title) r.title = line((doc.querySelector('h1') || {}).innerHTML) || meta('og:title') || line(doc.title);
    const base = (doc.querySelector('base[href]') || { getAttribute() { } }).getAttribute('href') || url;
    r.image = absolute(r.image || meta('og:image'), absolute(base, url) || url);
    if (!r.total && (r.prep || r.cook)) r.total = (r.prep || 0) + (r.cook || 0);
    const { meals, cuisine } = sort(r);
    return {
      title: r.title || 'Untitled recipe', image: r.image, author: r.author, site: host(url), url,
      serves: r.serves, prep: r.prep, cook: r.cook, total: r.total,
      ingredients: r.ingredients, steps: r.steps, meals, cuisine, about: r.about,
    };
  }
  function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
  function findUrl(s) { const m = String(s || '').match(/https?:\/\/[^\s<>"']+/i) || String(s || '').trim().match(/^(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?$/i); return m ? (/^http/i.test(m[0]) ? m[0] : 'https://' + m[0]).replace(/[),.]+$/, '').replace(/^http:/i, 'https:') : ''; }

  const api = { parse, sort, minutes, findUrl, host, MEALS, CUISINES: Object.keys(CUISINES), setDOMParser(d) { decoder.DOMParser = d; } };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.RecipeParser = api;
})(typeof self !== 'undefined' ? self : globalThis);
