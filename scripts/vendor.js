// Copies what the dashboard needs out of node_modules into public/vendor/, so the
// published package ships its own frontend files and the page never leaves 127.0.0.1.
// Run with `npm run vendor` after changing the globe.gl version; the output is committed.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const modules = fileURLToPath(new URL('../node_modules/', import.meta.url));
const out = fileURLToPath(new URL('../public/vendor/', import.meta.url));
mkdirSync(out, { recursive: true });

copyFileSync(`${modules}globe.gl/dist/globe.gl.min.js`, `${out}globe.gl.min.js`);

// The earth at night and the star field behind it.
for (const image of ['earth-night.jpg', 'night-sky.png']) {
  copyFileSync(`${modules}three-globe/example/img/${image}`, out + image);
}

// Country outlines, for lighting up the countries in use. Cut down to what the page reads:
// the two-letter code and the shape, to two decimals of a degree (about 1 km).
const world = JSON.parse(readFileSync(`${modules}three-globe/example/country-polygons/ne_110m_admin_0_countries.geojson`, 'utf8'));
const FIXES = { France: 'FR', Norway: 'NO' }; // the file has no ISO code for these two
const round = (value) => (Array.isArray(value) ? value.map(round) : Math.round(value * 100) / 100);
const countries = world.features
  .map((f) => ({ code: f.properties.ISO_A2 === '-99' ? FIXES[f.properties.ADMIN] : f.properties.ISO_A2, geometry: { type: f.geometry.type, coordinates: round(f.geometry.coordinates) } }))
  .filter((country) => country.code);
writeFileSync(`${out}countries.json`, JSON.stringify(countries));

// globe.gl.min.js bundles its whole dependency tree, so ship every licence in that tree.
const seen = new Set();
const texts = [];
(function walk(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const dir = `${modules}${name}/`;
  const pkg = JSON.parse(readFileSync(`${dir}package.json`, 'utf8'));
  const file = readdirSync(dir).find((f) => /^licen[sc]e/i.test(f));
  const text = file ? readFileSync(dir + file, 'utf8').trim() : `Licence: ${pkg.license}`;
  texts.push(`${name} ${pkg.version}\n${'-'.repeat(40)}\n${text}`);
  Object.keys(pkg.dependencies ?? {}).sort().forEach(walk);
})('globe.gl');
texts.push(`earth-night.jpg, night-sky.png\n${'-'.repeat(40)}\nCopied from the examples of the three-globe package (MIT licence, above).`);
texts.push(`countries.json\n${'-'.repeat(40)}\nCountry outlines from Natural Earth (naturalearthdata.com), public domain, as shipped in the examples of the three-globe package.`);
writeFileSync(`${out}LICENSES.txt`, `${texts.join('\n\n\n')}\n`);

console.log(`vendored globe.gl, 2 images, ${countries.length} country outlines and ${seen.size} licence texts into public/vendor/`);
