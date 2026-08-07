const { lanzarBrowser, nuevaPagina, bloquearRecursosPesados } = require('./browser');
const { extractContacts, extraerRating } = require('./extractors');
const { saveResults, savePartial } = require('./storage');
const { randomDelay, log } = require('./utils');
const { loadProgress, saveProgress, clearProgress } = require('./progress');

// ─── Validación de argumentos ────────────────────────────────────────────────
// Un argumento mal escrito no puede arrancar en silencio la corrida completa.
// Pasó con `npm run dev piloto:visible`: npm corrió el script "dev" y dejó
// "piloto:visible" como argumento suelto, así que en vez de una muestra de 6
// minutos se lanzaron 25 horas de trabajo sin un solo aviso.
const FLAGS_VALIDOS = {
  '--piloto':  'corre una muestra chica y diagnostica los selectores de Maps',
  '--reset':   'borra el progreso guardado y empieza de cero',
  '--visible': 'abre el browser en vez de correr headless',
  '--help':    'muestra esta ayuda',
  '-h':        'idem --help',
};

function mostrarUso(salida) {
  salida('\nUso:');
  salida('  npm start                corrida completa (277 búsquedas, ~18 h)');
  salida('  npm run piloto           muestra de validación (~6 min)');
  salida('  npm run piloto:visible   idem, con el browser a la vista');
  salida('\nFlags:');
  for (const [flag, desc] of Object.entries(FLAGS_VALIDOS)) {
    salida(`  ${flag.padEnd(11)}${desc}`);
  }
  salida('\nEn "npm run <script>", la primera palabra después de run es el nombre');
  salida('del script: "npm run dev --piloto" corre dev, no el piloto.');
  salida('');
}

function validarArgumentos() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    mostrarUso(console.log);
    process.exit(0);
  }

  const desconocidos = args.filter(a => !(a in FLAGS_VALIDOS));
  if (desconocidos.length) {
    const plural = desconocidos.length > 1 ? 's' : '';
    console.error(`\n✗ Argumento${plural} desconocido${plural}: ${desconocidos.join(', ')}`);
    console.error('  No arranco: con un flag mal escrito no hay forma de saber si');
    console.error('  querías el piloto o la corrida completa.');
    mostrarUso(console.error);
    process.exit(1);
  }
}

validarArgumentos();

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

// ─── Modo piloto ─────────────────────────────────────────────────────────────
// `npm run piloto` corre una muestra chica para confirmar que los selectores de
// Maps sigan vigentes ANTES de largar la corrida larga. Un selector viejo no
// rompe el scraper: devuelve la columna en null, y eso recién se nota horas
// después. Escribe en archivos propios para no tocar la corrida real.
const MODO_PILOTO = process.argv.includes('--piloto');

if (MODO_PILOTO) {
  Object.assign(CONFIG, {
    // Tres búsquedas de barrios y categorías distintas, para no validar los
    // selectores contra un solo tipo de ficha.
    searches: [
      'restaurantes Palermo Buenos Aires',
      'cafeterías Villa Crespo Buenos Aires',
      'pizzerías Caballito Buenos Aires',
    ],
    maxResultsPerSearch: 5,
    // Delays más cortos que en producción: son 15 locales, no 2400, y a ese
    // volumen el riesgo de que Google se moleste es bajo.
    delayBetweenPlaces: [4000, 7000],
    delayBetweenSearches: [15000, 25000],
    outputFile: './piloto.csv',
  });
}

// --visible abre el browser para poder mirar la ficha cuando algo no matchea.
if (process.argv.includes('--visible')) CONFIG.headless = false;

