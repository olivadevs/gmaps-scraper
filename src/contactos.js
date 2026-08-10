// Fase 2: visita el sitio web de cada local y extrae mail y WhatsApp.
//
// Vive aparte de scraper.js porque es trabajo contra TERCEROS, no contra Google.
// Antes se hacía dentro del loop de Maps, y eso le hacía pagar delays que no le
// correspondían: cada sitio quedaba encajado entre dos pausas de 8-15s pensadas
// para no irritar a Maps. En la corrida de CABA fueron 1189 sitios en serie,
// unas 3,2 h. Acá, con varias páginas a la vez y sin esas pausas, es del orden
// de 25 minutos.
//
// Es idempotente y se puede cortar: cada local visitado queda marcado con
// `contactosAt`, así que volver a correrlo sólo toma los que faltan.

const fs = require('fs');
const { lanzarBrowser, nuevaPagina, bloquearRecursosPesados } = require('./browser');
const { extractContacts } = require('./extractors');
const { clasificarSitio } = require('./sitios');
const { savePartial } = require('./storage');
const { randomDelay, log } = require('./utils');
const { listarZonas, resolverZona, archivosDe } = require('./zonas');

// Cuántos sitios a la vez. Son dominios distintos entre sí, así que no hay
// riesgo de castigar a un servidor puntual; el techo lo pone la RAM del browser.
const CONCURRENCIA = 5;
const CHECKPOINT_CADA = 25;

// Pausa entre sitios de un mismo trabajador. Es cortesía con el sitio del local,
// no protección contra Google: por eso es de milisegundos y no de segundos.
const DELAY_ENTRE_SITIOS = [400, 1200];

const FLAGS_VALIDOS = ['--piloto', '--visible', '--forzar', '--help', '-h'];
const esFlagValido = (a) => FLAGS_VALIDOS.includes(a) || a.startsWith('--zona=');

function validarArgumentos() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    console.log('\nFase 2: extrae mail y WhatsApp de los sitios web de los locales.\n');
    console.log('Uso:');
    console.log('  npm run contactos                    sobre la zona por defecto');
    console.log('  npm run contactos -- --zona=<clave>  sobre otra zona');
    console.log('\nFlags:');
    console.log('  --piloto        trabaja sobre los archivos del piloto');
    console.log('  --forzar        revisita también los locales ya revisados');
    console.log('  --visible       abre el browser en vez de correr headless');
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

// Un local está pendiente si tiene sitio y todavía no lo visitamos. Un mail o un
// WhatsApp ya cargados también cuentan como visita hecha: los datos de la
// primera corrida de CABA son anteriores a que existiera `contactosAt` y no
// tiene sentido rehacerlos.
function estaPendiente(local, forzar) {
  if (!local.website) return false;

  // Instagram queda afuera incluso con --forzar: es una SPA detrás de login y
  // rastrear su HTML rindió 5% de contactos contra 62% de los sitios propios.
  // El contacto ahí es el handle, que sale de clasificar la URL sin visitar
  // nada. En CABA eso ahorra visitar 445 de 1189 sitios (~9 min de fase 2).
  //
  // No es gratis y la decisión fue deliberada: de esos 445, 23 sí daban un mail
  // o WhatsApp al visitarlos. Pero los 23 ya eran contactables por su handle,
  // así que lo que se pierde son canales secundarios, no locales alcanzables.
  //
  // Facebook y Linktree SÍ se visitan: rinden 52% y 77%. Meterlos en la misma
  // bolsa de "redes sociales" tiraría contactos que hoy funcionan.
  const tipo = local.tipoSitio || clasificarSitio(local.website).tipo;
  if (tipo === 'instagram') return false;

  if (forzar) return true;
  return !local.contactosAt && !local.email && !local.whatsapp;
}

