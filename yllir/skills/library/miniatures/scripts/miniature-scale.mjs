#!/usr/bin/env node
// Prints the miniature scale of one sheet.
// Usage: node miniature-scale.mjs <campaignRoot> --document "<rel path>" [--prop "<name>"] [--real-cm N]
// Creature or character sheet (no --prop): size, height_mm, base_mm, source, after `subject: creature`.
// Any other sheet kind, or --prop, or --real-cm: prop mode (subject, name, length_mm, real_cm, source
// or `source: unknown` with `needs: measure`).
// Exit codes: 0 read, 1 refused (not-a-subject, not-public, unreadable document), 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { parseYamlLite } from '../../../../scripts/lib/yaml-lite.mjs';
import { loadAdapter, pluginRootFromHere } from '../../../../scripts/lib/adapter.mjs';
import { isPublicDocument } from '../../../../scripts/lib/public-text.mjs';
import { parseFrontmatter } from '../../../../scripts/lib/frontmatter.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';
import { miniatureScale, propScale } from './lib/scale.mjs';

const USAGE = 'usage: node miniature-scale.mjs <campaignRoot> --document "<rel path>" [--prop "<name>"] [--real-cm N]';
const CREATURE_KINDS = ['creature', 'character'];

function parseArgs(argv) {
  const opts = { root: null, document: null, prop: null, realCm: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--document' || arg === '--prop' || arg === '--real-cm') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--') || value.trim() === '') return null;
      i++;
      if (arg === '--document') {
        opts.document = value;
      } else if (arg === '--prop') {
        opts.prop = value.trim();
      } else {
        const cm = Number(value.replace(',', '.'));
        if (!Number.isFinite(cm) || cm <= 0) return null;
        opts.realCm = cm;
      }
    } else if (arg.startsWith('--') || arg === '') {
      return null;
    } else if (opts.root === null) {
      opts.root = arg;
    } else {
      return null;
    }
  }
  return opts.root !== null && opts.document !== null ? opts : null;
}

function readCampaign(root) {
  const parsed = parseYamlLite(fs.readFileSync(path.join(root, 'campaign.yaml'), 'utf8'));
  if (parsed.errors.length > 0 || parsed.data === null || typeof parsed.data !== 'object') {
    throw new Error('campaign.yaml cannot be read');
  }
  return parsed.data;
}

function refuse(code, message) {
  process.stdout.write(`error: ${code}\n`);
  if (message) process.stdout.write(`message: ${message}\n`);
  exitWith(1);
}

function printCreature(markdown, config) {
  const systemId = config.system?.adapter;
  let adapter = null;
  if (systemId && systemId !== 'none') {
    const loaded = loadAdapter(pluginRootFromHere(), systemId);
    if (!loaded.ok) throw new Error(`the game-rules adapter ${systemId} cannot be loaded`);
    adapter = loaded.adapter;
  }

  const scale = miniatureScale({ markdown, adapter, language: config.language?.main });
  process.stdout.write('subject: creature\n');
  process.stdout.write(`size: ${scale.size}\n`);
  process.stdout.write(`height_mm: ${scale.height_mm}\n`);
  process.stdout.write(`base_mm: ${scale.base_mm}\n`);
  process.stdout.write(`source: ${scale.source}\n`);
}

function printProp(markdown, args) {
  const scale = propScale({ markdown, name: args.prop ?? undefined, realCm: args.realCm ?? undefined });
  process.stdout.write(`subject: ${scale.subject}\n`);
  process.stdout.write(`name: ${scale.name}\n`);
  if (scale.source === 'unknown') {
    process.stdout.write('source: unknown\n');
    process.stdout.write('needs: measure\n');
    return;
  }
  process.stdout.write(`length_mm: ${scale.length_mm}\n`);
  process.stdout.write(`real_cm: ${scale.real_cm}\n`);
  process.stdout.write(`source: ${scale.source}\n`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args === null) throw new Error(USAGE);
  const root = path.resolve(args.root);
  const config = readCampaign(root);

  const relPath = args.document.replace(/\\/g, '/');
  let markdown;
  try {
    markdown = fs.readFileSync(path.join(root, relPath), 'utf8');
  } catch {
    refuse('unreadable-document', `${relPath} cannot be read`);
    return;
  }

  if (!isPublicDocument(relPath, config)) {
    refuse('not-public', 'the sheet is reserved to the master');
    return;
  }

  const { data } = parseFrontmatter(markdown);
  const kind = typeof data?.kind === 'string' ? data.kind.trim() : '';
  if (kind === '') {
    refuse('not-a-subject', 'the sheet has no kind');
    return;
  }

  const propMode = args.prop !== null || args.realCm !== null || !CREATURE_KINDS.includes(kind);
  if (propMode) {
    printProp(markdown, args);
  } else {
    printCreature(markdown, config);
  }
  exitWith(0);
}

runCli(main);
