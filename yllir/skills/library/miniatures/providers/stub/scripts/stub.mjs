// Test route: copies the fixture mesh to --output and ignores the image (it only checks that
// the image exists). Used by the tests and by the testbench, never chosen automatically.
// Usage: node stub.mjs --image <png> --output <file.stl>
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixture.stl');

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

copyFileSync(FIXTURE, output);
console.log('result: ok');
