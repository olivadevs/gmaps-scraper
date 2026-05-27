const { randomDelay, log } = require('./utils');

// ─── Patrones de búsqueda ─────────────────────────────────────────────────────
const PATTERNS = {
  // Mails: captura direcciones de email válidas
  email: /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,

  // WhatsApp: varios formatos posibles
  whatsapp: [
    /wa\.me\/(\+?[\d]{7,15})/g,                   // wa.me/5491112345678
    /api\.whatsapp\.com\/send\?phone=([\d+]+)/g,   // api.whatsapp link
    /whatsapp.*?(\+?[\d\s\-().]{8,20})/gi,         // texto "whatsapp: +54 9 11..."
    /\+54\s?9?\s?11\s?[\d\s\-]{8,}/g,             // números AR con prefijo
  ],
};

// Dominios a ignorar (no son contactos del local)
const EMAIL_BLACKLIST = [
  'example.com', 'domain.com', 'email.com',
  'wixpress.com', 'wordpress.com', 'squarespace.com',
  'sentry.io', 'googleapis.com', 'cloudflare.com',
  'w3.org', 'schema.org',
];

// ─── Función principal de extracción ─────────────────────────────────────────
async function extractContacts(page, websiteUrl) {
  const result = { email: null, whatsapp: null };

  try {
    await page.goto(websiteUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 20000,
    });
    await randomDelay(1500, 2500);

    // Extraer todo el texto y HTML de la página
    const pageContent = await page.evaluate(() => {
      return {
        text: document.body?.innerText || '',
        html: document.body?.innerHTML || '',
        links: [...document.querySelectorAll('a')].map(a => ({
          href: a.href,
          text: a.innerText,
        })),
      };
    });

    // Buscar emails
    result.email = findEmail(pageContent);

    // Buscar WhatsApp
    result.whatsapp = findWhatsApp(pageContent);

    // Si no encontramos, buscar en páginas de contacto
    if (!result.email && !result.whatsapp) {
      const contactUrl = findContactPageUrl(pageContent.links, websiteUrl);
      if (contactUrl) {
        await page.goto(contactUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await randomDelay(1000, 2000);

        const contactContent = await page.evaluate(() => ({
          text: document.body?.innerText || '',
          html: document.body?.innerHTML || '',
          links: [...document.querySelectorAll('a')].map(a => ({
            href: a.href,
            text: a.innerText,
          })),
        }));

        if (!result.email) result.email = findEmail(contactContent);
        if (!result.whatsapp) result.whatsapp = findWhatsApp(contactContent);
      }
    }

    // También buscar en mailto: links directamente
    if (!result.email) {
      const mailtoLinks = await page.evaluate(() =>
        [...document.querySelectorAll('a[href^="mailto:"]')]
          .map(a => a.href.replace('mailto:', '').split('?')[0])
      );
      if (mailtoLinks.length > 0) {
        result.email = mailtoLinks[0];
      }
    }

  } catch (err) {
    log(`     · extractContacts(${websiteUrl}): ${err.message}`);
  }

  return result;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function findEmail({ text, html }) {
  const combined = text + ' ' + html;
  const matches = combined.match(PATTERNS.email) || [];

  const valid = matches.filter(email => {
    const domain = email.split('@')[1]?.toLowerCase();
    return domain && !EMAIL_BLACKLIST.some(b => domain.includes(b));
  });

  return valid[0] || null;
}

function findWhatsApp({ text, html, links }) {
  // 1. Buscar links directos de WhatsApp
  const waLink = links.find(l =>
    l.href.includes('wa.me') || l.href.includes('api.whatsapp.com')
  );
  if (waLink) {
    const match = waLink.href.match(/wa\.me\/(\+?[\d]+)/) ||
                  waLink.href.match(/phone=([\d+]+)/);
    if (match) return formatWhatsApp(match[1]);
  }

  // 2. Buscar en el texto con regex
  const combined = text + ' ' + html;
  for (const pattern of PATTERNS.whatsapp) {
    pattern.lastIndex = 0; // reset regex state
    const match = pattern.exec(combined);
    if (match) return formatWhatsApp(match[1] || match[0]);
  }

  return null;
}

function formatWhatsApp(number) {
  // Limpiar y normalizar número
  const clean = number.replace(/[\s\-().]/g, '');
  // Asegurar que tenga prefijo internacional
  if (clean.startsWith('0')) return null; // número local sin prefijo, no sirve
  return clean.startsWith('+') ? clean : `+${clean}`;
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

module.exports = { extractContacts };
