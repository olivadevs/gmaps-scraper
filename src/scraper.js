const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const NavigatorLanguages = require('puppeteer-extra-plugin-stealth/evasions/navigator.languages');
const UserAgentOverride = require('puppeteer-extra-plugin-stealth/evasions/user-agent-override');
const { extractContacts } = require('./extractors');
const { saveResults, savePartial } = require('./storage');
const { randomDelay, log } = require('./utils');
const { loadProgress, saveProgress, clearProgress } = require('./progress');

// Un solo idioma para toda la huella: el arg --lang, el header Accept-Language
// y navigator.languages tienen que contar la misma historia. Si el header dice
// es-AR y el JS dice en-US, esa contradicción sola alcanza para marcarnos.
const LOCALE = 'es-AR,es';

// Las dos evasiones de idioma de stealth vienen fijas en inglés ('en-US,en').
// Las sacamos del set por defecto y las volvemos a enchufar configuradas.
const stealth = StealthPlugin();
stealth.enabledEvasions.delete('navigator.languages');
stealth.enabledEvasions.delete('user-agent-override');
puppeteer.use(stealth);
puppeteer.use(NavigatorLanguages({ languages: LOCALE.split(',') }));
puppeteer.use(UserAgentOverride({ locale: LOCALE }));

// ─── Matriz de búsquedas: categorías × barrios ───────────────────────────────
// Las búsquedas se generan combinando cada barrio con su set de categorías.
// Para achicar la corrida, comentá barrios o categorías en vez de líneas sueltas.

// Set completo — barrios con oferta gastronómica consolidada.
const CATEGORIAS_FULL = [
  'restaurantes',
  'bares',
  'pizzerías',
  'cervecerías',
  'sushi',
  'hamburgueserías',
  'heladerías',
  'cafeterías',
  'bares de copas',
];

// Set reducido — barrios residenciales/periféricos. Buscar "sushi" o
// "bares de copas" ahí devuelve sobre todo locales de otras zonas, porque
// Google Maps ensancha el radio cuando hay pocos resultados propios.
const CATEGORIAS_CORE = [
  'restaurantes',
  'bares',
  'pizzerías',
  'hamburgueserías',
  'heladerías',
  'cafeterías',
];

const BARRIOS_FULL = [
  // ── PALERMO ──────────────────────────────────────────
  'Palermo',
  // ── SAN TELMO / MONSERRAT / CENTRO ───────────────────
  'San Telmo',
  'Monserrat',
  'microcentro',
  // ── BELGRANO / NÚÑEZ / COLEGIALES ────────────────────
  'Belgrano',
  'Núñez',
  'Colegiales',
  // ── VILLA CRESPO / CHACARITA ─────────────────────────
  'Villa Crespo',
  'Chacarita',
  // ── RECOLETA / RETIRO ────────────────────────────────
  'Recoleta',
  'Retiro',
  // ── ALMAGRO / BOEDO / CABALLITO ──────────────────────
  'Almagro',
  'Boedo',
  'Caballito',
  // ── PUERTO MADERO / LA BOCA / BARRACAS ───────────────
  'Puerto Madero',
  'La Boca',
  'Barracas',
  // ── FLORES / VILLA DEL PARQUE ────────────────────────
  'Flores',
  'Villa del Parque',
  // ── SAAVEDRA / VILLA URQUIZA ─────────────────────────
  'Saavedra',
  'Villa Urquiza',
];

const BARRIOS_CORE = [
  // ── SUDOESTE ─────────────────────────────────────────
  'Mataderos',
  'Villa Lugano',
  'Villa Soldati',
  'Villa Riachuelo',
  'Parque Avellaneda',
  'Parque Chacabuco',
  'Nueva Pompeya',   // "Pompeya" a secas es el mismo barrio: se busca una sola vez
  // ── OESTE ────────────────────────────────────────────
  'Liniers',
  'Villa Luro',
  'Versalles',
  'Monte Castro',
  'Villa Real',
  'Villa Devoto',
  // ── CENTRO-NORTE ─────────────────────────────────────
  'Paternal',
];

// Sub-zonas que conviene buscar aparte del barrio madre: Google Maps las trata
// como polígonos propios y devuelve locales que "Palermo" solo no trae.
const BUSQUEDAS_EXTRA = [
  'restaurantes Palermo Soho Buenos Aires',
  'restaurantes Palermo Hollywood Buenos Aires',
  'bares Palermo Soho Buenos Aires',
  'bares Palermo Hollywood Buenos Aires',
];

