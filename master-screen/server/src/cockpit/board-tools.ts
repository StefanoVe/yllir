/**
 * Board tools that compute a layout of cards or frames: `board_layout` puts a set of
 * elements in a row, column, grid, flow or tree, keeping the order given; `board_offset`,
 * `board_align` and `board_distribute` move a group as it is. The math is in
 * layout-modes.ts; each write is one board.geometry action. This module imports only types
 * from tools.ts (the helpers come in through boardTools), so there is no import cycle.
 */
import { z } from "zod";
import type {
  apply,
  tool,
  withResult,
  CockpitTool,
  CockpitToolsDeps,
  ToolContext,
} from "./tools.js";
import {
  FRAME_HEADER,
  FRAME_PAD,
  GAP,
  MAX_FRAME_SIZE,
  MIN_FRAME,
  minFrameWidth,
  slotOrder,
} from "./layout.js";
import {
  alignTo,
  column,
  distribute,
  extentOf,
  flow,
  grid,
  offset,
  row,
  sizeFor,
  tree,
  type Align,
  type Box,
  type Edge,
  type Placed,
  type Pos,
} from "./layout-modes.js";
import type {
  Board,
  BoardModule,
  Frame,
} from "../../../shared/src/cockpit-types.js";
import { LayoutsStore } from "./layouts-store.js";
import { elementStates } from "./board-state.js";

type Helpers = {
  tool: typeof tool;
  apply: typeof apply;
  withResult: typeof withResult;
  /** Saved layouts of the campaign. Without it the layout tools answer with an error. */
  layouts?: LayoutsStore;
};

const id = z.string().min(1).max(200);

const layoutSchema = z
  .object({
    frame: id.optional(),
    cards: z.array(id).min(2).max(60).optional(),
    frames: z.array(id).min(2).max(60).optional(),
    ids: z.array(id).max(60).optional(),
    mode: z.enum(["row", "column", "grid", "flow", "tree"]),
    cols: z.number().int().min(1).max(20).optional(),
    width: z.number().finite().min(200).max(MAX_FRAME_SIZE).optional(),
    gap: z.number().finite().min(0).max(400).optional(),
    align: z.enum(["start", "center", "end"]).optional(),
    cardSize: z.enum(["keep", "uniform", "fit"]).optional(),
    origin: z
      .union([
        z.literal("keep"),
        z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
      ])
      .optional(),
  })
  .strict();

type LayoutArgs = z.infer<typeof layoutSchema>;

const MIXED = "Disponi carte oppure riquadri, non entrambi";

/** The ids as given, each checked to be a card (`expect` "card") or a frame (`expect` "frame"). */
function resolveIds(
  board: Board,
  ids: string[],
  expect: "card" | "frame",
): (BoardModule | Frame)[] {
  const seen = new Set<string>();
  return ids.map((elementId) => {
    if (seen.has(elementId)) throw new Error(`Elemento ripetuto: ${elementId}`);
    seen.add(elementId);
    const card = board.modules.find((m) => m.id === elementId);
    const frame = board.frames.find((f) => f.id === elementId);
    if (expect === "card") {
      if (card) return card;
      if (frame) throw new Error(MIXED);
    } else {
      if (frame) return frame;
      if (card) throw new Error(MIXED);
    }
    throw new Error(`Elemento non trovato: ${elementId}`);
  });
}

/**
 * The size a frame needs to hold its laid-out cards (FR-014): their extent plus the padding,
 * never less than the frame's minimum. Pinned cards of the frame are not moved, but they count
 * so the frame still contains them. The frame keeps its x and y.
 */
function frameFitItem(
  frame: Frame,
  boxes: Box[],
  positions: Map<string, Pos>,
  pinned: BoardModule[],
): { id: string; w: number; h: number } {
  const allBoxes: Box[] = [
    ...boxes,
    ...pinned.map((card) => ({ id: card.id, w: card.w, h: card.h })),
  ];
  const allPositions = new Map(positions);
  for (const card of pinned) allPositions.set(card.id, { x: card.x, y: card.y });
  const ext = extentOf(allBoxes, allPositions);
  return {
    id: frame.id,
    w: Math.round(
      Math.max(ext.x + ext.w + FRAME_PAD - frame.x, minFrameWidth(frame.title)),
    ),
    h: Math.round(Math.max(ext.y + ext.h + FRAME_PAD - frame.y, MIN_FRAME.h)),
  };
}

