import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  prerequisitesOf,
  sessionNodeId,
  toPlotResponse,
  type PlotMapResult,
  type PlotSessionInput,
} from './map.js';

const FIXTURE_CAMPAIGN = fileURLToPath(new URL('../../../../testbench/fixtures/plot-seasons/campaign', import.meta.url));
const REAL_PLOT_MAP = fileURLToPath(new URL('../../../../yllir/scripts/lib/plot/plot-map.mjs', import.meta.url));

function session(id: string, overrides: Partial<PlotSessionInput> = {}): PlotSessionInput {
  return {
    id,
    file: `${id}.md`,
    name: id,
    arc: 'Arco',
    depends_on: [],
    played: false,
    ready: false,
    events: [],
    ...overrides,
  };
}

function dependsEdges(result: PlotMapResult, from: string, to: string): number {
  return toPlotResponse(result).edges.filter(
    (edge) => edge.kind === 'depends' && edge.from === sessionNodeId(from) && edge.to === sessionNodeId(to),
  ).length;
}

describe('prerequisitesOf', () => {
  it('returns the merged prerequisites when given, else the own depends_on', () => {
    assert.deepEqual(prerequisitesOf(session('a', { depends_on: ['x'], prerequisites: ['x', 'y'] })), ['x', 'y']);
    assert.deepEqual(prerequisitesOf(session('a', { depends_on: ['x'] })), ['x']);
  });
});

describe('plot map edges from group prerequisites', () => {
  it('draws a depends edge from a group prerequisite to each activity of the group', () => {
    const result: PlotMapResult = {
      sessions: [
        session('s0', { arc: 'Altro' }),
        session('s1', { arc: 'Gruppo', group_depends_on: ['s0'], prerequisites: ['s0'] }),
        session('s2', { arc: 'Gruppo', group_depends_on: ['s0'], prerequisites: ['s0'] }),
      ],
    };
    assert.equal(dependsEdges(result, 's0', 's1'), 1);
    assert.equal(dependsEdges(result, 's0', 's2'), 1);
  });

  it('works from depends_on when an input has no prerequisites', () => {
    const result: PlotMapResult = {
      sessions: [session('s0'), session('s1', { depends_on: ['s0'] })],
    };
    assert.equal(dependsEdges(result, 's0', 's1'), 1);
  });

  it('deduplicates the own and the group prerequisites', () => {
    const result: PlotMapResult = {
      sessions: [
        session('s0'),
        session('s1', {
          depends_on: ['s0'],
          group_depends_on: ['s0'],
          prerequisites: ['s0', 's0'],
        }),
      ],
    };
    assert.equal(dependsEdges(result, 's0', 's1'), 1);
  });

  it('draws nothing for a group prerequisite that is the session itself or unknown', () => {
    const result: PlotMapResult = {
      sessions: [
        session('s1', { group_depends_on: ['s1', 'ghost'], prerequisites: ['s1', 'ghost'] }),
      ],
    };
    const edges = toPlotResponse(result).edges.filter((edge) => edge.kind === 'depends');
    assert.deepEqual(edges, []);
  });
});

describe('plot map on the real plotMap of the plot-seasons fixture', () => {
  it('gives every activity of Stagione 2 an edge from the group prerequisite', async () => {
    const mod = (await import(pathToFileURL(REAL_PLOT_MAP).href)) as { plotMap(root: string): PlotMapResult };
    const result = mod.plotMap(FIXTURE_CAMPAIGN);
    const activities = result.sessions.filter((s) => s.arc === 'Stagione 2');
    assert.deepEqual(activities.map((s) => s.id).sort(), ['brenna-capitolo-3', 'brenna-capitolo-4']);
    for (const activity of activities) {
      assert.deepEqual(prerequisitesOf(activity).includes('brenna-capitolo-2'), true, `${activity.id} has the group prerequisite`);
      assert.equal(dependsEdges(result, 'brenna-capitolo-2', activity.id), 1, `edge to ${activity.id}`);
    }
  });
});
