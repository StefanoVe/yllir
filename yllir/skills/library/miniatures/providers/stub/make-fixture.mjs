// Regenerates fixture.stl next to this file: a closed 30 mm cylinder of radius 12.5 mm
// on a flat bottom, written as binary STL. Run: node make-fixture.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { cylinder } from '../../scripts/lib/test-meshes.mjs';
import { writeBinaryStl } from '../../scripts/lib/stl.mjs';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixture.stl');
writeFileSync(out, writeBinaryStl(cylinder(0, 0, 0, 30, 12.5, 64)));
console.log(`wrote ${out}`);
