// Plazas donde puede correr el scraper.
//
// Antes la ubicación estaba hardcodeada en tres lugares distintos de scraper.js:
// los dos arrays de barrios y el sufijo "Buenos Aires" pegado dentro de
// buildSearches(). Para correrlo en otra ciudad había que editar código fuente
// en los tres, y era fácil dejarse un "Buenos Aires" colgado y contaminar la
// corrida entera sin notarlo hasta el final.
//
// Para agregar una ciudad: copiá el bloque de una zona existente, cambiá
// `ciudad` y los barrios, y corré `npm run piloto -- --zona=<clave>` para
// validar que Maps devuelva lo esperado antes de la corrida larga.

// ─── Categorías (compartidas por todas las zonas salvo override) ─────────────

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

// ─── Zonas ───────────────────────────────────────────────────────────────────
// Cada zona puede sobrescribir las categorías con `categoriasFull` /
// `categoriasCore` si su gastronomía es distinta.

const ZONAS = {
  caba: {
    nombre: 'CABA',
    // Se le pega a cada búsqueda: "pizzerías Caballito Buenos Aires".
    ciudad: 'Buenos Aires',

    barriosFull: [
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
    ],

    barriosCore: [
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
    ],

    // Sub-zonas que conviene buscar aparte del barrio madre: Maps las trata como
    // polígonos propios y devuelve locales que "Palermo" solo no trae.
    subzonas: [
      { zona: 'Palermo Soho', categorias: ['restaurantes', 'bares'] },
      { zona: 'Palermo Hollywood', categorias: ['restaurantes', 'bares'] },
    ],
  },
};

// ─── API ─────────────────────────────────────────────────────────────────────

const ZONA_POR_DEFECTO = 'caba';

function listarZonas() {
  return Object.keys(ZONAS);
}

// Devuelve la zona pedida con `--zona=<clave>`, o null si la clave no existe.
// Null y no una excepción: quien llama decide cómo reportar el error.
function resolverZona(argv = process.argv) {
  const arg = argv.find(a => a.startsWith('--zona='));
  const clave = (arg ? arg.slice('--zona='.length) : ZONA_POR_DEFECTO).toLowerCase();
  return ZONAS[clave] ? { clave, ...ZONAS[clave] } : null;
}

function construirBusquedas(zona) {
  const full = zona.categoriasFull || CATEGORIAS_FULL;
  const core = zona.categoriasCore || CATEGORIAS_CORE;
  const out = [];

  for (const barrio of zona.barriosFull || []) {
    for (const cat of full) out.push(`${cat} ${barrio} ${zona.ciudad}`);
  }
  for (const barrio of zona.barriosCore || []) {
    for (const cat of core) out.push(`${cat} ${barrio} ${zona.ciudad}`);
  }
  for (const sub of zona.subzonas || []) {
    for (const cat of sub.categorias) out.push(`${cat} ${sub.zona} ${zona.ciudad}`);
  }

  return [...new Set(out)];
}

// Nombres de archivo por zona. Sin esto, correr Córdoba pisaría el progreso y
// los resultados de CABA — el mismo choque que ya evitamos con el piloto.
function archivosDe(clave, piloto = false) {
  return {
    salida: piloto ? `./piloto_${clave}.csv` : `./resultados_${clave}.csv`,
    progreso: piloto ? `./progreso_piloto_${clave}.json` : `./progreso_${clave}.json`,
  };
}

module.exports = {
  ZONAS,
  CATEGORIAS_FULL,
  CATEGORIAS_CORE,
  ZONA_POR_DEFECTO,
  listarZonas,
  resolverZona,
  construirBusquedas,
  archivosDe,
};
