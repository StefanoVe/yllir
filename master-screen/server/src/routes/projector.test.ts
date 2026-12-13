import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import type {
  BattleView,
  CombatState,
  Combatant,
  ProjectableResponse,
  ProjectedCombat,
  Projection,
} from '../../../shared/src/types.js';
import { get, makeCampaign, makeFramework, send, sendRaw, startApp, type Harness } from '../live/test-support.js';
import { projectCombat, resolveSrc } from '../projector/projector.js';

// The real framework in this repository (four levels up from src/routes/).
const REAL_FRAMEWORK = fileURLToPath(new URL('../../../../yllir', import.meta.url));

const CAMPAIGN_YAML = `schema: 1
campaign:
  name: Projector Fixture
  slug: projector-fixture
  seed: seed.md
language:
  main: en
structure:
  - folder: places
    type: places
  - folder: secrets
    type: master-only
`;

// The public part shows img/map.png; the master block shows img/hidden-plan.png.
const HARBOR = `<!-- yllir
id: harbor
kind: place
provenance: master
-->
# Harbor

The harbor of Oakvale is busy. See ![map](../img/map.png).

<!-- master -->
Hidden truth: the smugglers use ![plan](../img/hidden-plan.png).
`;

const RUINS = `<!-- yllir
id: ruins
kind: place
provenance: master
-->
# Ruins

Nothing to show here.
`;

const NPC = `# Quillon

The smuggler Quillon has a portrait: ![portrait](../img/npc-portrait.png).
`;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const MAP = '/api/file?path=img%2Fmap.png';

/** Every property name of a JSON value, at any depth. */
function keysDeep(value: unknown, into: Set<string> = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) keysDeep(item, into);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      into.add(key);
      keysDeep(child, into);
    }
  }
  return into;
}

