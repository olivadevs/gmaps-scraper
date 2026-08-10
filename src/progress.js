const fs = require('fs');
const crypto = require('crypto');
const { resolverZona, archivosDe, ZONA_POR_DEFECTO } = require('./zonas');

// Un archivo de progreso por zona y por modo. El piloto ya tenía el suyo —si
// compartiera el de la corrida real, una prueba de 15 locales pisaría el avance
// de la corrida larga— y ahora la zona suma la misma razón: correr Córdoba no
// puede pisar lo que se lleva scrapeado de CABA.
//
// Si la zona no existe, scraper.js corta con un error claro antes de usar esto;
// el fallback está sólo para que el require no explote.
const zonaActual = resolverZona();
const PROGRESS_FILE = archivosDe(
  zonaActual ? zonaActual.clave : ZONA_POR_DEFECTO,
  process.argv.includes('--piloto')
).progreso;

// `lastSearchIndex` es POSICIONAL, así que sólo tiene sentido contra la misma
// lista de búsquedas que lo generó. Editar zonas.js —agregar un barrio, sumar
// una categoría— corre todos los índices, y un progreso a medio camino retomaría
// en el lugar equivocado sin decir nada. La huella detecta ese caso.
function huellaDe(searches) {
  return crypto.createHash('sha1').update(searches.join('\n')).digest('hex').slice(0, 12);
}

function loadProgress(searches = []) {
  const vacio = { completedUrls: [], results: [], lastSearchIndex: 0 };
  if (!fs.existsSync(PROGRESS_FILE)) return vacio;

  let data;
  try {
    data = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf-8'));
  } catch {
    return vacio;
  }

  console.log(`\n⚡ Progreso anterior encontrado: ${data.results.length} locales ya scrapeados.`);

  const huellaActual = huellaDe(searches);
  if (data.huella && data.huella !== huellaActual) {
    console.log('   ⚠️  La lista de búsquedas cambió desde ese guardado.');
    console.log('   El índice guardado ya no corresponde, así que se rehacen las');
    console.log('   búsquedas desde el principio — pero los locales ya scrapeados');
    console.log('   se conservan y no se vuelven a visitar.\n');
    return { ...data, lastSearchIndex: 0 };
  }

  console.log(`   Retomando desde búsqueda #${data.lastSearchIndex + 1}...\n`);
  return data;
}

function saveProgress(results, completedUrls, lastSearchIndex, searches = []) {
  const data = {
    completedUrls,
    results,
    lastSearchIndex,
    huella: huellaDe(searches),
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function clearProgress() {
  if (fs.existsSync(PROGRESS_FILE)) {
    fs.unlinkSync(PROGRESS_FILE);
    console.log('🗑️  Progreso anterior borrado. Empezando desde cero.\n');
  }
}

module.exports = { loadProgress, saveProgress, clearProgress };