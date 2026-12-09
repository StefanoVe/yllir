#!/usr/bin/env node
// Prints the miniature scale of one character or creature sheet.
// Usage: node miniature-scale.mjs <campaignRoot> --document "<rel path>"
// Output: size, height_mm, base_mm, source. Exit codes: 0 read, 1 refused
// (not-a-creature, not-public, unreadable document), 2 usage error.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYamlLite } from '../../../../scripts/lib/yaml-lite.mjs';
import { loadAdapter, pluginRootFromHere } from '../../../../scripts/lib/adapter.mjs';
import { isPublicDocument } from '../../../../scripts/lib/public-text.mjs';
import { parseFrontmatter } from '../../../../scripts/lib/frontmatter.mjs';
import { exitWith, runCli } from '../../../../scripts/lib/cli-exit.mjs';
import { miniatureScale } from './lib/scale.mjs';

const USAGE = 'usage: node miniature-scale.mjs <campaignRoot> --document "<rel path>"';
const KINDS = ['creature', 'character'];

function parseArgs(argv) {
  const opts = { root: null, document: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--document') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) return null;
      opts.document = value;
      i++;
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

  const { data } = parseFrontmatter(markdown);
  if (!data || !KINDS.includes(data.kind)) {
    refuse('not-a-creature', 'the sheet is not a character or a creature');
    return;
  }
  if (!isPublicDocument(relPath, config)) {
    refuse('not-public', 'the sheet is reserved to the master');
    return;
  }

  const systemId = config.system?.adapter;
  let adapter = null;
  if (systemId && systemId !== 'none') {
    const loaded = loadAdapter(pluginRootFromHere(), systemId);
    if (!loaded.ok) throw new Error(`the game-rules adapter ${systemId} cannot be loaded`);
    adapter = loaded.adapter;
  }

  const scale = miniatureScale({ markdown, adapter, language: config.language?.main });
  process.stdout.write(`size: ${scale.size}\n`);
  process.stdout.write(`height_mm: ${scale.height_mm}\n`);
  process.stdout.write(`base_mm: ${scale.base_mm}\n`);
  process.stdout.write(`source: ${scale.source}\n`);
  exitWith(0);
}

runCli(main);