describe('projector routes', () => {
  let tmp: string;
  let h: Harness;

  before(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'ms-projector-'));
    const write = async (rel: string, content: string | Buffer) => {
      await fs.mkdir(path.dirname(path.join(tmp, rel)), { recursive: true });
      await fs.writeFile(path.join(tmp, rel), content);
    };
    await write('campaign.yaml', CAMPAIGN_YAML);
    await write('seed.md', '# World Seed\n\nThe seed.\n');
    await write('places/harbor.md', HARBOR);
    await write('places/ruins.md', RUINS);
    await write('secrets/npc.md', NPC);
    await write('img/map.png', PNG);
    await write('img/hidden-plan.png', PNG);
    await write('img/npc-portrait.png', PNG);
    await write('img/orphan.png', PNG);
    await write('img/sketch.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    await write('img/banner.gif', Buffer.from('GIF89a', 'ascii'));
    await write('img/notes.txt', 'not an image');
    h = await startApp(tmp, REAL_FRAMEWORK);
  });

  after(async () => {
    await h.server.close();
    await h.ctx.closeAll();
    await fs.rm(tmp, { recursive: true, force: true });
  });

  const projection = async (): Promise<Projection> => (await get(h, '/projector')).json as Projection;
  const check = async (src: string): Promise<boolean> =>
    ((await get(h, `/projector/check?src=${encodeURIComponent(src)}`)).json as ProjectableResponse).projectable;

  it('starts blank', async () => {
    const res = await get(h, '/projector');
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'blank' });
  });

  it('projects an image the public part of a document shows, and answers the normalized source', async () => {
    const res = await send(h, 'POST', '/projector', { kind: 'image', src: MAP });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'image', src: MAP });
    assert.deepEqual(await projection(), { kind: 'image', src: MAP });
  });

  it('rebuilds the source on the server: extra query parameters are dropped', async () => {
    const res = await send(h, 'POST', '/projector', { kind: 'image', src: '/api/file?path=img/map.png&x=1' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'image', src: MAP });
  });

  it('projects an image that only the master block shows, answering the normalized source', async () => {
    const res = await send(h, 'POST', '/projector', {
      kind: 'image',
      src: '/api/file?path=img%2Fhidden-plan.png',
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'image', src: '/api/file?path=img%2Fhidden-plan.png' });
    assert.deepEqual(await projection(), { kind: 'image', src: '/api/file?path=img%2Fhidden-plan.png' });
    await send(h, 'POST', '/projector', { kind: 'image', src: MAP });
  });

  it('projects an image that only a master-only document shows', async () => {
    const res = await send(h, 'POST', '/projector', {
      kind: 'image',
      src: '/api/file?path=img%2Fnpc-portrait.png',
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'image', src: '/api/file?path=img%2Fnpc-portrait.png' });
    await send(h, 'POST', '/projector', { kind: 'image', src: MAP });
  });

  it('projects an image no document references', async () => {
    const res = await send(h, 'POST', '/projector', { kind: 'image', src: '/api/file?path=img%2Forphan.png' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'image', src: '/api/file?path=img%2Forphan.png' });
    await send(h, 'POST', '/projector', { kind: 'image', src: MAP });
  });

  it('projects an svg and a gif campaign file', async () => {
    for (const name of ['sketch.svg', 'banner.gif']) {
      const src = `/api/file?path=img%2F${name}`;
      const res = await send(h, 'POST', '/projector', { kind: 'image', src });
      assert.equal(res.status, 200, name);
      assert.deepEqual(res.json, { kind: 'image', src }, name);
      assert.equal(await check(src), true, name);
    }
    await send(h, 'POST', '/projector', { kind: 'image', src: MAP });
  });

  it('refuses a markdown file of the campaign', async () => {
    const src = '/api/file?path=places%2Fruins.md';
    const res = await send(h, 'POST', '/projector', { kind: 'image', src });
    assert.equal(res.status, 403);
    assert.deepEqual(res.json, { error: 'This image cannot be shown to the players.' });
    assert.equal(await check(src), false);
    assert.deepEqual(await projection(), { kind: 'image', src: MAP });
  });

  it('refuses a campaign image that does not exist', async () => {
    const src = '/api/file?path=img%2Fmissing.png';
    const res = await send(h, 'POST', '/projector', { kind: 'image', src });
    assert.equal(res.status, 403);
    assert.equal(await check(src), false);
  });

  it('refuses sources that are not campaign images', async () => {
    const hostile = [
      'https://evil.example/x.png',
      '//evil.example/api/file?path=img%2Fmap.png',
      'data:image/png;base64,iVBORw0KGgo=',
      '/api/file?path=../img/map.png',
      '/api/file?path=img%2F..%2F..%2Fetc%2Fpasswd',
      '/api/file?path=%2Fetc%2Fpasswd',
      '/api/file?path=.campaign%2Fstate.png',
      '/api/file?path=img%2Fnotes.txt',
      '/api/other?path=img%2Fmap.png',
      '/etc/passwd',
      '',
    ];
    for (const src of hostile) {
      const res = await send(h, 'POST', '/projector', { kind: 'image', src });
      assert.equal(res.status, 403, src);
      assert.equal(await check(src), false, src);
    }
    assert.deepEqual(await projection(), { kind: 'image', src: MAP });
  });

  it('projects an image the master uploaded to a live board, rebuilt from its two plain segments', async () => {
    const src = '/api/cockpit/sessions/sess-1/files/board-sketch.png';
    const res = await send(h, 'POST', '/projector', { kind: 'image', src });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'image', src });
    const refused = [
      '/api/cockpit/sessions/sess-1/files/board-sketch.txt',
      '/api/cockpit/sessions/sess-1/files/..',
      '/api/cockpit/sessions/..%2F..%2Fx/files/a.png',
      '/api/cockpit/sessions/sess-1/files/a.png/extra',
      '/api/cockpit/sessions/sess-1/files/%E0%A4%A.png',
    ];
    for (const bad of refused) {
      const refusal = await send(h, 'POST', '/projector', { kind: 'image', src: bad });
      assert.equal(refusal.status, 403, bad);
    }
    await send(h, 'POST', '/projector', { kind: 'image', src: MAP });
  });

  it('answers 400 to a body that is not exactly one of the two kinds', async () => {
    const bodies: unknown[] = [
      {},
      [],
      { kind: 'other' },
      { kind: 'image' },
      { kind: 'image', src: 5 },
      { kind: 'image', src: MAP, extra: true },
      { kind: 'image', src: 'x'.repeat(2049) },
      { kind: 'blank', extra: 1 },
    ];
    for (const body of bodies) {
      const res = await send(h, 'POST', '/projector', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.deepEqual(res.json, { error: 'The request could not be read.' });
    }
    const raw = await sendRaw(h, 'POST', '/projector', '{not json');
    assert.equal(raw.status, 400);
    assert.equal(typeof (raw.json as { error?: unknown }).error, 'string');
    assert.deepEqual(await projection(), { kind: 'image', src: MAP });
  });

  it('a blank request sets the blank projection and answers it', async () => {
    const res = await send(h, 'POST', '/projector', { kind: 'blank' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'blank' });
    assert.deepEqual(await projection(), { kind: 'blank' });
  });

  it('checks whether a source is projectable', async () => {
    assert.equal(await check(MAP), true);
    assert.equal(await check('/api/file?path=img%2Fhidden-plan.png'), true);
    assert.equal(await check('/api/file?path=img%2Fnpc-portrait.png'), true);
    assert.equal(await check('/api/file?path=img%2Forphan.png'), true);
    assert.equal(await check('https://evil.example/x.png'), false);
    assert.equal(await check('/api/cockpit/sessions/sess-1/files/board.png'), true);
    const missing = (await get(h, '/projector/check')).json as ProjectableResponse;
    assert.deepEqual(missing, { projectable: false });
  });

  it('checks a same-origin absolute URL of this server as its relative form, and refuses other origins', async () => {
    const host = `127.0.0.1:${h.port}`;
    const getWithHost = (route: string): Promise<{ status: number; json: unknown }> =>
      new Promise((resolve, reject) => {
        const req = http.get({ host: '127.0.0.1', port: h.port, path: route, headers: { host } }, (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            text += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(text) }));
          res.on('error', reject);
        });
        req.on('error', reject);
      });
    const checkAt = async (src: string): Promise<boolean> =>
      ((await getWithHost(`/api/projector/check?src=${encodeURIComponent(src)}`)).json as ProjectableResponse).projectable;

    assert.equal(await checkAt(`http://${host}/api/file?path=img%2Fmap.png`), true);
    assert.equal(await checkAt(`http://evil.example/api/file?path=img%2Fmap.png`), false);
    assert.equal(await checkAt('data:image/png;base64,AAAA'), false);
  });

  it('accepts a live-board file name with a space and an accented letter, and projectable extensions avif and bmp', async () => {
    const accepted = [
      '/api/cockpit/sessions/s1/files/mappa%20citt%C3%A0.png',
      '/api/cockpit/sessions/sess-1/files/a%20b.png',
      '/api/cockpit/sessions/s1/files/scan.avif',
      '/api/cockpit/sessions/s1/files/scan.BMP',
    ];
    for (const src of accepted) {
      assert.equal(typeof (await resolveSrc(h.ctx, src)), 'string', src);
    }
    assert.equal(
      await resolveSrc(h.ctx, '/api/cockpit/sessions/s1/files/mappa%20citt%C3%A0.png'),
      '/api/cockpit/sessions/s1/files/mappa%20citt%C3%A0.png',
    );
  });

  it('refuses a live-board file name that is a dot segment or holds a slash', async () => {
    const refused = [
      '/api/cockpit/sessions/s1/files/%2E%2E',
      '/api/cockpit/sessions/s1/files/%2E',
      '/api/cockpit/sessions/s1/files/a%2Fb.png',
      '/api/cockpit/sessions/s1/files/a%5Cb.png',
      '/api/cockpit/sessions/s1/files/a%00b.png',
    ];
    for (const src of refused) {
      assert.equal(await resolveSrc(h.ctx, src), null, src);
    }
  });

  it('the event stream sends the current projection in its first frame', async () => {
    await send(h, 'POST', '/projector', { kind: 'image', src: MAP });
    const { status, contentType, text } = await firstFrame(h.port, '/api/projector/events');
    assert.equal(status, 200);
    assert.equal(contentType, 'text/event-stream; charset=utf-8');
    assert.match(text, /^retry: 3000\n\n/);
    assert.match(text, /event: projection\ndata: \{"kind":"image","src":"\/api\/file\?path=img%2Fmap\.png"\}\n\n/);
    await send(h, 'POST', '/projector', { kind: 'blank' });
  });

  it('a combat request with no live session answers the rest screen, and a combat body takes no other key', async () => {
    const res = await send(h, 'POST', '/projector', { kind: 'combat' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { kind: 'combat', combat: null });
    assert.deepEqual(await projection(), { kind: 'combat', combat: null });

    const extra = await send(h, 'POST', '/projector', { kind: 'combat', src: MAP });
    assert.equal(extra.status, 400);
    assert.deepEqual(extra.json, { error: 'The request could not be read.' });

    await send(h, 'POST', '/projector', { kind: 'blank' });
  });

  it('no projection, posted, stored or streamed, has a modules, board, summary or master key at any depth', async () => {
    const forbidden = ['modules', 'board', 'summary', 'master'];
    const kinds: unknown[] = [{ kind: 'blank' }, { kind: 'combat' }, { kind: 'image', src: MAP }];
    for (const body of kinds) {
      const posted = await send(h, 'POST', '/projector', body);
      assert.equal(posted.status, 200, JSON.stringify(body));
      const stored = await projection();
      const frame = await firstFrame(h.port, '/api/projector/events');
      const streamed: unknown = JSON.parse(/event: projection\ndata: (.*)\n\n/.exec(frame.text)?.[1] ?? 'null');
      for (const [where, value] of [
        ['posted', posted.json],
        ['stored', stored],
        ['streamed', streamed],
      ] as const) {
        const keys = keysDeep(value);
        for (const key of forbidden) {
          assert.equal(keys.has(key), false, `${key} in the ${where} ${JSON.stringify(body)}`);
        }
      }
    }
    await send(h, 'POST', '/projector', { kind: 'blank' });
  });

  it('a projection body that smuggles text is refused or projected without that text', async () => {
    const smuggled: unknown[] = [
      { kind: 'image', src: MAP, summary: 'secret' },
      { kind: 'image', src: MAP, text: 'secret' },
      { kind: 'image', src: MAP, master: { text: 'secret' } },
      { kind: 'card', src: MAP, summary: 'secret' },
      { kind: 'card', text: 'secret' },
      { kind: 'blank', text: 'secret' },
      { kind: 'combat', summary: 'secret' },
      { kind: 'image', src: { text: 'secret' } },
      { kind: 'image', src: '/api/file?path=img%2Fmap.png#secret' },
    ];
    for (const body of smuggled) {
      const res = await send(h, 'POST', '/projector', body);
      assert.ok([200, 400, 403].includes(res.status), JSON.stringify(body));
      assert.equal(JSON.stringify(res.json).includes('secret'), false, JSON.stringify(body));
      const served = JSON.stringify(await projection());
      assert.equal(served.includes('secret'), false, JSON.stringify(body));
    }
    await send(h, 'POST', '/projector', { kind: 'blank' });
  });
});