/** Lays out the requested elements and writes the new positions as one board.geometry action. */
async function layoutBoard(
  deps: CockpitToolsDeps,
  helpers: Helpers,
  args: LayoutArgs,
  context: ToolContext,
) {
  const sources = [args.frame, args.cards, args.frames].filter(
    (value) => value !== undefined,
  ).length;
  if (sources !== 1)
    throw new Error("Indica esattamente uno tra frame, cards e frames");
  if (args.ids !== undefined && args.frame === undefined)
    throw new Error("ids vale solo con frame");
  if (args.mode === "flow" && args.width === undefined)
    throw new Error("width è obbligatorio con mode flow");

  const { state } = await deps.store.get(context.sessionId);
  const board = state.board;
  const cardSize = args.cardSize ?? "keep";
  const gap = args.gap ?? GAP;
  const align: Align = args.align ?? "start";

  // Elements to move (`movable`), the ones pinned or held back (`skipped`), and what the answer names.
  let movable: (BoardModule | Frame)[] = [];
  const skipped: { id: string; reason: string }[] = [];
  const named: string[] = [];
  // Where "keep" starts: the frame's content corner, or else the first element's place.
  let keptOrigin: Pos | undefined;
  let kind: "cards" | "frames" = "cards";
  let inFrame: Frame | undefined;

  if (args.frame !== undefined) {
    const frame = board.frames.find((f) => f.id === args.frame);
    if (!frame) throw new Error(`Elemento non trovato: ${args.frame}`);
    inFrame = frame;
    const slots = slotOrder(board, frame.id);
    const requested = args.ids ?? [];
    for (const cardId of requested) {
      if (!slots.includes(cardId)) throw new Error(`Elemento non trovato: ${cardId}`);
    }
    const ordered = [...new Set([...requested, ...slots])];
    const cards = ordered.map((cardId) => board.modules.find((m) => m.id === cardId)!);
    movable = cards.filter((card) => {
      if (card.pinned) skipped.push({ id: card.id, reason: "pinned" });
      return !card.pinned;
    });
    named.push(frame.id, ...slots);
    keptOrigin = { x: frame.x + FRAME_PAD, y: frame.y + FRAME_HEADER };
  } else if (args.cards !== undefined) {
    const cards = resolveIds(board, args.cards, "card") as BoardModule[];
    movable = cards.filter((card) => {
      if (card.pinned) skipped.push({ id: card.id, reason: "pinned" });
      return !card.pinned;
    });
    named.push(...args.cards);
    named.push(...cards.flatMap((card) => (card.frameId ? [card.frameId] : [])));
  } else {
    const frames = resolveIds(board, args.frames!, "frame") as Frame[];
    kind = "frames";
    // Moving a frame moves its cards too: a frame holding a pinned card stays where it is.
    movable = frames.filter((frame) => {
      const pinned = board.modules.filter((m) => m.frameId === frame.id && m.pinned);
      for (const card of pinned) skipped.push({ id: card.id, reason: "pinned" });
      return pinned.length === 0;
    });
    named.push(...args.frames!);
  }

  if (movable.length === 0) {
    return helpers.withResult(deps, context, async () => ({
      named,
      skipped,
    }));
  }

  const origin: Pos =
    args.origin !== undefined && args.origin !== "keep"
      ? args.origin
      : (keptOrigin ?? { x: movable[0]!.x, y: movable[0]!.y });

  const isCards = kind === "cards";
  const boxes: Box[] = isCards
    ? sizeFor(
        cardSize,
        (movable as BoardModule[]).map((card) => ({
          id: card.id,
          w: card.w,
          h: card.h,
          kind: card.kind,
        })),
      )
    : (movable as Frame[]).map((frame) => ({ id: frame.id, w: frame.w, h: frame.h }));
  const ids = new Set(boxes.map((box) => box.id));

  let positions: Map<string, Pos>;
  let noLinks = false;
  switch (args.mode) {
    case "row":
      positions = row(boxes, origin, gap, align);
      break;
    case "column":
      positions = column(boxes, origin, gap, align);
      break;
    case "grid":
      positions = grid(boxes, origin, gap, align, args.cols ?? 3);
      break;
    case "flow":
      positions = flow(boxes, origin, gap, align, args.width!);
      break;
    case "tree": {
      const edges = board.links
        .filter((link) => ids.has(link.from) && ids.has(link.to))
        .map((link) => ({ from: link.from, to: link.to }));
      const laid = tree(boxes, edges, origin, gap);
      positions = laid.positions;
      noLinks = laid.noLinks;
      break;
    }
  }

  const extent = extentOf(boxes, positions);
  const framed = inFrame !== undefined;
  const needW = extent.w + (framed ? FRAME_PAD * 2 : 0);
  const needH = extent.h + (framed ? FRAME_HEADER + FRAME_PAD : 0);
  if (needW > MAX_FRAME_SIZE || needH > MAX_FRAME_SIZE)
    throw new Error(
      `Il risultato sarebbe largo ${needW} e alto ${needH}, oltre il limite di ${MAX_FRAME_SIZE}: prova con carte più piccole (cardSize), più colonne (cols) o dividi il riquadro.`,
    );

  const resize = isCards && cardSize !== "keep";
  const geometry: { id: string; x?: number; y?: number; w?: number; h?: number }[] =
    boxes.map((box) => {
      const pos = positions.get(box.id)!;
      return resize
        ? { id: box.id, x: pos.x, y: pos.y, w: box.w, h: box.h }
        : { id: box.id, x: pos.x, y: pos.y };
    });
  if (inFrame !== undefined) {
    // The frame follows its cards, grown or shrunk to fit them (the pinned ones included).
    const pinned = board.modules.filter((m) => m.frameId === inFrame!.id && m.pinned);
    geometry.push(frameFitItem(inFrame, boxes, positions, pinned));
  }
  const framesInvolved = isCards
    ? [...new Set((movable as BoardModule[]).flatMap((c) => (c.frameId ? [c.frameId] : [])))]
    : (movable as Frame[]).map((f) => f.id);
  const answerNamed = [...new Set([...named, ...framesInvolved])];
  const note = noLinks
    ? "Nessun collegamento tra questi elementi: disposti in riga"
    : undefined;

  return helpers.withResult(deps, context, async () => {
    await helpers.apply(deps, { type: "board.geometry", items: geometry }, context);
    return {
      named: answerNamed,
      skipped,
      note,
    };
  });
}

