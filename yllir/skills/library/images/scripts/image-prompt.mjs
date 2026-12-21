#!/usr/bin/env node
// Creates one image job from the public part of a campaign document.
// Usage: node image-prompt.mjs <root> --document <relPath> --operation generate|remove_background|miniature [--request "<text>"] [--image <relPath>]
//        node image-prompt.mjs <root> --document <relPath> --operation generate --purpose map --cells <C>x<R> [--reference <absPath>] [--request "<text>"]
//        node image-prompt.mjs <root> --document <relPath> --operation miniature --prop "<name>" [--request "<text>"]
// A miniature is a printable technical reference figure: a generate job with no campaign style and purpose miniature.
// A miniature of a sheet whose kind is not creature or character, or with --prop, is one object, not a figure.
// Exit codes: 0 job created, 1 refused (error: and message: lines), 2 usage error.
// The prompt is never printed: it stays in job.json.

import path from 'node:path';
import { buildJob } from './lib/image-job.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';

const USAGE =
  'usage: node image-prompt.mjs <root> --document <relPath> --operation generate|remove_background|miniature [--request "<text>"] [--image <relPath>] ' +
  '[--purpose image|map --cells <C>x<R> --reference <absPath> (map only)] [--prop "<name>" (miniature only)]';

const VALUE_OPTIONS = new Set(['--document', '--operation', '--request', '--image', '--purpose', '--cells', '--reference', '--prop']);

function parseArgs(argv) {
  const opts = {
    root: null,
    document: null,
    operation: null,
    request: null,
    image: null,
    purpose: 'image',
    cells: null,
    reference: null,
    prop: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (VALUE_OPTIONS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return null;
      opts[arg.slice(2)] = value;
      i++;
    } else if (arg.startsWith('--') || arg === '') {
      return null;
    } else if (opts.root === null) {
      opts.root = arg;
    } else {
      return null;
    }
  }
  if (opts.root === null || opts.document === null || opts.operation === null) return null;
  if (!['generate', 'remove_background', 'miniature'].includes(opts.operation)) return null;
  if (opts.purpose !== 'image' && opts.purpose !== 'map') return null;
  // A miniature has its own fixed wrapper: it is not a map and takes no purpose of its own.
  if (opts.operation === 'miniature' && opts.purpose !== 'image') return null;
  // --prop is a miniature option only: any other operation is a usage error.
  if (opts.prop !== null && opts.operation !== 'miniature') return null;

  if (opts.purpose === 'map') {
    if (opts.operation !== 'generate' || opts.image !== null || opts.cells === null) return null;
    const match = /^(\d+)x(\d+)$/.exec(opts.cells);
    if (match === null) return null;
    opts.cells = { cols: Number(match[1]), rows: Number(match[2]) };
  } else {
    if (opts.cells !== null || opts.reference !== null) return null;
  }
  return opts;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);

  const isMiniature = args.operation === 'miniature';
  const result = buildJob({
    root: path.resolve(args.root),
    document: args.document,
    operation: args.operation === 'remove_background' ? 'remove_background' : 'generate',
    request: args.request ?? '',
    image: args.image,
    purpose: isMiniature ? 'miniature' : args.purpose,
    cells: args.cells,
    reference: args.reference,
    prop: args.prop,
  });

  if (!result.ok) {
    process.stdout.write(`error: ${result.error}\n`);
    process.stdout.write(`message: ${result.message}\n`);
    exitWith(1);
    return;
  }
  process.stdout.write(`job: ${result.jobId}\n`);
  process.stdout.write(`folder: ${result.jobDir}\n`);
  exitWith(0);
}

runCli(main);