describe('projectCombat', () => {
  const FIGHTERS: Combatant[] = [
    {
      id: 'c-1', name: 'Mira', side: 'pc', initiative: 18, hp: 20, hpMax: 30, tempHp: 4, ac: 15,
      conditions: [{ id: 'prone', duration: 'until-removed' }], resources: { 'spell slots': 2 },
      notes: 'master only', sheet: 'Players/Mira.md',
    },
    {
      id: 'c-2', name: 'Goblin', side: 'enemy', initiative: 14, hp: 3, hpMax: 10, ac: 13,
      conditions: [], resources: {}, notes: 'master only', sheet: 'Enemies/goblin.md',
    },
    { id: 'c-3', name: 'Ghost', side: 'enemy', initiative: 12, hp: 0, hpMax: 10, conditions: [], resources: {}, hidden: true },
    {
      id: 'c-4', name: 'Guard', side: 'ally', initiative: 10, hp: 5, hpMax: 12, tempHp: 0, ac: 16,
      conditions: [], resources: {}, defeated: true,
    },
  ];

  const stateOf = (overrides: Partial<CombatState> = {}, combatants: Combatant[] = FIGHTERS): CombatState => ({
    active: true,
    round: 2,
    turn: 1,
    order: ['c-1', 'c-2', 'c-3', 'c-4', 'c-9'],
    combatants,
    events: [],
    revision: 3,
    ...overrides,
  });

  const BATTLE: BattleView = {
    map: { ref: 'Maps/harbor.png', cols: 10, rows: 8 },
    positions: { 'c-1': { x: 2, y: 3 }, 'c-2': { x: 4, y: 4 }, 'c-3': { x: 9, y: 9 }, 'c-9': { x: 1, y: 1 } },
    revision: 5,
  };

  /** The projected row of one enemy with the given hit points, in a fight where it is up. */
  function enemyRow(hp: number | undefined, extra: Partial<Combatant> = {}): ProjectedCombat['order'][number] {
    const enemy: Combatant = { id: 'e', name: 'E', side: 'enemy', initiative: 5, conditions: [], resources: {}, ...extra };
    if (hp !== undefined) enemy.hp = hp;
    enemy.hpMax = 10;
    const projected = projectCombat(stateOf({ order: ['e'], turn: 0 }, [enemy]), null, null);
    assert.ok(projected);
    return projected.order[0];
  }

  it('is null when there is no state or the combat is not active', () => {
    assert.equal(projectCombat(null, BATTLE, null), null);
    assert.equal(projectCombat(stateOf({ active: false }), BATTLE, null), null);
  });

  it('leaves hidden combatants and unknown ids out of the order', () => {
    const projected = projectCombat(stateOf(), null, null);
    assert.ok(projected);
    assert.deepEqual(projected.order.map((row) => row.id), ['c-1', 'c-2', 'c-4']);
    assert.equal(projected.round, 2);
  });

  it('marks the combatant at the turn index as current', () => {
    const projected = projectCombat(stateOf(), null, null);
    assert.ok(projected);
    assert.deepEqual(projected.order.map((row) => row.current), [false, true, false]);
  });

  it('marks nobody current when the turn holder is hidden or the turn is out of range', () => {
    const hiddenTurn = projectCombat(stateOf({ turn: 2 }), null, null);
    assert.ok(hiddenTurn);
    assert.equal(hiddenTurn.order.some((row) => row.current), false);
    const outOfRange = projectCombat(stateOf({ turn: 40 }), null, null);
    assert.ok(outOfRange);
    assert.equal(outOfRange.order.some((row) => row.current), false);
  });

  it('marks nobody current when the combat is vacated, for the Fabula Ultima and D&D 2024 values', () => {
    for (const vacated of ['heroes', 'enemies', 'same', 'wrap']) {
      const projected = projectCombat(stateOf({ vacated }), null, null);
      assert.ok(projected);
      assert.deepEqual(projected.order.map((row) => row.id), ['c-1', 'c-2', 'c-4']);
      assert.equal(projected.order.some((row) => row.current), false, `vacated ${vacated}`);
    }
  });

  it('marks nobody current while the fight has not started (round 0), and the first combatant once the first turn starts', () => {
    const notStarted = projectCombat(stateOf({ round: 0, turn: 0, order: ['c-1', 'c-2', 'c-4'] }), null, null);
    assert.ok(notStarted);
    assert.equal(notStarted.order.length, 3);
    assert.equal(notStarted.order.some((row) => row.current), false);

    const firstTurn = projectCombat(stateOf({ round: 1, turn: 0, order: ['c-1', 'c-2', 'c-4'] }), null, null);
    assert.ok(firstTurn);
    assert.deepEqual(firstTurn.order.map((row) => row.current), [true, false, false]);
  });

  it('still marks the combatant at the turn index as current when the combat is not vacated', () => {
    const projected = projectCombat(stateOf({ vacated: undefined }), null, null);
    assert.ok(projected);
    assert.deepEqual(projected.order.map((row) => row.current), [false, true, false]);
  });

  it('gives an enemy only a health word, from its hit points: 100%, 60%, 40% and 0%', () => {
    assert.equal(enemyRow(10).health, 'unhurt');
    assert.equal(enemyRow(6).health, 'wounded');
    assert.equal(enemyRow(4).health, 'bloodied');
    assert.equal(enemyRow(0).health, 'down');
    assert.equal(enemyRow(7, { defeated: true }).health, 'down');
  });

  it('gives an enemy no health word when its hit points are not known', () => {
    const row = enemyRow(undefined);
    assert.equal(row.health, undefined);
    assert.equal('health' in row, false);
  });

  it('gives an enemy no numbers, armour, conditions, notes or sheet at all', () => {
    const projected = projectCombat(stateOf(), null, null);
    assert.ok(projected);
    const enemy = projected.order[1];
    assert.deepEqual(Object.keys(enemy).sort(), ['current', 'health', 'id', 'initiative', 'name', 'side']);
    assert.equal(JSON.stringify(projected).includes('master only'), false);
    assert.equal(JSON.stringify(projected).includes('goblin.md'), false);
  });

  it('keeps hit points of a player character and an ally, and never their armour, conditions or resources', () => {
    const projected = projectCombat(stateOf(), null, null);
    assert.ok(projected);
    const pc = projected.order[0];
    assert.deepEqual(Object.keys(pc).sort(), ['current', 'hp', 'hpMax', 'id', 'initiative', 'name', 'side', 'tempHp']);
    assert.equal(pc.hp, 20);
    assert.equal(pc.hpMax, 30);
    assert.equal(pc.tempHp, 4);
    const ally = projected.order[2];
    assert.deepEqual(Object.keys(ally).sort(), ['current', 'defeated', 'hp', 'hpMax', 'id', 'initiative', 'name', 'side']);
    assert.equal(ally.defeated, true);
  });

  it('copies no temporary hit points of zero and no defeated flag that is not true', () => {
    const projected = projectCombat(stateOf(), null, null);
    assert.ok(projected);
    assert.equal('tempHp' in projected.order[2], false);
    assert.equal('defeated' in projected.order[0], false);
  });

  it('keeps only the tokens of the projected order, and the map with its grid', () => {
    const projected = projectCombat(stateOf(), BATTLE, '/api/file?path=Maps%2Fharbor.png');
    assert.ok(projected);
    assert.deepEqual(projected.map, { src: '/api/file?path=Maps%2Fharbor.png', cols: 10, rows: 8 });
    assert.deepEqual(projected.positions, { 'c-1': { x: 2, y: 3 }, 'c-2': { x: 4, y: 4 } });
  });

  it('projects no map and no tokens when the map may not be shown', () => {
    const projected = projectCombat(stateOf(), BATTLE, null);
    assert.ok(projected);
    assert.equal(projected.map, null);
    assert.deepEqual(projected.positions, {});
  });

  it('copies the gated image of the combatants in the map, and leaves the key absent for the others', () => {
    const images = new Map([['c-1', '/api/file?path=img%2Fmira.png'], ['c-2', '/api/file?path=img%2Fgoblin.png']]);
    const projected = projectCombat(stateOf(), BATTLE, null, images);
    assert.ok(projected);
    assert.equal(projected.order[0].image, '/api/file?path=img%2Fmira.png');
    assert.equal(projected.order[1].image, '/api/file?path=img%2Fgoblin.png');
    const withoutImage = projectCombat(stateOf(), BATTLE, null, new Map([['c-1', '/api/file?path=img%2Fmira.png']]));
    assert.ok(withoutImage);
    assert.equal('image' in withoutImage.order[1], false);
  });

  it('gives no image to a hidden combatant, even when the map has one for it', () => {
    const images = new Map([['c-3', '/api/file?path=img%2Fghost.png']]);
    const projected = projectCombat(stateOf(), BATTLE, null, images);
    assert.ok(projected);
    assert.equal(projected.order.some((row) => row.id === 'c-3'), false);
    assert.equal(JSON.stringify(projected).includes('ghost.png'), false);
  });

  it('keeps no image key when no images are given', () => {
    const projected = projectCombat(stateOf(), BATTLE, null);
    assert.ok(projected);
    for (const row of projected.order) assert.equal('image' in row, false);
  });
});