function buildSearches() {
  const out = [];
  for (const barrio of BARRIOS_FULL) {
    for (const cat of CATEGORIAS_FULL) out.push(`${cat} ${barrio} Buenos Aires`);
  }
  for (const barrio of BARRIOS_CORE) {
    for (const cat of CATEGORIAS_CORE) out.push(`${cat} ${barrio} Buenos Aires`);
  }
  out.push(...BUSQUEDAS_EXTRA);
  return [...new Set(out)];
}

const CONFIG = {
  searches: buildSearches(),

  // 40 en vez de 20: la pausa de 45-90s entre búsquedas se paga igual saque 20
  // o 40 locales, así que repartirla entre más resultados abarata el costo por
  // local. Scrollear un feed ya abierto además es menos sospechoso para Google
  // que disparar una búsqueda nueva.
  maxResultsPerSearch: 40,

  delayBetweenPlaces: [8000, 15000],
  delayBetweenSearches: [45000, 90000],
  delayAfterCaptcha: [120000, 180000],

  outputFile: './resultados_caba.csv',
  headless: true,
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

  // sitePage sólo existe para leer texto y links buscando mails/WhatsApp: no
  // necesita imágenes, video ni fuentes, que en sitios de gastronomía son casi
  // todo el peso. NO se lo aplicamos a mapsPage — Maps sí los necesita, y
  // interceptar ahí sería una señal más para el detector.
  const RECURSOS_BLOQUEADOS = new Set(['image', 'media', 'font']);
  await sitePage.setRequestInterception(true);
  sitePage.on('request', (req) => {
    try {
      if (RECURSOS_BLOQUEADOS.has(req.resourceType())) req.abort();
      else req.continue();
    } catch {
      // la request ya se resolvió sola (navegación cancelada) — nada que hacer
    }
  });

  for (const p of [mapsPage, sitePage]) {
    // No llamar acá a setUserAgent() ni a setExtraHTTPHeaders({'Accept-Language'}):
    // ambos pisan lo que setea la evasión user-agent-override (UA, platform, UA
    // hints e idioma), que es justo lo que la mantiene coherente. El UA lo pone
    // el plugin usando el Chrome real, sin la parte "Headless".
    await p.setViewport({ width: 1280, height: 900 });
  }

  try {
    for (let s = lastSearchIndex; s < CONFIG.searches.length; s++) {
      const query = CONFIG.searches[s];
      log(`\n🔍 [${s + 1}/${CONFIG.searches.length}] Buscando: "${query}"`);

      const searchUrl = `https://www.google.com/maps/search/${encodeURIComponent(query)}?hl=es-AR`;
      // 'domcontentloaded' y no 'networkidle2': Maps deja conexiones vivas, así
      // que esperar a que la red se aquiete es esperar de gusto. La señal real
      // de que cargó la da el waitForSelector del feed, dentro de collectPlaceUrls.
      await mapsPage.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await randomDelay(2000, 4000);

      await handleConsent(mapsPage);
      if (await isBlocked(mapsPage)) {
        log('⚠️  CAPTCHA / bloqueo detectado. Esperando antes de reintentar...');
        await randomDelay(...CONFIG.delayAfterCaptcha);
        await mapsPage.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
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

    // 1500px y no 800: al pedir 40 resultados en vez de 20 hacen falta más
    // vueltas, y cada vuelta cuesta 1,5-3s de espera. Sigue siendo un scroll
    // plausible para un humano.
    await page.evaluate(() => {
      const feed = document.querySelector('[role="feed"]');
      if (feed) {
        feed.scrollBy(0, 1500);
      } else {
        window.scrollBy(0, 1500);
      }
    });

    await randomDelay(1500, 3000);
    if (urls.size === before) stagnantRounds++; else stagnantRounds = 0;
  }

  return [...urls].slice(0, maxResults);
}

// ─── Scrapear página de un local ─────────────────────────────────────────────
async function scrapePlacePage(mapsPage, sitePage, url) {
  await mapsPage.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

  // Esperamos la señal concreta (el h1 de la ficha) en vez de a que la red se
  // aquiete. Antes hacíamos las dos cosas, y 'networkidle2' sólo agregaba
  // segundos muertos por local. Timeout un poco más largo porque ya no venimos
  // de la espera previa.
  try {
    await mapsPage.waitForSelector('h1', { timeout: 15000 });
  } catch {
    return null;
  }

  // Margen para que terminen de pintarse teléfono, dirección y web, que llegan
  // con el panel pero no necesariamente junto al h1.
  await randomDelay(2000, 4000);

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