const groupIds = (min: number) => z.array(id).min(min).max(60);
const offsetSchema = z
  .object({ ids: groupIds(1), dx: z.number().finite(), dy: z.number().finite() })
  .strict();
const alignGroupSchema = z
  .object({
    ids: groupIds(2),
    edge: z.enum(["left", "center", "right", "top", "middle", "bottom"]),
  })
  .strict();
const distributeSchema = z
  .object({ ids: groupIds(3), axis: z.enum(["horizontal", "vertical"]) })
  .strict();

type OffsetArgs = z.infer<typeof offsetSchema>;
type AlignGroupArgs = z.infer<typeof alignGroupSchema>;
type DistributeArgs = z.infer<typeof distributeSchema>;

/** What a group move selects: the elements it moves, the ones held back, and the ids it names. */
type Selection = {
  movable: Placed[];
  skipped: { id: string; reason: string }[];
  named: string[];
};

/**
 * Picks what a group move changes from the ids given. Duplicate and unknown ids are refused.
 * A pinned card is skipped. A frame holding a pinned card stays put: it is left out, and its
 * pinned cards are listed in skipped (the rule board_layout uses). A card whose frame moves
 * with the group is left out: it moves with its frame.
 */
function selectMovable(board: Board, ids: string[]): Selection {
  const seen = new Set<string>();
  const members = ids.map((elementId) => {
    if (seen.has(elementId)) throw new Error(`Elemento ripetuto: ${elementId}`);
    seen.add(elementId);
    const frame = board.frames.find((f) => f.id === elementId);
    if (frame) return { kind: "frame" as const, frame };
    const card = board.modules.find((m) => m.id === elementId);
    if (card) return { kind: "card" as const, card };
    throw new Error(`Elemento non trovato: ${elementId}`);
  });

  const skipped: { id: string; reason: string }[] = [];
  const skip = (cardId: string) => {
    if (!skipped.some((entry) => entry.id === cardId))
      skipped.push({ id: cardId, reason: "pinned" });
  };
  const movingFrames = new Set<string>();
  for (const member of members) {
    if (member.kind !== "frame") continue;
    const pinned = board.modules.filter((c) => c.frameId === member.frame.id && c.pinned);
    for (const card of pinned) skip(card.id);
    if (pinned.length === 0) movingFrames.add(member.frame.id);
  }

  const movable: Placed[] = [];
  const named: string[] = [];
  for (const member of members) {
    if (member.kind === "frame") {
      if (!movingFrames.has(member.frame.id)) continue;
      const { id: frameId, x, y, w, h } = member.frame;
      movable.push({ id: frameId, x, y, w, h });
      named.push(frameId);
      continue;
    }
    const { card } = member;
    if (card.pinned) {
      skip(card.id);
      continue;
    }
    if (card.frameId && movingFrames.has(card.frameId)) continue;
    movable.push({ id: card.id, x: card.x, y: card.y, w: card.w, h: card.h });
    named.push(card.id);
    if (card.frameId) named.push(card.frameId);
  }
  return { movable, skipped, named: [...new Set(named)] };
}