describe('projector combat images, end to end', () => {
  let tmp: string;
  let h: Harness;
  const SHEET_PUBLIC = '# Goblin\n\n![goblin](../img/goblin.png)\n\n<!-- master -->\nSecret: ![plan](../img/hidden.png)\n<!-- /master -->\n';
  const MASTER_ONLY = '# Ogre\n\n<!-- master -->\nSecret: ![plan](../img/ogre-plan.png)\n<!-- /master -->\n';

  before(async () => {
    tmp = makeCampaign({
      'Enemies/goblin.md': SHEET_PUBLIC,
      'Enemies/ogre.md': MASTER_ONLY,
      'img/goblin.png': 'png',
      'img/hidden.png': 'png',
      'img/ogre-plan.png': 'png',
    });
    h = await startApp(tmp, makeFramework({ libs: true }));
    const opened = await send(h, 'POST', '/live/open', {});
    assert.equal(opened.status, 200, opened.text);
    const sessionId = (opened.json as { session: { id: string } }).session.id;
    await send(h, 'POST', '/live/combat', { op: 'start' });
    await send(h, 'POST', '/live/combat', { op: 'add', name: 'Goblin', side: 'enemy', initiative: 14 });
    await send(h, 'POST', '/live/combat', { op: 'add', name: 'Ogre', side: 'enemy', initiative: 12 });
    await send(h, 'POST', '/live/combat', { op: 'next' });
    // The stand-in library does not take a sheet: the test sets it in the combat file.
    const file = path.join(tmp, '.campaign', 'state', 'live', sessionId, 'combat.json');
    const stored = JSON.parse(fsSync.readFileSync(file, 'utf8')) as CombatState;
    stored.combatants[0] = { ...stored.combatants[0], sheet: 'Enemies/goblin.md' };
    stored.combatants[1] = { ...stored.combatants[1], sheet: 'Enemies/ogre.md' };
    fsSync.writeFileSync(file, JSON.stringify(stored, null, 2));
  });

  after(async () => {
    await send(h, 'POST', '/projector', { kind: 'blank' });
    await h.server.close();
    await h.ctx.closeAll();
  });

  it('projects the public image of a sheet as the gated URL, and never an image only the master block shows', async () => {
    const res = await send(h, 'POST', '/projector', { kind: 'combat' });
    assert.equal(res.status, 200, res.text);
    const projected = (res.json as { kind: 'combat'; combat: ProjectedCombat }).combat;
    assert.equal(projected.order[0].image, '/api/file?path=img%2Fgoblin.png');
    assert.equal('image' in projected.order[1], false);
    assert.equal(JSON.stringify(res.json).includes('hidden.png'), false);
    assert.equal(JSON.stringify(res.json).includes('ogre-plan.png'), false);
  });
});

