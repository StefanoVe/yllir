// Test route: builds the mesh from the silhouette of the input picture (see silhouette-mesh.mjs)
// and writes it as binary STL to --output. No model, no network. Used by the tests and by the
// testbench, never chosen automatically.
// Usage: node stub.mjs --image <png> --output <file.stl>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { silhouetteMesh } from './silhouette-mesh.mjs';
import { writeBinaryStl } from '../../../scripts/lib/stl.mjs';
import { decodePng } from '../../../../../../scripts/lib/png.mjs';

function argValue(args, name) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

function fail(message) {
  console.error(`result: error, ${message}`);
  process.exit(1);
}

const args = process.argv.slice(2);
const image = argValue(args, '--image');
const output = argValue(args, '--output');
if (!image || !output) fail('usage: stub.mjs --image <png> --output <file.stl>');
if (!existsSync(image)) fail(`image not found: ${image}`);
if (existsSync(output)) fail(`refusing to overwrite: ${output}`);

let stl;
try {
  const mesh = silhouetteMesh(decodePng(readFileSync(image)));
  stl = writeBinaryStl(mesh);
} catch (error) {
  fail(error.message);
}
writeFileSync(output, stl);
console.log('result: ok');