/**
 * Moves a group: `place` computes the new position of each movable element, and the
 * result is written as one board.geometry action. `place` may throw; nothing is written then.
 */
async function moveGroup(
  deps: CockpitToolsDeps,
  helpers: Helpers,
  context: ToolContext,
  ids: string[],
  place: (movable: Placed[]) => Map<string, Pos>,
) {
  const { state } = await deps.store.get(context.sessionId);
  const { movable, skipped, named } = selectMovable(state.board, ids);
  if (movable.length === 0) {
    return helpers.withResult(deps, context, async () => ({ named, skipped }));
  }
  const positions = place(movable);
  const items = movable.map((item) => {
    const pos = positions.get(item.id)!;
    return { id: item.id, x: pos.x, y: pos.y };
  });
  return helpers.withResult(deps, context, async () => {
    await helpers.apply(deps, { type: "board.geometry", items }, context);
    return { named, skipped };
  });
}

const UNDO_TURN_MESSAGE =
  "board_undo va chiamato prima di altre modifiche della scrivania in questo turno";
const UNDO_RUNNING_MESSAGE =
  "L'ultima modifica è di una risposta ancora in corso in un'altra conversazione: aspetta che finisca, poi riprova";
const LAYOUTS_UNAVAILABLE = "Disposizioni salvate non disponibili";
const emptyInput = z.object({}).strict();
const layoutNameSchema = z.object({ name: z.string().min(1).max(80) }).strict();

function layoutsOf(helpers: Helpers): LayoutsStore {
  if (!helpers.layouts) throw new Error(LAYOUTS_UNAVAILABLE);
  return helpers.layouts;
}

/**
 * Undoes the latest not-undone group of the session, whoever made it. It refuses when this
 * turn already changed the board, so it never undoes part of its own open step.
 */
async function undoLatest(deps: CockpitToolsDeps, context: ToolContext) {
  if (context.groupId) throw new Error(UNDO_TURN_MESSAGE);
  const session = await deps.store.get(context.sessionId);
  const latest = [...session.history].reverse().find((group) => !group.undone);
  if (!latest) throw new Error("Niente da annullare");
  // An answer still running in another conversation may write on top of this step: refuse.
  if (
    latest.turnId &&
    latest.turnId !== context.turnId &&
    context.isTurnRunning?.(latest.turnId)
  )
    throw new Error(UNDO_RUNNING_MESSAGE);
  await deps.store.undo(context.sessionId, latest.id);
  const after = (await deps.store.get(context.sessionId)).state.board;
  const moved = (latest.moved ?? []).filter(
    (elementId) =>
      after.modules.some((m) => m.id === elementId) ||
      after.frames.some((f) => f.id === elementId),
  );
  return {
    undone: {
      groupId: latest.id,
      origin: latest.origin,
      at: latest.at,
      labels: latest.actions.map((action) => action.label),
    },
    changed: elementStates(after, moved, (m) => deps.resolve(m).title),
  };
}

/**
 * Restores a saved layout onto the current board. Pinned cards are skipped; a frame that holds
 * a pinned card stays put, as in board_layout. Frame membership changes only for cards that
 * move. A card whose saved frame is no longer on the board stays where it is and is listed in
 * skipped (riquadro mancante). Cards added after the save are not touched; elements no longer
 * on the board are listed in missing.
 */
