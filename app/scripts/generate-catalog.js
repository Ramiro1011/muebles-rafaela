// Genera app/static/catalogo.json a partir de Firestore, para que la vista
// pública lo sirva desde el CDN en vez de leer Firestore en vivo. Corre
// antes de "build" y "dev" (ver "prebuild"/"predev" en package.json).
//
// "prebuild" pasa --strict: ahí es fatal si falta la credencial o es
// inválida — nunca deployar con un catálogo vacío o desactualizado en
// silencio. No se puede detectar esto con una variable de entorno del
// hosting (CF_PAGES es específica de Cloudflare Pages y no existe en
// Workers Builds ni en Netlify), por eso el flag explícito. En dev local
// ("predev", sin --strict) es tolerante: si falta la credencial, avisa y
// deja lo que ya haya (o escribe un catálogo vacío la primera vez), para
// no romper "cloná y npm run dev".

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const __dirname = dirname(fileURLToPath(import.meta.url)); // app/scripts
const APP_DIR = join(__dirname, '..');
const STATIC_DIR = join(APP_DIR, 'static');
const OUTPUT_FILE = join(STATIC_DIR, 'catalogo.json');
const ES_STRICT = process.argv.includes('--strict');

function catalogoVacio() {
  return {
    generadoEn: new Date().toISOString(),
    productos: [],
    categorias: [],
    config: {
      catalogo: { mostrarPrecios: true },
      landing: {},
      nosotros: {},
      contacto: {},
    },
  };
}

function escribir(catalogo) {
  if (!existsSync(STATIC_DIR)) mkdirSync(STATIC_DIR, { recursive: true });
  writeFileSync(OUTPUT_FILE, JSON.stringify(catalogo), 'utf-8');
}

if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
  if (ES_STRICT) {
    console.error('Falta la variable de entorno FIREBASE_SERVICE_ACCOUNT (JSON de la cuenta de servicio). Abortando build.');
    process.exit(1);
  }
  console.warn('FIREBASE_SERVICE_ACCOUNT no está seteada — se omite la generación de catalogo.json.');
  if (!existsSync(OUTPUT_FILE)) {
    console.warn('No existe static/catalogo.json todavía — se crea uno vacío para que "npm run dev" no falle.');
    escribir(catalogoVacio());
  }
  process.exit(0);
}

let db;
try {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  const app = initializeApp({ credential: cert(serviceAccount) });
  db = getFirestore(app);
} catch (err) {
  console.error('FIREBASE_SERVICE_ACCOUNT inválida:', err.message);
  if (ES_STRICT) process.exit(1);
  if (!existsSync(OUTPUT_FILE)) escribir(catalogoVacio());
  process.exit(0);
}

async function leerColeccionOrdenada(nombre) {
  const snap = await db.collection(nombre).orderBy('nombre').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function leerConfig(id) {
  const snap = await db.doc(`config/${id}`).get();
  return snap.exists ? snap.data() : {};
}

async function main() {
  const [productos, categorias, catalogoConfig, landing, nosotros, contacto] = await Promise.all([
    leerColeccionOrdenada('productos'),
    leerColeccionOrdenada('categorias'),
    leerConfig('catalogo'),
    leerConfig('landing'),
    leerConfig('nosotros'),
    leerConfig('contacto'),
  ]);
  const catalogo = {
    generadoEn: new Date().toISOString(),
    productos,
    categorias,
    config: {
    catalogo: {
      mostrarPrecios: catalogoConfig.mostrarPrecios !== false,
        },
        landing,
        nosotros,
        contacto,
      },
  };

  escribir(catalogo);
  console.log(`catalogo.json generado: ${productos.length} productos, ${categorias.length} categorías.`);
}

main().catch(err => {
  console.error('Error al generar catalogo.json:', err);
  if (ES_STRICT) process.exit(1);
  if (!existsSync(OUTPUT_FILE)) escribir(catalogoVacio());
  process.exit(0);
});
