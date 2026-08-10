const fs = require('fs');
const path = require('path');

// `instagram` y `tipoSitio` van pegados a `website` porque salen de clasificarlo:
// en CABA el 37% de los locales pone su Instagram donde debería ir la web, y sin
// estas columnas ese contacto queda invisible en el CSV.
const HEADERS = [
  'nombre', 'categoria', 'direccion', 'telefono',
  'email', 'whatsapp', 'instagram',
  'website', 'tipoSitio', 'rating',
  // Agrupación de cadenas: filtrando esContactoPrincipal=true queda la lista de
  // contacto sin repetirle 19 veces al mismo dueño.
  'grupo', 'localesEnGrupo', 'esContactoPrincipal',
  'url', 'fechaScraping',
];

function toCsv(results) {
  return [
    HEADERS.join(','),
    ...results.map(r =>
      HEADERS.map(h => {
        const val = r[h] ?? '';
        const safe = String(val)
          .replace(/\r?\n/g, ' ')
          .replace(/"/g, '""');
        return `"${safe}"`;
      }).join(',')
    ),
  ].join('\n');
}

// Guardado silencioso (para checkpoints en cada local)
function savePartial(results, outputFile) {
  if (!results.length) return;
  const csvPath = outputFile;
  const jsonPath = outputFile.replace('.csv', '.json');
  fs.writeFileSync(csvPath, toCsv(results), 'utf-8');
  fs.writeFileSync(jsonPath, JSON.stringify(results, null, 2), 'utf-8');
}

// Guardado final con resumen
async function saveResults(results, outputFile) {
  if (results.length === 0) {
    console.log('Sin resultados para guardar.');
    return;
  }

  savePartial(results, outputFile);
  const csvPath = outputFile;
  const jsonPath = outputFile.replace('.csv', '.json');

  console.log(`\n📄 CSV  → ${path.resolve(csvPath)}`);
  console.log(`📦 JSON → ${path.resolve(jsonPath)}`);
  console.log(`\n📊 Resumen:`);
  console.log(`   Total locales: ${results.length}`);
  console.log(`   Con email:     ${results.filter(r => r.email).length}`);
  console.log(`   Con WhatsApp:  ${results.filter(r => r.whatsapp).length}`);
  console.log(`   Con ambos:     ${results.filter(r => r.email && r.whatsapp).length}`);
}

module.exports = { saveResults, savePartial };
