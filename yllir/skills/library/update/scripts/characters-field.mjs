#!/usr/bin/env node
import path from 'node:path';
import { removeCharactersField, scanCharacters } from './lib/characters-field.mjs';
import { runCli, exitWith } from '../../../../scripts/lib/cli-exit.mjs';

function main() {
  const [campaign = '.', flag = '--scan', ...args] = process.argv.slice(2);
  const root = path.resolve(campaign);
  let result;
  if (flag === '--scan' && args.length === 0) result = scanCharacters(root);
  else if (flag === '--remove' && args.length === 1) result = removeCharactersField(root, args[0], { dropUnlinked: false });
  else if (flag === '--remove' && args.length === 2 && args[1] === '--drop-unlinked') result = removeCharactersField(root, args[0], { dropUnlinked: true });
  else throw new Error('usage: characters-field.mjs <root> --scan | --remove <file> [--drop-unlinked]');
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  exitWith(result.status === 'failed' ? 1 : 0);
}
runCli(main);