async function restoreLayout(
  deps: CockpitToolsDeps,
  helpers: Helpers,
  name: string,
  context: ToolContext,
) {
  const layouts = layoutsOf(helpers);
  const layout = await layouts.get(name);
  if (!layout) throw new Error(`Disposizione non trovata: ${name}`);
  const board = (await deps.store.get(context.sessionId)).state.board;
  const match = LayoutsStore.match(layout, board, context.sessionId);

  const skipped: { id: string; reason: string }[] = [];
  const skip = (cardId: string, reason = "pinned") => {
    if (!skipped.some((entry) => entry.id === cardId))
      skipped.push({ id: cardId, reason });
  };
  // Cards whose saved frame was not matched: the frame is not recreated, so they stay put.
  // A card with no saved frame is not in this set and moves as before.
  const orphanCards = new Set<string>();
  for (const lc of layout.cards) {
    if (lc.frameTitle === undefined || !match.missing.frames.includes(lc.frameTitle)) continue;
    const single = LayoutsStore.match({ ...layout, cards: [lc] }, board, context.sessionId);
    const hit = single.frameOf[0];
    if (hit && hit.frameId === null) orphanCards.add(hit.cardId);
  }
  const pinnedCards = new Set(board.modules.filter((m) => m.pinned).map((m) => m.id));
  const items = match.items.filter((item) => {
    const card = board.modules.find((m) => m.id === item.id);
    if (card) {
      if (card.pinned) {
        skip(card.id);
        return false;
      }
      return !orphanCards.has(card.id);
    }
    const pinnedInside = board.modules.filter(
      (m) => m.frameId === item.id && m.pinned,
    );
    if (pinnedInside.length === 0) return true;
    for (const pinned of pinnedInside) skip(pinned.id);
    return false;
  });
  for (const cardId of orphanCards) skip(cardId, "riquadro mancante");
  const updates = match.frameOf.filter((entry) => {
    if (pinnedCards.has(entry.cardId) || orphanCards.has(entry.cardId)) return false;
    const card = board.modules.find((m) => m.id === entry.cardId);
    return (card?.frameId ?? null) !== entry.frameId;
  });
  const named = [
    ...items.map((item) => item.id),
    ...updates.map((entry) => entry.cardId),
  ];

  const result = await helpers.withResult(deps, context, async () => {
    if (items.length > 0) {
      await helpers.apply(
        deps,
        {
          type: "board.geometry",
          items: items.map((item) => ({
            id: item.id,
            x: item.x,
            y: item.y,
            w: item.w,
            h: item.h,
          })),
        },
        context,
      );
    }
    for (const entry of updates) {
      await helpers.apply(
        deps,
        {
          type: "module.update",
          id: entry.cardId,
          patch: { frameId: entry.frameId },
        },
        context,
      );
    }
    return { named, skipped };
  });
  return { ...result, missing: match.missing };
}

