const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const { extractContacts } = require('./extractors');
const { saveResults, savePartial } = require('./storage');
const { randomDelay, log } = require('./utils');
const { loadProgress, saveProgress, clearProgress } = require('./progress');

puppeteer.use(StealthPlugin());

const CONFIG = {
  searches: [
    // ── PALERMO ──────────────────────────────────────────
    'restaurantes Palermo Soho Buenos Aires',
    'restaurantes Palermo Hollywood Buenos Aires',
    'bares Palermo Buenos Aires',
    'cafeterías Palermo Buenos Aires',

    // ── SAN TELMO / MONSERRAT / CENTRO ───────────────────
    'restaurantes San Telmo Buenos Aires',
    'bares San Telmo Buenos Aires',
    'restaurantes Monserrat Buenos Aires',
    'restaurantes microcentro Buenos Aires',

    // ── BELGRANO / NÚÑEZ / COLEGIALES ────────────────────
    'restaurantes Belgrano Buenos Aires',
    'restaurantes Núñez Buenos Aires',
    'restaurantes Colegiales Buenos Aires',
    'bares Belgrano Buenos Aires',

    // ── VILLA CRESPO / CHACARITA / VILLA ORTÚZAR ─────────
    'restaurantes Villa Crespo Buenos Aires',
    'restaurantes Chacarita Buenos Aires',
    'bares Villa Crespo Buenos Aires',

    // ── RECOLETA / RETIRO / BARRIO NORTE ─────────────────
    'restaurantes Recoleta Buenos Aires',
    'bares Recoleta Buenos Aires',
    'restaurantes Retiro Buenos Aires',

    // ── ALMAGRO / BOEDO / CABALLITO ──────────────────────
    'restaurantes Almagro Buenos Aires',
    'restaurantes Boedo Buenos Aires',
    'restaurantes Caballito Buenos Aires',

    // ── PUERTO MADERO / LA BOCA / BARRACAS ───────────────
    'restaurantes Puerto Madero Buenos Aires',
    'restaurantes La Boca Buenos Aires',
    'restaurantes Barracas Buenos Aires',

    // ── FLORES / FLORESTA / VILLA DEL PARQUE ─────────────
    'restaurantes Flores Buenos Aires',
    'restaurantes Villa del Parque Buenos Aires',

    // ── SAAVEDRA / VILLA URQUIZA / VILLA PUEYRREDÓN ──────
    'restaurantes Saavedra Buenos Aires',
    'restaurantes Villa Urquiza Buenos Aires',
  ],

  maxResultsPerSearch: 20,

  delayBetweenPlaces: [8000, 15000],
  delayBetweenSearches: [45000, 90000],
  delayAfterCaptcha: [120000, 180000],

  outputFile: './resultados_caba.csv',
  headless: 'new',
};

