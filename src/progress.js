const fs = require('fs');

// El piloto lleva su propio archivo de progreso: si compartiera el de la corrida
// real, una prueba de 15 locales pisaría el avance de la corrida larga.
const PROGRESS_FILE = process.argv.includes('--piloto')
  ? './progreso_piloto.json'
  : './progreso.json';

function loadProgress() {
  if (!fs.existsSync(PROGRESS_FILE)) {
    return { completedUrls: [], results: [], lastSearchIndex: 0 };
  }
  try {
    const data = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf-8'));
    console.log(`\n⚡ Progreso anterior encontrado: ${data.results.length} locales ya scrapeados.`);
    console.log(`   Retomando desde búsqueda #${data.lastSearchIndex + 1}...\n`);
    return data;
  } catch {
    return { completedUrls: [], results: [], lastSearchIndex: 0 };
  }
}

function saveProgress(results, completedUrls, lastSearchIndex) {
  const data = { completedUrls, results, lastSearchIndex, updatedAt: new Date().toISOString() };
  fs.writeFileSync(PROGRESS_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function clearProgress() {
  if (fs.existsSync(PROGRESS_FILE)) {
    fs.unlinkSync(PROGRESS_FILE);
    console.log('🗑️  Progreso anterior borrado. Empezando desde cero.\n');
  }
}

module.exports = { loadProgress, saveProgress, clearProgress };