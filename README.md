# 🍽️ Google Maps Gastronomic Scraper

Extrae contactos (email y WhatsApp) de restaurantes, bares y locales gastronómicos desde Google Maps.

## Instalación

```bash
npm install
```

## Uso

1. Editá la configuración en `src/scraper.js`:

```js
const CONFIG = {
  searchQuery: 'restaurantes Palermo Buenos Aires',  // Tu búsqueda
  maxResults: 50,      // Cuántos locales
  headless: true,      // false = ver el browser en vivo
  outputFile: './resultados.csv',
};
```

2. Ejecutá el scraper:

```bash
npm start
```

3. Los resultados se guardan en:
   - `resultados.csv` — para Excel/Sheets
   - `resultados.json` — para procesamiento

## Ejemplos de búsqueda

```
"restaurantes Palermo Buenos Aires"
"bares Belgrano CABA"
"pizzerias San Isidro"
"cafeterías Rosario"
```

## Qué extrae

| Campo       | Fuente         |
|-------------|----------------|
| Nombre      | Google Maps    |
| Categoría   | Google Maps    |
| Dirección   | Google Maps    |
| Teléfono    | Google Maps    |
| Rating      | Google Maps    |
| **Email**   | Sitio web propio |
| **WhatsApp**| Sitio web propio |

## Estructura del proyecto

```
gmaps-scraper/
├── src/
│   ├── scraper.js      # Lógica principal y navegación
│   ├── extractors.js   # Extracción de email/WhatsApp
│   ├── storage.js      # Guardado de resultados
│   └── utils.js        # Helpers (delays, logs)
├── package.json
└── README.md
```

## Notas importantes

- El scraper usa delays aleatorios para evitar ser bloqueado
- Utiliza `puppeteer-extra-plugin-stealth` para evasión de detección
- Los emails y WhatsApp se extraen del **sitio web del local**, no de Google Maps
- Si el local no tiene sitio web, solo se obtienen los datos de la ficha de Maps

## Limitaciones conocidas

- Google Maps puede pedir CAPTCHA en búsquedas muy largas → reducí `maxResults`
- Algunos sitios web bloquean bots → ese local queda sin email/WA pero se guarda igual
- No todos los locales tienen sitio web ni publican sus datos de contacto