describe('projector combat, end to end', () => {
  let tmp: string;
  let h: Harness;

  before(async () => {
    tmp = makeCampaign({});
    h = await startApp(tmp, makeFramework({ libs: true }));
  });

  after(async () => {
    await h.server.close();
    await h.ctx.closeAll();
  });

  it('projects the order without the hidden combatant, and keeps the enemy numberless', async () => {
    const opened = await send(h, 'POST', '/live/open', {});
    assert.equal(opened.status, 200, opened.text);
    const sessionId = (opened.json as { session: { id: string } }).session.id;
    await send(h, 'POST', '/live/combat', { op: 'start' });
    await send(h, 'POST', '/live/combat', { op: 'add', name: 'Mira', side: 'pc', initiative: 18 });
    await send(h, 'POST', '/live/combat', { op: 'add', name: 'Goblin', side: 'enemy', initiative: 14 });
    await send(h, 'POST', '/live/combat', { op: 'add', name: 'Ghost', side: 'enemy', initiative: 12 });
    await send(h, 'POST', '/live/combat', { op: 'next' });

    // The stand-in library has no `hidden` or hit points: the test sets them in the combat file.
    const file = path.join(tmp, '.campaign', 'state', 'live', sessionId, 'combat.json');
    const stored = JSON.parse(fsSync.readFileSync(file, 'utf8')) as CombatState;
    stored.combatants[1] = { ...stored.combatants[1], hp: 3, hpMax: 10, ac: 13, notes: 'master only' };
    stored.combatants[2] = { ...stored.combatants[2], hidden: true };
    fsSync.writeFileSync(file, JSON.stringify(stored, null, 2));

    const res = await send(h, 'POST', '/projector', { kind: 'combat' });
    assert.equal(res.status, 200);
    const projected = (res.json as { kind: 'combat'; combat: ProjectedCombat }).combat;
    assert.deepEqual(projected.order.map((row) => row.id), ['c-1', 'c-2']);
    assert.deepEqual(projected.order.map((row) => row.current), [false, true]);
    assert.equal(projected.order[1].health, 'bloodied');
    assert.deepEqual(Object.keys(projected.order[1]).sort(), ['current', 'health', 'id', 'initiative', 'name', 'side']);
    assert.equal(projected.map, null);
    assert.deepEqual(projected.positions, {});

    const text = JSON.stringify(res.json);
    assert.equal(text.includes('Ghost'), false);
    assert.equal(text.includes('master only'), false);

    assert.deepEqual((await get(h, '/projector')).json, res.json);
    await send(h, 'POST', '/projector', { kind: 'blank' });
  });
});