// Reparte los pendientes entre N trabajadores. Cada uno tiene su propia página y
// va tomando el siguiente de la cola. `siguiente++` es seguro sin lock: JS es de
// un solo hilo y no hay await entre la lectura y el incremento.
async function repartirEnTrabajadores(browser, pendientes, alTerminarUno) {
  let siguiente = 0;

  const trabajador = async () => {
    const page = await nuevaPagina(browser);
    await bloquearRecursosPesados(page);

    try {
      while (true) {
        const i = siguiente++;
        if (i >= pendientes.length) break;

        const local = pendientes[i];
        let resultado = { email: null, whatsapp: null };
        let error = null;

        try {
          resultado = await extractContacts(page, local.website);
        } catch (err) {
          error = err.message;
        }

        local.email = resultado.email;
        local.whatsapp = resultado.whatsapp;
        local.contactosAt = new Date().toISOString();

        alTerminarUno(local, error);
        await randomDelay(...DELAY_ENTRE_SITIOS);
      }
    } finally {
      await page.close().catch(() => {});
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCIA }, trabajador));
}

async function buscarContactos() {
  validarArgumentos();

  const zona = resolverZona();
  const piloto = process.argv.includes('--piloto');
  const forzar = process.argv.includes('--forzar');
  const salida = archivosDe(zona.clave, piloto).salida;
  const archivoJson = salida.replace('.csv', '.json');

  if (!fs.existsSync(archivoJson)) {
    console.error(`\n✗ No existe ${archivoJson}. Corré primero la fase 1 (npm start).\n`);
    process.exit(1);
  }

  // Se mutan los objetos de `todos` en el lugar, así que al guardar se escribe
  // el archivo entero con los contactos nuevos y todo lo demás intacto.
  const todos = JSON.parse(fs.readFileSync(archivoJson, 'utf-8'));
  const pendientes = todos.filter(l => estaPendiente(l, forzar));
  const conWeb = todos.filter(l => l.website).length;

  log(`${todos.length} locales | ${conWeb} con sitio web | ${pendientes.length} por visitar`);
  if (!pendientes.length) {
    log('Nada pendiente. (Usá --forzar para revisitar todo.)');
    return;
  }

  const est = Math.max(1, Math.round(pendientes.length * 6.5 / CONCURRENCIA / 60));
  log(`Estimado: ~${est} min con ${CONCURRENCIA} sitios a la vez. Ctrl+C corta sin perder lo hecho.\n`);

  const browser = await lanzarBrowser({ headless: !process.argv.includes('--visible') });

  let hechos = 0, conMail = 0, conWa = 0, errores = 0;

  try {
    await repartirEnTrabajadores(browser, pendientes, (local, error) => {
      hechos++;
      if (local.email) conMail++;
      if (local.whatsapp) conWa++;
      if (error) errores++;

      const pos = `[${hechos}/${pendientes.length}]`;
      const hallazgo = error
        ? `✗ ${error}`
        : (local.email || local.whatsapp)
          ? `✓ ${local.email || '-'} | ${local.whatsapp || '-'}`
          : '· sin contacto en el sitio';
      log(`${pos} ${local.nombre} → ${hallazgo}`);

      if (hechos % CHECKPOINT_CADA === 0) savePartial(todos, salida);
    });
  } finally {
    savePartial(todos, salida);
    await browser.close();
  }

  const totalMail = todos.filter(l => l.email).length;
  const totalWa = todos.filter(l => l.whatsapp).length;
  console.log('\n─── Fase 2 terminada ───────────────────────────────────────');
  console.log(`  Sitios visitados   : ${hechos}`);
  console.log(`  Con email          : ${conMail}`);
  console.log(`  Con WhatsApp       : ${conWa}`);
  console.log(`  Errores de sitio   : ${errores}  (caídos, timeout, dominio vencido)`);
  console.log(`  ── Totales del archivo ──`);
  console.log(`  Con email          : ${totalMail}/${todos.length}`);
  console.log(`  Con WhatsApp       : ${totalWa}/${todos.length}`);
  console.log(`  Contactables       : ${todos.filter(l => l.email || l.whatsapp).length}/${todos.length}`);
  console.log('────────────────────────────────────────────────────────────');
}

buscarContactos().catch(console.error);
