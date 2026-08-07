const { randomDelay, log } = require('./utils');

// ─── Patrones de búsqueda ─────────────────────────────────────────────────────
const PATTERNS = {
  // Mails: captura direcciones de email válidas
  email: /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,

  // WhatsApp: sólo números con evidencia EXPLÍCITA de ser WhatsApp.
  // Deliberadamente NO buscamos "cualquier número argentino": el fijo que el
  // local publica no es su WhatsApp, y esa suposición llenaba la columna de
  // falsos positivos que después no hay forma de distinguir de los buenos.
  whatsapp: [
    /wa\.me\/(\+?\d{7,15})/gi,                          // wa.me/5491112345678
    /(?:api\.)?whatsapp\.com\/send\/?\?phone=(\+?\d+)/gi, // link de "enviar mensaje"
    // Texto tipo "WhatsApp: +54 9 11 ...". La ventana entre la palabra y el
    // número es corta a propósito: con `.*?` sobre HTML minificado (todo en una
    // línea) el match se enganchaba a un número a miles de caracteres de ahí.
    /whatsapp[^\d+]{0,20}(\+?\d[\d\s\-().]{7,19})/gi,
  ],
};

// Dominios a ignorar (no son contactos del local)
const EMAIL_BLACKLIST = [
  'example.com', 'domain.com', 'email.com',
  'wixpress.com', 'wordpress.com', 'squarespace.com',
  'sentry.io', 'googleapis.com', 'cloudflare.com',
  'w3.org', 'schema.org',
  // CDNs y tags que aparecen al escanear el HTML crudo
  'gstatic.com', 'jsdelivr.net', 'googletagmanager.com',
  'bootstrapcdn.com', 'facebook.net', 'cloudfront.net',
];

// El regex de mail also matchea cosas como "logo@2x.png" de los srcset.
const EXTENSIONES_ASSET = /\.(png|jpe?g|gif|svg|webp|avif|css|js|woff2?|ttf|mp4)$/i;

// Buzones genéricos: si no hay mail del dominio propio, uno de estos es más
// probable que sea del local y no de una persona suelta que aparece en la web.
const PREFIJOS_CONTACTO = [
  'info@', 'contacto@', 'contact@', 'hola@', 'reservas@',
  'reservaciones@', 'eventos@', 'administracion@',
];

// ─── Función principal de extracción ─────────────────────────────────────────
// Lee texto, HTML y links de la página actual (los tres los usan los buscadores)
function leerPagina(page) {
  return page.evaluate(() => ({
    text: document.body?.innerText || '',
    html: document.body?.innerHTML || '',
    links: [...document.querySelectorAll('a')].map(a => ({
      href: a.href,
      text: a.innerText,
    })),
  }));
}