describe('projector battle map, end to end', () => {
  let tmp: string;
  let h: Harness;
  let sessionId = '';

  const MAP_FILES = {
    // Cited by no document: the old public-only gate would have refused it.
    'img/loose-map.png': 'map',
    // Images skill naming: the grid version and its plain twin.
    'img/harbor-map-grid.png': 'grid',
    'img/harbor-map.png': 'plain',
    // A grid version with no plain twin.
    'img/ruins-map-grid.png': 'grid',
    'notes.txt': 'not an image',
  };

  before(async () => {
    tmp = makeCampaign(MAP_FILES);
    h = await startApp(tmp, makeFramework({ libs: true }));
    const opened = await send(h, 'POST', '/live/open', {});
    assert.equal(opened.status, 200, opened.text);
    sessionId = (opened.json as { session: { id: string } }).session.id;
    await send(h, 'POST', '/live/combat', { op: 'start' });
    await send(h, 'POST', '/live/combat', { op: 'add', name: 'Mira', side: 'pc', initiative: 18 });
    await send(h, 'POST', '/live/combat', { op: 'add', name: 'Goblin', side: 'enemy', initiative: 14 });
    await send(h, 'POST', '/live/combat', { op: 'next' });
  });

  after(async () => {
    await send(h, 'POST', '/projector', { kind: 'blank' });
    await h.server.close();
    await h.ctx.closeAll();
  });

  /** Puts a map on the battle screen through its own route, which refuses anything but a campaign image. */
  const setMap = async (ref: string): Promise<void> => {
    const res = await send(h, 'PUT', '/battle', { map: { ref, cols: 10, rows: 8 } });
    assert.equal(res.status, 200, res.text);
  };

  /** Projects the fight and returns the projected map, or null when the fight shows none. */
  const projectedMap = async (): Promise<ProjectedCombat['map']> => {
    const res = await send(h, 'POST', '/projector', { kind: 'combat' });
    assert.equal(res.status, 200, res.text);
    const combat = (res.json as { kind: 'combat'; combat: ProjectedCombat }).combat;
    assert.ok(combat);
    return combat.map;
  };

  it('projects a battle map that no document cites: the public gate is gone', async () => {
    await setMap('img/loose-map.png');
    assert.deepEqual(await projectedMap(), { src: '/api/file?path=img%2Floose-map.png', cols: 10, rows: 8 });
  });

  it('projects the gridless twin of a battle map when it exists', async () => {
    await setMap('img/harbor-map-grid.png');
    assert.deepEqual(await projectedMap(), { src: '/api/file?path=img%2Fharbor-map.png', cols: 10, rows: 8 });
  });

  it('projects the stored map, not its gridless twin, when there is no grid size', async () => {
    const battleFile = path.join(tmp, '.campaign', 'state', 'live', sessionId, 'battle.json');
    fsSync.writeFileSync(battleFile, JSON.stringify({ map: { ref: 'img/harbor-map-grid.png' }, positions: {}, revision: 98 }));
    assert.deepEqual(await projectedMap(), { src: '/api/file?path=img%2Fharbor-map-grid.png' });
  });

  it('projects the map itself when its gridless twin does not exist', async () => {
    await setMap('img/ruins-map-grid.png');
    assert.deepEqual(await projectedMap(), { src: '/api/file?path=img%2Fruins-map-grid.png', cols: 10, rows: 8 });
  });

  it('projects no map, and still the order, when the map ref is outside the campaign or not an image', async () => {
    const battleFile = path.join(tmp, '.campaign', 'state', 'live', sessionId, 'battle.json');
    const bad = ['../outside.png', 'notes.txt', '/etc/passwd.png'];
    for (const ref of bad) {
      fsSync.writeFileSync(battleFile, JSON.stringify({ map: { ref, cols: 10, rows: 8 }, positions: {}, revision: 99 }));
      const res = await send(h, 'POST', '/projector', { kind: 'combat' });
      assert.equal(res.status, 200, ref);
      const combat = (res.json as { kind: 'combat'; combat: ProjectedCombat }).combat;
      assert.equal(combat.map, null, ref);
      assert.deepEqual(combat.order.map((row) => row.id), ['c-1', 'c-2'], ref);
      assert.deepEqual(combat.positions, {}, ref);
    }
    await send(h, 'POST', '/projector', { kind: 'blank' });
  });
});

/** Opens the SSE stream on a real connection, reads until the first projection frame, then closes it. */
function firstFrame(port: number, route: string): Promise<{ status: number; contentType: string; text: string }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: route, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        text += chunk;
        if (/event: projection\ndata: [^\n]*\n\n/.test(text)) {
          resolve({ status: res.statusCode ?? 0, contentType: String(res.headers['content-type']), text });
          req.destroy();
        }
      });
      res.on('error', () => undefined);
    });
    req.on('error', (err) => {
      if ((err as NodeJS.ErrnoException).code !== 'ECONNRESET') reject(err);
    });
    setTimeout(() => reject(new Error('no projection frame')), 5000).unref();
  });
}
