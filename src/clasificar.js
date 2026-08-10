// Clasifica el campo `website` de un archivo de resultados ya scrapeado y saca
// el handle de Instagram a su propia columna.
//
// Es puro: no abre browser ni toca la red, sólo relee lo que ya está en disco.
// Corre en menos de un segundo y es idempotente, así que se puede volver a
// pasar cada vez que cambien las reglas de src/sitios.js.
//
// El scraper ya clasifica al vuelo desde que existe sitios.js; esto es para los
// archivos scrapeados antes.

const fs = require('fs');
const { clasificarSitio } = require('./sitios');
const { savePartial } = require('./storage');
const { listarZonas, resolverZona, archivosDe } = require('./zonas');

const FLAGS_VALIDOS = ['--piloto', '--help', '-h'];
const esFlagValido = (a) => FLAGS_VALIDOS.includes(a) || a.startsWith('--zona=');

function validarArgumentos() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    console.log('\nClasifica el campo website y extrae el handle de Instagram.');
    console.log('No scrapea nada: trabaja sobre el archivo que ya tenés.\n');
    console.log('Uso:');
    console.log('  npm run clasificar                    zona por defecto');
    console.log('  npm run clasificar -- --zona=<clave>  otra zona');
    console.log('\nFlags:');
    console.log('  --piloto        trabaja sobre los archivos del piloto');
    console.log('  --zona=<clave>  zona a procesar');
    console.log(`\nZonas disponibles: ${listarZonas().join(', ')}`);
    console.log('');
    process.exit(0);
  }

  const desconocidos = args.filter(a => !esFlagValido(a));
  if (desconocidos.length) {
    console.error(`\n✗ Argumento(s) desconocido(s): ${desconocidos.join(', ')}`);
    console.error(`  Válidos: ${FLAGS_VALIDOS.join(', ')}, --zona=<clave>\n`);
    process.exit(1);
  }

  if (!resolverZona()) {
    const pedida = args.find(a => a.startsWith('--zona=')).slice('--zona='.length);
    console.error(`\n✗ La zona "${pedida}" no existe.`);
    console.error(`  Disponibles: ${listarZonas().join(', ')}\n`);
    process.exit(1);
  }
}

function clasificarArchivo() {
  validarArgumentos();

  const zona = resolverZona();
  const piloto = process.argv.includes('--piloto');
  const salida = archivosDe(zona.clave, piloto).salida;
  const archivoJson = salida.replace('.csv', '.json');

  if (!fs.existsSync(archivoJson)) {
    console.error(`\n✗ No existe ${archivoJson}. Corré primero la fase 1 (npm start).\n`);
    process.exit(1);
  }

  const todos = JSON.parse(fs.readFileSync(archivoJson, 'utf-8'));

  const conteo = {};
  let conHandle = 0, sinHandle = 0;

  for (const local of todos) {
    const { tipo, instagram } = clasificarSitio(local.website);
    local.tipoSitio = tipo;
    local.instagram = instagram;

    const clave = tipo || 'sin sitio';
    conteo[clave] = (conteo[clave] || 0) + 1;
    if (tipo === 'instagram') (instagram ? conHandle++ : sinHandle++);
  }

  savePartial(todos, salida);

  const contactable = (l) => l.email || l.whatsapp || l.instagram;
  const antes = todos.filter(l => l.email || l.whatsapp).length;
  const ahora = todos.filter(contactable).length;

  console.log('\n─── Clasificación ──────────────────────────────────────────');
  for (const [tipo, n] of Object.entries(conteo).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${tipo.padEnd(12)}${String(n).padStart(5)}`);
  }
  if (sinHandle) {
    console.log(`\n  ${sinHandle} link de Instagram no apunta a un perfil (publicación`);
    console.log('  suelta o similar): quedan marcados pero sin handle.');
  }
  console.log('\n  ── Contactables ──');
  console.log(`  Sólo mail o WhatsApp : ${antes}/${todos.length} (${Math.round(antes / todos.length * 100)}%)`);
  console.log(`  Sumando Instagram    : ${ahora}/${todos.length} (${Math.round(ahora / todos.length * 100)}%)`);
  console.log(`  Ganados              : +${ahora - antes}`);
  console.log('────────────────────────────────────────────────────────────');
  console.log(`\n📄 Escrito en ${salida} y su .json`);
}

clasificarArchivo();