async function scrapeGoogleMaps() {
  if (process.argv.includes('--reset')) clearProgress();

  const { completedUrls, results: savedResults, lastSearchIndex } = loadProgress();
  const allResults = [...savedResults];
  const seenUrls = new Set(completedUrls);

  log('Iniciando scraper multi-búsqueda...');

  const browser = await puppeteer.launch({
    headless: CONFIG.headless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      '--lang=es-AR,es',
      '--window-size=1280,900',
    ],
  });

  const mapsPage = await browser.newPage();
  const sitePage = await browser.newPage();

  for (const p of [mapsPage, sitePage]) {
    await p.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );
    await p.setExtraHTTPHeaders({ 'Accept-Language': 'es-AR,es;q=0.9,en;q=0.8' });
    await p.setViewport({ width: 1280, height: 900 });
  }

  try {
    for (let s = lastSearchIndex; s < CONFIG.searches.length; s++) {
      const query = CONFIG.searches[s];
      log(`\n🔍 [${s + 1}/${CONFIG.searches.length}] Buscando: "${query}"`);

      const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(query)}?hl=es-AR`;
      await mapsPage.goto(searchUrl, { waitUntil: 'networkidle2', timeout: 30000 });
      await randomDelay(2000, 4000);

      await handleConsent(mapsPage);
      if (await isBlocked(mapsPage)) {
        log('⚠️  CAPTCHA / bloqueo detectado. Esperando antes de reintentar...');
        await randomDelay(...CONFIG.delayAfterCaptcha);
        await mapsPage.goto(searchUrl, { waitUntil: 'networkidle2', timeout: 30000 });
        if (await isBlocked(mapsPage)) {
          log('⚠️  Sigue bloqueado. Salteando esta búsqueda.');
          continue;
        }
      }

      let placeUrls;
      try {
        placeUrls = await collectPlaceUrls(mapsPage, CONFIG.maxResultsPerSearch);
      } catch (err) {
        log(`   ✗ No se pudieron recolectar resultados: ${err.message}`);
        continue;
      }

      const nuevos = placeUrls.filter(u => !seenUrls.has(u));
      log(`   Encontrados: ${placeUrls.length} | Nuevos: ${nuevos.length}`);

      for (let i = 0; i < nuevos.length; i++) {
        log(`   [${i + 1}/${nuevos.length}] Procesando...`);
        try {
          const data = await scrapePlacePage(mapsPage, sitePage, nuevos[i]);
          if (data && data.nombre) {
            allResults.push(data);
            seenUrls.add(nuevos[i]);
            log(`   ✓ ${data.nombre} | Mail: ${data.email || '-'} | WA: ${data.whatsapp || '-'}`);
            saveProgress(allResults, [...seenUrls], s);
            savePartial(allResults, CONFIG.outputFile);
          } else {
            log(`   ⚠️  Sin nombre — selectores quizá desactualizados.`);
          }
        } catch (err) {
          log(`   ✗ Error: ${err.message}`);
        }
        await randomDelay(...CONFIG.delayBetweenPlaces);
      }

      if (s < CONFIG.searches.length - 1) {
        const [min, max] = CONFIG.delayBetweenSearches;
        const pausa = Math.floor(Math.random() * (max - min + 1)) + min;
        log(`\n⏸️  Pausa de ${Math.round(pausa / 1000)}s...`);
        await new Promise(r => setTimeout(r, pausa));
      }
    }

    await saveResults(allResults, CONFIG.outputFile);
    clearProgress();
    log(`\n✅ Terminado. ${allResults.length} locales únicos guardados.`);

  } finally {
    await browser.close();
  }
}

// ─── Aceptar pantalla de consentimiento de Google ────────────────────────────
async function handleConsent(page) {
  try {
    const accepted = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('button, [role="button"]')];
      const target = buttons.find(b => {
        const t = (b.innerText || b.textContent || '').toLowerCase();
        return t.includes('acepto') || t.includes('aceptar todo') ||
               t.includes('accept all') || t.includes('i agree');
      });
      if (target) { target.click(); return true; }
      return false;
    });
    if (accepted) {
      await randomDelay(1500, 3000);
    }
  } catch {
    // página no expuso consent — seguimos
  }
}

// ─── Detectar CAPTCHA o bloqueo de Google ────────────────────────────────────
async function isBlocked(page) {
  try {
    const url = page.url();
    if (url.includes('/sorry/') || url.includes('consent.google')) return true;
    const html = await page.content();
    return /unusual traffic|tráfico inusual|recaptcha|no eres un robot/i.test(html);
  } catch {
    return false;
  }
}

// ─── Recolectar URLs de locales haciendo scroll ───────────────────────────────
async function collectPlaceUrls(page, maxResults) {
  const urls = new Set();

  await page.waitForSelector('a[href*="/maps/place/"], [role="feed"]', { timeout: 15000 });

  let stagnantRounds = 0;
  while (urls.size < maxResults && stagnantRounds < 4) {
    const before = urls.size;

    const newUrls = await page.evaluate(() => {
      const links = document.querySelectorAll('a[href*="/maps/place/"]');
      return [...links].map(a => a.href).filter(h => h.includes('/maps/place/'));
    });
    newUrls.forEach(u => urls.add(u.split('?')[0]));

    if (urls.size >= maxResults) break;

    await page.evaluate(() => {
      const feed = document.querySelector('[role="feed"]');
      if (feed) {
        feed.scrollBy(0, 800);
      } else {
        window.scrollBy(0, 800);
      }
    });

    await randomDelay(1500, 3000);
    if (urls.size === before) stagnantRounds++; else stagnantRounds = 0;
  }

  return [...urls].slice(0, maxResults);
}

// ─── Scrapear página de un local ─────────────────────────────────────────────
async function scrapePlacePage(mapsPage, sitePage, url) {
  await mapsPage.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });
  await randomDelay(2000, 4000);

  // Esperar que cargue el header del lugar
  try {
    await mapsPage.waitForSelector('h1', { timeout: 10000 });
  } catch {
    return null;
  }

  const basicData = await mapsPage.evaluate(() => {
    const norm = (s) => (s || '').trim() || null;

    // Nombre — el h1 dentro de la ficha siempre existe
    const nombre = norm(document.querySelector('h1')?.innerText);

    // Helper que matchea botones por aria-label que empieza con un texto
    const findByAriaPrefix = (prefixes) => {
      const all = document.querySelectorAll('button[aria-label], a[aria-label], [role="button"][aria-label]');
      for (const el of all) {
        const al = el.getAttribute('aria-label') || '';
        for (const p of prefixes) {
          if (al.toLowerCase().startsWith(p.toLowerCase())) {
            return { el, value: al.slice(p.length).trim() };
          }
        }
      }
      return null;
    };

    // Teléfono — aria-label en ambos idiomas
    const tel = findByAriaPrefix(['Teléfono:', 'Phone:']);
    const telefono = tel?.value || null;

    // Dirección
    const dir = findByAriaPrefix(['Dirección:', 'Address:']);
    const direccion = dir?.value || null;

    // Sitio web — link con aria-label "Sitio web" / "Website"
    let website = null;
    const siteLink = document.querySelector(
      'a[data-item-id="authority"], a[aria-label^="Sitio web"], a[aria-label^="Website"]'
    );
    if (siteLink?.href && !siteLink.href.includes('google.com')) {
      website = siteLink.href;
    }

    // Categoría — botón cerca del rating, suele tener jsaction de category
    let categoria = null;
    const catBtn = document.querySelector('button[jsaction*="category"]');
    if (catBtn) categoria = norm(catBtn.innerText);
    if (!categoria) {
      // Fallback: primer botón debajo del h1 que no sea un control conocido
      const h1 = document.querySelector('h1');
      const after = h1?.parentElement?.parentElement;
      const btns = after?.querySelectorAll('button') || [];
      for (const b of btns) {
        const t = (b.innerText || '').trim();
        if (t && t.length < 50 && !/^\d/.test(t) && !/guardar|compartir|cómo|llamar/i.test(t)) {
          categoria = t;
          break;
        }
      }
    }

    // Rating — buscamos un span con aria-label tipo "4,5 estrellas"
    let rating = null;
    const ratingEl = document.querySelector('span[aria-label*="estrella"], span[aria-label*="star"]');
    if (ratingEl) {
      const m = (ratingEl.getAttribute('aria-label') || '').match(/[\d,.]+/);
      if (m) rating = m[0].replace(',', '.');
    }

    return { nombre, telefono, direccion, categoria, website, rating };
  });

  let contactosWeb = { email: null, whatsapp: null };
  if (basicData.website) {
    try {
      contactosWeb = await extractContacts(sitePage, basicData.website);
      await randomDelay(1000, 2500);
    } catch (err) {
      log(`     · Sitio web falló: ${err.message}`);
    }
  }

  return {
    ...basicData,
    ...contactosWeb,
    url,
    fechaScraping: new Date().toISOString(),
  };
}

scrapeGoogleMaps().catch(console.error);
