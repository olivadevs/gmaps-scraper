// Espera aleatoria para simular comportamiento humano
function randomDelay(min, max) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Logger con timestamp
function log(msg) {
  const time = new Date().toLocaleTimeString('es-AR');
  console.log(`[${time}] ${msg}`);
}

module.exports = { randomDelay, log };
