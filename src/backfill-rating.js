// Rellena el campo `rating` de los locales que quedaron sin él.
//
// Existe porque la primera corrida perdió el 63% de los ratings: Maps inserta un
// span placeholder con aria-label " estrellas" (sin número) que a veces queda
// antes del real en el DOM, y el querySelector agarraba ése. Ver extraerRating()
// en extractors.js.
//
// Sólo relee la ficha de Maps: NO vuelve a visitar los sitios web de los locales,
// que es la parte cara. Guarda checkpoint cada 25 locales, así que se puede
// cortar con Ctrl+C y volver a correr — los que ya tienen rating no se revisitan.

const fs = require('fs');
const { lanzarBrowser, nuevaPagina } = require('./browser');
const { extraerRating } = require('./extractors');
const { savePartial } = require('./storage');
const { randomDelay, log } = require('./utils');

const { listarZonas, resolverZona, archivosDe } = require('./zonas');

const FLAGS_VALIDOS = ['--piloto', '--visible', '--help', '-h'];
const esFlagValido = (a) => FLAGS_VALIDOS.includes(a) || a.startsWith('--zona=');
const CHECKPOINT_CADA = 25;
const DELAY_ENTRE_FICHAS = [2000, 4000];

function validarArgumentos() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('\nRellena el campo rating de los locales que quedaron sin él.\n');
    console.log('Uso:');
    console.log('  npm run backfill                       sobre la zona por defecto');
    console.log('  npm run backfill -- --zona=<clave>     sobre otra zona');
    console.log('  npm run backfill -- --piloto           sobre los archivos del piloto');
    console.log('\nFlags:');
    console.log('  --piloto        trabaja sobre los archivos del piloto');
    console.log('  --visible       abre el browser en vez de correr headless');
    console.log('  --zona=<clave>  zona a rellenar');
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

async function backfillRating() {
  validarArgumentos();

  const zona = resolverZona();
  const salida = archivosDe(zona.clave, process.argv.includes('--piloto')).salida;
  const archivoJson = salida.replace('.csv', '.json');

  if (!fs.existsSync(archivoJson)) {
    console.error(`\n✗ No existe ${archivoJson}. Corré el scraper primero.\n`);
    process.exit(1);
  }

  const todos = JSON.parse(fs.readFileSync(archivoJson, 'utf-8'));
  // Se mutan los objetos de `todos` en el lugar, así que al guardar se escribe
  // el archivo completo con los ratings nuevos y todo lo demás intacto.
  const pendientes = todos.filter(x => !x.rating && x.url);

  log(`${todos.length} locales en total | ${pendientes.length} sin rating`);
  if (!pendientes.length) {
    log('Nada que rellenar.');
    return;
  }
  const est = Math.round(pendientes.length * 6.5 / 60);
  log(`Estimado: ~${est} minutos. Ctrl+C corta sin perder lo hecho.\n`);

  const browser = await lanzarBrowser({ headless: !process.argv.includes('--visible') });
  const page = await nuevaPagina(browser);

  let recuperados = 0, sinRating = 0, errores = 0;

  try {
    for (let i = 0; i < pendientes.length; i++) {
      const local = pendientes[i];
      const pos = `[${i + 1}/${pendientes.length}]`;

      try {
        await page.goto(local.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.waitForSelector('h1', { timeout: 15000 });
        await randomDelay(1500, 2500);

        const rating = await page.evaluate(extraerRating);
        if (rating) {
          local.rating = rating;
          recuperados++;
          log(`${pos} ✓ ${local.nombre} → ${rating}`);
        } else {
          // Puede ser legítimo: un local nuevo sin reseñas no tiene rating.
          sinRating++;
          log(`${pos} · ${local.nombre} → sin rating en Maps`);
        }
      } catch (err) {
        errores++;
        log(`${pos} ✗ ${local.nombre} → ${err.message}`);
      }

      if ((i + 1) % CHECKPOINT_CADA === 0) savePartial(todos, salida);
      await randomDelay(...DELAY_ENTRE_FICHAS);
    }
  } finally {
    savePartial(todos, salida);
    await browser.close();
  }

  const conRating = todos.filter(x => x.rating).length;
  console.log('\n─── Backfill terminado ─────────────────────────────────────');
  console.log(`  Recuperados        : ${recuperados}`);
  console.log(`  Sin rating en Maps : ${sinRating}  (locales sin reseñas)`);
  console.log(`  Errores            : ${errores}`);
  console.log(`  Cobertura total    : ${conRating}/${todos.length} (${Math.round(conRating / todos.length * 100)}%)`);
  console.log('────────────────────────────────────────────────────────────');
}

backfillRating().catch(console.error);
