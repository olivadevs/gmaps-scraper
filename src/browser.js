const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const NavigatorLanguages = require('puppeteer-extra-plugin-stealth/evasions/navigator.languages');
const UserAgentOverride = require('puppeteer-extra-plugin-stealth/evasions/user-agent-override');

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

// Esto vive acá, y no en scraper.js, para que el scraper y el backfill usen una
// sola huella. Duplicar esta configuración sería peligroso: la copia que quede
// vieja scrapea con una huella incoherente y no emite ningún error — te enterás
// cuando Google empieza a mandarte CAPTCHAs.
async function lanzarBrowser({ headless = true } = {}) {
  return puppeteer.launch({
    headless,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-blink-features=AutomationControlled',
      `--lang=${LOCALE}`,
      '--window-size=1280,900',
    ],
  });
}

// No llamar a setUserAgent() ni a setExtraHTTPHeaders({'Accept-Language'}) sobre
// estas páginas: ambos pisan lo que setea la evasión user-agent-override (UA,
// platform, UA hints e idioma), que es justo lo que la mantiene coherente. El UA
// lo pone el plugin usando el Chrome real, sin la parte "Headless".
async function nuevaPagina(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  return page;
}

// Para páginas de las que sólo leemos texto y links: imágenes, video y fuentes
// son casi todo el peso y no aportan nada. No usarlo en páginas de Maps, que sí
// las necesita, y donde interceptar sería una señal más para el detector.
const RECURSOS_BLOQUEADOS = new Set(['image', 'media', 'font']);

async function bloquearRecursosPesados(page) {
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    try {
      if (RECURSOS_BLOQUEADOS.has(req.resourceType())) req.abort();
      else req.continue();
    } catch {
      // la request ya se resolvió sola (navegación cancelada) — nada que hacer
    }
  });
}

module.exports = {
  lanzarBrowser,
  nuevaPagina,
  bloquearRecursosPesados,
  LOCALE,
  RECURSOS_BLOQUEADOS,
};
