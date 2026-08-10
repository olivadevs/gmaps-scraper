// Agrupa locales que pertenecen a la misma cadena, para no contactar 19 veces
// al mismo dueño. Lucciano's aparece 19 veces en CABA, BIG PIZZA 15, Fabric
// Sushi 10.
//
// La asimetría que ordena todo el diseño: unir dos locales que NO son la misma
// cadena hace que uno de los dos nunca se contacte — se pierde un lead. Separar
// una cadena que sí lo era sólo cuesta un mail de más. Por eso conviene ser
// conservador: ante la duda, no agrupar.

// Palabras que no distinguen una marca: aparecen en cientos de nombres.
const PALABRAS_VACIAS = new Set([
  'el', 'la', 'los', 'las', 'de', 'del', 'y', 'the', 'and',
  'bar', 'cafe', 'resto', 'restaurant', 'restaurante', 'pizzeria', 'pizza',
  'parrilla', 'sushi', 'grill', 'casa', 'club', 'san', 'don', 'buenos', 'aires',
]);

function tokensDeNombre(nombre) {
  return new Set(
    (nombre || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')   // saca tildes
      .replace(/[^a-z0-9 ]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 2 && !PALABRAS_VACIAS.has(w))
  );
}

// El token que comparten TODOS los nombres, o null si no hay ninguno.
//
// Es la defensa contra las plataformas. menu.fu.do, pedidos.masdelivery.com o
// turismo.buenosaires.gob.ar aparecen como "sitio web" de locales que no tienen
// nada que ver entre sí; agruparlos por dominio los uniría y perderíamos leads.
// Una cadena real comparte la marca en el nombre: "Lucciano's Palermo Soho" y
// "Lucciano's Recoleta" comparten "lucciano".
function tokenComun(nombres) {
  if (nombres.length < 2) return null;
  const sets = nombres.map(tokensDeNombre);
  const comunes = [...sets[0]].filter(t => sets.every(s => s.has(t)));
  // El más largo suele ser el más distintivo ("lucciano" antes que "sur")
  return comunes.sort((a, b) => b.length - a.length)[0] || null;
}

// Nombre legible para la cadena: el más corto del grupo, sin el sufijo de
// sucursal. "BIG PIZZA (Montserrat 3)" y "BIG PIZZA (Pompeya 2)" → "BIG PIZZA";
// "Lucciano's Palermo Soho" y "Lucciano's" → "Lucciano's".
function nombreDeGrupo(nombres) {
  const limpios = nombres
    .map(n => String(n || '').split('(')[0].replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (!limpios.length) return String(nombres[0] || 'sin nombre');
  return limpios.sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
}

function hostDe(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

// Señales por las que dos locales pueden ser la misma cadena, de más a menos
// específica. Todas se validan después contra el token del nombre.
function clavesDe(local) {
  const claves = [];
  if (local.email) claves.push('mail:' + local.email.toLowerCase());
  if (local.instagram) claves.push('ig:' + local.instagram.toLowerCase());
  if (local.telefono) claves.push('tel:' + local.telefono.replace(/\D/g, ''));
  if (local.tipoSitio === 'web') {
    // Hostname COMPLETO, no dominio raíz: elpreferido.meitre.com y
    // mision.meitre.com son restaurantes distintos sobre la misma plataforma.
    const h = hostDe(local.website);
    if (h) claves.push('host:' + h);
  }
  return claves;
}

// Union-find para encadenar señales: si A comparte mail con B y B comparte
// dominio con C, los tres son la misma cadena.
function crearUnionFind(n) {
  const padre = Array.from({ length: n }, (_, i) => i);
  const raiz = (i) => (padre[i] === i ? i : (padre[i] = raiz(padre[i])));
  return {
    raiz,
    unir(a, b) {
      const ra = raiz(a), rb = raiz(b);
      if (ra !== rb) padre[rb] = ra;
    },
  };
}

// Devuelve un array paralelo a `locales` con { grupo, localesEnGrupo,
// esContactoPrincipal } para cada uno.
function agruparLocales(locales) {
  const uf = crearUnionFind(locales.length);

  // 1. Candidatos: locales que comparten alguna señal
  const porClave = new Map();
  locales.forEach((local, i) => {
    for (const clave of clavesDe(local)) {
      if (!porClave.has(clave)) porClave.set(clave, []);
      porClave.get(clave).push(i);
    }
  });

  // 2. Sólo se unen si además comparten un token de marca en el nombre
  for (const indices of porClave.values()) {
    if (indices.length < 2) continue;
    if (!tokenComun(indices.map(i => locales[i].nombre))) continue;
    for (let k = 1; k < indices.length; k++) uf.unir(indices[0], indices[k]);
  }

  // 3. Materializa los grupos
  const miembros = new Map();
  locales.forEach((_, i) => {
    const r = uf.raiz(i);
    if (!miembros.has(r)) miembros.set(r, []);
    miembros.get(r).push(i);
  });

  const salida = locales.map(() => null);

  // La etiqueta se arma con el nombre más corto del grupo, no con el token: el
  // token es un artefacto interno y encima colisiona. "BIG PIZZA" y "Big Pons"
  // son cadenas distintas que comparten el token "big"; si las dos se llamaran
  // igual, filtrar por `grupo` mezclaría dos negocios.
  const etiquetasUsadas = new Map();

  for (const indices of miembros.values()) {
    if (indices.length === 1) {
      salida[indices[0]] = { grupo: null, localesEnGrupo: 1, esContactoPrincipal: true };
      continue;
    }

    const nombres = indices.map(i => locales[i].nombre);
    let etiqueta = nombreDeGrupo(nombres);

    // Si aun así dos grupos quedaran con el mismo nombre, se desempata con el
    // dominio para que la etiqueta siga identificando a UNA cadena.
    if (etiquetasUsadas.has(etiqueta)) {
      const host = hostDe(locales[indices[0]].website);
      etiqueta = host ? `${etiqueta} (${host})` : `${etiqueta} #${etiquetasUsadas.get(etiqueta) + 1}`;
    }
    etiquetasUsadas.set(etiqueta, (etiquetasUsadas.get(etiqueta) || 0) + 1);

    // El principal es el que más canales de contacto tiene: es el que conviene
    // que quede en la lista de contacto cuando se filtra por grupo.
    const canales = (i) => {
      const l = locales[i];
      return (l.email ? 4 : 0) + (l.whatsapp ? 2 : 0) + (l.instagram ? 1 : 0);
    };
    const principal = [...indices].sort((a, b) =>
      canales(b) - canales(a) ||
      (parseFloat(locales[b].rating) || 0) - (parseFloat(locales[a].rating) || 0) ||
      String(locales[a].nombre).localeCompare(String(locales[b].nombre))
    )[0];

    for (const i of indices) {
      salida[i] = {
        grupo: etiqueta,
        localesEnGrupo: indices.length,
        esContactoPrincipal: i === principal,
      };
    }
  }

  return salida;
}

module.exports = { agruparLocales, tokenComun, tokensDeNombre, nombreDeGrupo, clavesDe, hostDe };