// ─── Diagnóstico de selectores ───────────────────────────────────────────────
// Cobertura mínima razonable de cada campo. Los primeros salen de datos que
// Maps muestra casi siempre, así que si vienen bajos el selector está roto.
// Los últimos dependen del local: muchos no publican teléfono ni tienen web.
const COBERTURA_ESPERADA = [
  { campo: 'nombre',    minimo: 0.95, nota: 'h1 de la ficha' },
  { campo: 'direccion', minimo: 0.90, nota: 'aria-label "Dirección:"' },
  { campo: 'categoria', minimo: 0.85, nota: 'button[jsaction*="category"]' },
  { campo: 'rating',    minimo: 0.75, nota: 'aria-label "... estrellas"' },
  { campo: 'telefono',  minimo: 0.60, nota: 'aria-label "Teléfono:"' },
  { campo: 'website',   minimo: 0.30, nota: 'link a[data-item-id="authority"]' },
];

function diagnosticarSelectores(results) {
  console.log('\n─── Diagnóstico de selectores ──────────────────────────────');

  if (!results.length) {
    console.log('  Sin resultados: no hay nada que evaluar.');
    console.log('  Revisá si Google bloqueó la sesión o si cambió el selector');
    console.log('  del feed de resultados en collectPlaceUrls().');
    console.log('────────────────────────────────────────────────────────────');
    return;
  }

  const flojos = [];
  for (const { campo, minimo, nota } of COBERTURA_ESPERADA) {
    const con = results.filter(r => r[campo]).length;
    const pct = con / results.length;
    if (pct < minimo) flojos.push({ campo, minimo, nota });
    console.log(
      `  ${pct >= minimo ? '✓' : '✗'} ${campo.padEnd(10)}` +
      `${String(con).padStart(3)}/${results.length}` +
      `${String(Math.round(pct * 100)).padStart(5)}%`
    );
  }

  console.log('');
  if (!flojos.length) {
    console.log('  ✅ Todos los campos vienen poblados: los selectores siguen');
    console.log('     vigentes y se puede largar la corrida completa.');
  } else {
    console.log(`  ⚠️  ${flojos.length} campo(s) por debajo de lo esperado:`);
    for (const f of flojos) {
      console.log(`     · ${f.campo} — esperaba ≥${Math.round(f.minimo * 100)}% · ${f.nota}`);
    }
    console.log('     Corregí esos selectores en scrapePlacePage() antes de');
    console.log('     largar la corrida larga, o vas a llenar el CSV de nulls.');
  }
  console.log('────────────────────────────────────────────────────────────');
}

async function scrapeGoogleMaps() {
  if (process.argv.includes('--reset')) clearProgress();

  const { completedUrls, results: savedResults, lastSearchIndex } = loadProgress();
  const allResults = [...savedResults];
  const seenUrls = new Set(completedUrls);

  if (MODO_PILOTO) {
    log(`🧪 MODO PILOTO — ${CONFIG.searches.length} búsquedas × ${CONFIG.maxResultsPerSearch} locales → ${CONFIG.outputFile}`);
    log('   Objetivo: confirmar que los selectores de Maps sigan vigentes.');
  } else {
    log(`Iniciando scraper multi-búsqueda — ${CONFIG.searches.length} búsquedas...`);
  }

  const browser = await lanzarBrowser({ headless: CONFIG.headless });

  const mapsPage = await nuevaPagina(browser);
  const sitePage = await nuevaPagina(browser);

  // sitePage sólo lee texto y links buscando mails/WhatsApp. A mapsPage no se lo
  // aplicamos: Maps sí necesita esos recursos.
  await bloquearRecursosPesados(sitePage);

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

    if (MODO_PILOTO) diagnosticarSelectores(allResults);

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

    return { nombre, telefono, direccion, categoria, website };
  });

  // El rating va en su propio evaluate porque extraerRating() se comparte con
  // backfill-rating.js: si Maps vuelve a cambiar ese markup, se toca un solo
  // lugar y los dos programas quedan arreglados.
  const rating = await mapsPage.evaluate(extraerRating);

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
    rating,
    ...contactosWeb,
    url,
    fechaScraping: new Date().toISOString(),
  };
}

scrapeGoogleMaps().catch(console.error);
