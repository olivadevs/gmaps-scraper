// Clasifica lo que Maps guarda en el campo "sitio web".
//
// Maps deja poner cualquier URL ahí, y en gastronomía porteña buena parte de los
// locales pone su Instagram en vez de una web. En la corrida de CABA fueron 445
// de 1189 (37%). Ese caso rendía 5% de contactos contra 62% de los sitios
// propios: Instagram es una SPA detrás de login, así que rastrear el HTML no
// devuelve nada. Figuraban como fracasos cuando en realidad el canal de contacto
// estaba ahí, sólo que no es un mail.
//
// Facebook (52%) y Linktree (77%) SÍ rinden con el extractor, así que se
// clasifican para poder segmentar pero se siguen visitando igual.

// Primeros segmentos de instagram.com que no son un perfil.
const RESERVADOS_IG = new Set([
  'accounts', 'p', 'reel', 'reels', 'explore', 'stories', 'direct',
  'tv', 's', 'about', 'legal', 'privacy', 'developer', 'challenge',
]);

function hostDe(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  } catch {
    return null;
  }
}

// Saca el @usuario de una URL de Instagram, o null si no es un perfil.
function handleInstagram(url) {
  let u;
  try { u = new URL(url); } catch { return null; }

  let segmentos = u.pathname.split('/').filter(Boolean);

  // "/accounts/login/?next=/bodegonparque/" — el handle viene en el parámetro,
  // no en el path. Maps guarda esta forma cuando el perfil se copió estando
  // deslogueado.
  if (segmentos[0] === 'accounts') {
    const next = u.searchParams.get('next');
    segmentos = next ? next.split('/').filter(Boolean) : [];
  }

  // Alcanza con el primer segmento: /handle/, /handle/profilecard/ y
  // /handle/related_profiles/ son todos el mismo perfil.
  const handle = (segmentos[0] || '').toLowerCase();
  if (!handle || RESERVADOS_IG.has(handle)) return null;
  if (!/^[a-z0-9._]{1,30}$/.test(handle)) return null;

  return handle;
}

// Devuelve { tipo, instagram }. `tipo` es null si no hay URL.
function clasificarSitio(url) {
  const host = hostDe(url);
  if (!host) return { tipo: null, instagram: null };

  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    const handle = handleInstagram(url);
    // Un link de Instagram que no apunta a un perfil (una publicación suelta,
    // por ejemplo) no sirve para contactar: se marca como red pero sin handle.
    return { tipo: 'instagram', instagram: handle };
  }

  if (host === 'facebook.com' || host.endsWith('.facebook.com') || host === 'fb.com' || host === 'fb.me') {
    return { tipo: 'facebook', instagram: null };
  }

  if (host === 'linktr.ee' || host === 'linktree.com') {
    return { tipo: 'linktree', instagram: null };
  }

  if (host === 'wa.me' || host === 'api.whatsapp.com' || host === 'whatsapp.com') {
    return { tipo: 'whatsapp', instagram: null };
  }

  return { tipo: 'web', instagram: null };
}

module.exports = { clasificarSitio, handleInstagram, hostDe };