async function extractContacts(page, websiteUrl) {
  const result = { email: null, whatsapp: null };

  // Dominio del local, para poder preferir su propio mail por encima del de,
  // por ejemplo, el estudio que le hizo la web.
  const siteHost = hostOf(websiteUrl);

  try {
    await page.goto(websiteUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    await randomDelay(1500, 2500);

    const pageContent = await leerPagina(page);

    result.email = findEmail(pageContent, siteHost);
    result.whatsapp = findWhatsApp(pageContent);

    // Si no encontramos, buscar en páginas de contacto
    if (!result.email || !result.whatsapp) {
      const contactUrl = findContactPageUrl(pageContent.links, websiteUrl);
      if (contactUrl) {
        await page.goto(contactUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await randomDelay(1000, 2000);

        const contactContent = await leerPagina(page);

        if (!result.email) result.email = findEmail(contactContent, siteHost);
        if (!result.whatsapp) result.whatsapp = findWhatsApp(contactContent);
      }
    }

  } catch (err) {
    log(`     · extractContacts(${websiteUrl}): ${err.message}`);
  }

  return result;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

function findEmail({ text, html, links }, siteHost) {
  // Los mailto: van primero: son mails que el sitio publica a propósito, no
  // algo que pescamos del HTML crudo.
  const mailtos = (links || [])
    .map(l => l.href || '')
    .filter(h => h.toLowerCase().startsWith('mailto:'))
    .map(h => {
      const v = h.slice(7).split('?')[0];
      try { return decodeURIComponent(v); } catch { return v; }
    });

  const enTexto = (text + ' ' + html).match(PATTERNS.email) || [];

  return pickEmail([...mailtos, ...enTexto], siteHost);
}

// Elige el mail más probable del local entre todos los candidatos.
function pickEmail(candidatos, siteHost) {
  const vistos = new Set();
  const validos = [];

  for (const crudo of candidatos) {
    const email = String(crudo || '').trim().toLowerCase();
    if (!email || vistos.has(email)) continue;
    vistos.add(email);

    const dominio = email.split('@')[1];
    if (!dominio) continue;
    if (EMAIL_BLACKLIST.some(b => dominio.includes(b))) continue;
    if (EXTENSIONES_ASSET.test(email)) continue;

    validos.push(email);
  }

  if (!validos.length) return null;

  // 1. El mail del dominio propio gana siempre. Si el sitio es parrilla.com.ar,
  //    info@parrilla.com.ar es del local; el del footer con otro dominio suele
  //    ser del estudio que hizo la web.
  if (siteHost) {
    const propio = validos.find(e => {
      const d = e.split('@')[1];
      return d === siteHost || d.endsWith('.' + siteHost) || siteHost.endsWith('.' + d);
    });
    if (propio) return propio;
  }

  // 2. Si no hay del dominio propio, un buzón genérico de contacto.
  const generico = validos.find(e => PREFIJOS_CONTACTO.some(p => e.startsWith(p)));
  if (generico) return generico;

  // 3. Último recurso: el primero (que será un mailto si lo hubo).
  return validos[0];
}

function findWhatsApp({ text, html, links }) {
  // 1. Links directos de WhatsApp — la evidencia más fuerte que hay.
  for (const l of links || []) {
    const href = l.href || '';
    if (!/wa\.me|whatsapp\.com/i.test(href)) continue;
    const m = href.match(/wa\.me\/(\+?\d+)/i) || href.match(/phone=(\+?\d+)/i);
    const wa = m && formatWhatsApp(m[1]);
    if (wa) return wa;
  }

  // 2. Texto y HTML. Recorremos TODOS los matches de cada patrón: antes, si el
  //    primero resultaba inválido, se cortaba la búsqueda y se perdían los
  //    siguientes, que podían ser buenos.
  const combined = text + ' ' + html;
  for (const pattern of PATTERNS.whatsapp) {
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(combined)) !== null) {
      if (m.index === pattern.lastIndex) pattern.lastIndex++; // evita loop infinito
      const wa = formatWhatsApp(m[1] || m[0]);
      if (wa) return wa;
    }
  }

  return null;
}

function formatWhatsApp(number) {
  const crudo = String(number || '').trim();
  const tienePrefijo = crudo.startsWith('+');
  let digits = crudo.replace(/\D/g, '');

  if (!digits) return null;

  // "011 4567-8900" o "0800..." son formatos locales: sin código de país no
  // sirven para WhatsApp, y adivinarlo genera números que no existen.
  if (!tienePrefijo && digits.startsWith('0')) return null;

  // Sin prefijo internacional pero con pinta de número argentino → +54.
  // El scraper es de CABA, así que es la suposición razonable.
  if (!tienePrefijo && !digits.startsWith('54') && digits.length >= 8 && digits.length <= 11) {
    digits = '54' + digits;
  }

  // E.164: entre 8 y 15 dígitos. Fuera de ese rango es basura del HTML.
  if (digits.length < 8 || digits.length > 15) return null;

  return '+' + digits;
}

function findContactPageUrl(links, baseUrl) {
  const contactKeywords = ['contacto', 'contact', 'contactanos', 'contactame'];
  const found = links.find(l =>
    contactKeywords.some(k => l.text?.toLowerCase().includes(k) || l.href?.toLowerCase().includes(k))
  );

  if (!found) return null;

  // Resolver URL relativa
  try {
    return new URL(found.href, baseUrl).href;
  } catch {
    return null;
  }
}

// ─── Extracción dentro de la ficha de Maps ───────────────────────────────────
// OJO: esta función NO corre en Node. Se serializa y se ejecuta dentro del
// browser vía page.evaluate(), así que no puede usar nada de este módulo ni
// cerrar sobre variables de acá.
//
// La comparten scraper.js y backfill-rating.js: si Maps vuelve a cambiar el
// markup del rating, se arregla en un solo lugar.
//
// Maps mete un span placeholder con aria-label " estrellas", sin número, y a
// veces queda ANTES del real en el DOM. Con querySelector se agarraba ése y el
// rating salía null: así se perdió el 63% de los ratings en la primera corrida.
// Por eso se recorren todos los candidatos hasta encontrar uno con número.
//
// El patrón va anclado a la etiqueta completa a propósito: las filas del
// desglose de opiniones dicen "5 estrellas, 6.610 opiniones" y, sin anclar,
// devolverían un 5,0 falso.
function extraerRating() {
  for (const el of document.querySelectorAll('span[aria-label*="estrella"], span[aria-label*="star"]')) {
    const al = (el.getAttribute('aria-label') || '').trim();
    const m = al.match(/^(\d+(?:[.,]\d+)?)\s+(?:estrellas?|stars?)$/i);
    if (!m) continue;
    const valor = parseFloat(m[1].replace(',', '.'));
    if (valor >= 1 && valor <= 5) return valor.toFixed(1);
  }
  return null;
}

// findEmail/findWhatsApp/etc. se exportan para poder testearlos sin abrir un browser.
module.exports = {
  extractContacts, findEmail, pickEmail, findWhatsApp, formatWhatsApp, hostOf,
  extraerRating,
};