export function boardTools(deps: CockpitToolsDeps, helpers: Helpers): CockpitTool[] {
  return [
    helpers.tool(
      "board_layout",
      "Dispone su una riga, una colonna, una griglia o un flusso un gruppo di carte o di riquadri, oppure ne segue i collegamenti (tree). Scegli un elemento solo tra: frame (le carte di quel riquadro), cards (un elenco di carte, 2–60) o frames (un elenco di riquadri, 2–60, ciascuno con le sue carte). Modi: row (riga), column (colonna), grid (griglia con cols colonne, 3 di default), flow (le carte vanno a capo oltre width, obbligatorio) e tree (dall'alto in basso seguendo i collegamenti tra gli elementi; gli elementi senza collegamenti vanno in riga sotto). Mantiene l'ordine indicato: con frame, ids mette per primi quegli id e gli altri seguono nel loro ordine. Il riquadro cresce per contenere le carte. Con cardSize: keep lascia le dimensioni, uniform le rende tutte come la più grande, fit come la dimensione standard del loro tipo. Con origin: keep (predefinito) il gruppo parte dalla posizione attuale del primo elemento; con {x, y} parte da lì. Con frames spostare un riquadro sposta anche le sue carte. Le carte fissate non si spostano: sono elencate in skipped con reason pinned. Usalo al posto di board_position per disporre carte o riquadri in riga, colonna o griglia: board_position mette un elemento a coordinate esatte. Restituisce changed (stato finale di ogni carta e riquadro toccato: x, y, w, h, riquadro, posto, sovrapposizioni), failed con il motivo, skipped (carte fissate non spostate) e note.",
      layoutSchema,
      (args, context) =>
        layoutBoard(deps, helpers, args as LayoutArgs, context),
      () => "Disponi",
    ),
    helpers.tool(
      "board_offset",
      "Sposta insieme carte e riquadri di dx, dy, senza conoscere le loro coordinate: per «sposta un po' a destra tutti i nemici». Un riquadro si sposta con le sue carte; una carta resta nel suo riquadro, che si allarga. Le carte fissate non vengono spostate (skipped). Restituisce changed, failed e skipped.",
      offsetSchema,
      (args, context) => {
        const { ids, dx, dy } = args as OffsetArgs;
        if (dx === 0 && dy === 0) throw new Error("Indica dx o dy");
        return moveGroup(deps, helpers, context, ids, (movable) =>
          offset(movable, dx, dy),
        );
      },
      () => "Sposta gruppo",
    ),
    helpers.tool(
      "board_align",
      "Allinea carte e riquadri come negli editor grafici: left, center o right sul lato sinistro, centro o destro del gruppo; top, middle o bottom sul lato alto, centro o basso. La coordinata sull'altro asse resta com'è. Un riquadro si allinea con le sue carte; le carte fissate non vengono spostate (skipped). Restituisce changed, failed e skipped.",
      alignGroupSchema,
      (args, context) => {
        const { ids, edge } = args as AlignGroupArgs;
        return moveGroup(deps, helpers, context, ids, (movable) =>
          alignTo(movable, edge as Edge),
        );
      },
      () => "Allinea",
    ),
    helpers.tool(
      "board_distribute",
      "Distribuisce almeno tre carte o riquadri su un asse, orizzontale o verticale: il primo e l'ultimo restano dove sono, gli spazi tra gli altri diventano uguali. Un riquadro si sposta con le sue carte; le carte fissate restano dove sono (skipped) e non contano nel minimo di tre. Restituisce changed, failed e skipped.",
      distributeSchema,
      (args, context) => {
        const { ids, axis } = args as DistributeArgs;
        return moveGroup(deps, helpers, context, ids, (movable) =>
          distribute(movable, axis),
        );
      },
      () => "Distribuisci",
    ),
    helpers.tool(
      "board_undo",
      "Annulla l'ultima modifica della scrivania, fatta da te o dal master a mano (come il pulsante annulla della schermata). Usalo solo quando il master chiede di annullare, e come prima modifica della scrivania del turno. Chiamato più volte, torna indietro un passo alla volta. Restituisce cosa è stato annullato, chi l'aveva fatto e lo stato finale degli elementi spostati.",
      emptyInput,
      (_args, context) => undoLatest(deps, context),
      () => "Annulla",
    ),
    helpers.tool(
      "board_layout_save",
      "Salva posizioni, dimensioni e riquadri delle carte sotto un nome: la disposizione resta con la campagna tra una sessione e l'altra. Le note non vengono salvate. Usalo solo quando il master lo chiede.",
      layoutNameSchema,
      async (args, context) => {
        const layouts = layoutsOf(helpers);
        const board = (await deps.store.get(context.sessionId)).state.board;
        return layouts.save(String(args.name), board, context.sessionId);
      },
      () => "Salva disposizione",
    ),
    helpers.tool(
      "board_layout_list",
      "Elenca le disposizioni salvate della campagna, con nome, data di salvataggio e numero di carte e riquadri.",
      emptyInput,
      async () => {
        const layouts = layoutsOf(helpers);
        return { layouts: await layouts.list() };
      },
      () => "Disposizioni",
    ),
    helpers.tool(
      "board_layout_restore",
      "Ripristina una disposizione salvata: carte e riquadri tornano alle posizioni salvate. Le carte aggiunte dopo il salvataggio restano dove sono; gli elementi non più sulla scrivania sono elencati in missing. Le carte fissate non si spostano (skipped). Se il riquadro di una carta non c'è più, la carta resta dov'è ed è elencata in skipped. Usalo solo quando il master lo chiede.",
      layoutNameSchema,
      (args, context) =>
        restoreLayout(deps, helpers, String(args.name), context),
      () => "Ripristina disposizione",
    ),
  ];
}
