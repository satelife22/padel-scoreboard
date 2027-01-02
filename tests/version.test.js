/*
 * Keeps version numbers right, so devices notice updates and never mix old and new files.
 * Each file is loaded as name.js?v=<its contents, hashed>, and index.html carries a version
 * made from everything it loads.
 *   node tests/version.test.js --write   set them (run this before committing)
 *   node tests/version.test.js           check them
 */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..'), write = process.argv.includes('--write');
const hash = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 8);
let bad = 0;
for (const page of ['index.html', 'event.html']) {
  const file = path.join(root, page), old = fs.readFileSync(file, 'utf8');
  let now = old.replace(/(src|href)="([\w-]+\.(?:js|css))(?:\?v=[\w]*)?"/g, (all, attr, name) => attr + '="' + name + '?v=' + hash(fs.readFileSync(path.join(root, name))) + '"');
  const meta = /(<meta name="app-version" content=")[^"]*"/;
  now = now.replace(meta, (all, start) => start + hash(now.replace(meta, '')) + '"');
  if (now === old) continue;
  if (write) fs.writeFileSync(file, now); else { bad++; console.log(page + ' has old version numbers. Run: node tests/version.test.js --write'); }
}
console.log(write ? 'versions: written' : 'versions: ' + (bad ? 'OUT OF DATE' : 'up to date'));
process.exit(bad ? 1 : 0);
