// Copies SQLite (sql.js, wasm embedded in the script) into app/vendor.
// Run after updating sql.js:  npm run vendor
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'node_modules', 'sql.js');
const dst = path.join(__dirname, '..', 'app', 'vendor');
fs.mkdirSync(dst, { recursive: true });
fs.copyFileSync(path.join(src, 'dist', 'sql-wasm-inline.js'), path.join(dst, 'sql-wasm-inline.js'));
fs.copyFileSync(path.join(src, 'LICENSE'), path.join(dst, 'sql.js-LICENSE.txt'));
console.log('sql.js copied to app/vendor');
