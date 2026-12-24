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
writeFileSync(`${out}LICENSES.txt`, `${texts.join('\n\n\n')}\n`);

console.log(`vendored globe.gl, 2 images and ${seen.size} licence texts into public/vendor/`);
