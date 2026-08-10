// Marca qué locales son sucursales de una misma cadena, para poder armar una
// lista de contacto sin escribirle 19 veces al mismo dueño.
//
// Es puro: no abre browser ni toca la red. Corre en menos de un segundo y es
// idempotente, así que se puede volver a pasar cada vez que cambien las reglas
// de src/grupos.js o después de sumar contactos con la fase 2.

const fs = require('fs');
const { agruparLocales } = require('./grupos');
const { savePartial } = require('./storage');
const { listarZonas, resolverZona, archivosDe } = require('./zonas');

const FLAGS_VALIDOS = ['--piloto', '--help', '-h'];
const esFlagValido = (a) => FLAGS_VALIDOS.includes(a) || a.startsWith('--zona=');

function validarArgumentos() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    console.log('\nMarca las sucursales de una misma cadena.');
    console.log('No scrapea nada: trabaja sobre el archivo que ya tenés.\n');
    console.log('Uso:');
    console.log('  npm run agrupar                    zona por defecto');
    console.log('  npm run agrupar -- --zona=<clave>  otra zona');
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

function agrupar() {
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
  const asignaciones = agruparLocales(todos);

  todos.forEach((local, i) => Object.assign(local, asignaciones[i]));
  savePartial(todos, salida);

  const cadenas = new Map();
  todos.forEach(l => {
    if (l.grupo) cadenas.set(l.grupo, l.localesEnGrupo);
  });

  const contactable = (l) => l.email || l.whatsapp || l.instagram;
  const contactables = todos.filter(contactable);
  const destinatarios = contactables.filter(l => l.esContactoPrincipal);

  console.log('\n─── Agrupación de cadenas ──────────────────────────────────');
  console.log(`  Locales            : ${todos.length}`);
  console.log(`  Cadenas detectadas : ${cadenas.size}`);
  console.log(`  Locales en cadena  : ${todos.filter(l => l.grupo).length}`);
  console.log('');
  console.log('  Cadenas más grandes:');
  [...cadenas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
    .forEach(([nombre, n]) => console.log(`    ${nombre.padEnd(18)}${String(n).padStart(3)} locales`));
  console.log('');
  console.log('  ── Lista de contacto ──');
  console.log(`  Contactables            : ${contactables.length}`);
  console.log(`  Destinatarios distintos : ${destinatarios.length}`);
  console.log(`  Mails de más evitados   : ${contactables.length - destinatarios.length}`);
  console.log('────────────────────────────────────────────────────────────');
  console.log('\n  Para la lista final, filtrá esContactoPrincipal = true');
  console.log(`\n📄 Escrito en ${salida} y su .json`);
}

agrupar();
