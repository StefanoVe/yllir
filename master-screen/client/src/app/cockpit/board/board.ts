import {
  Component,
  ElementRef,
  computed,
  input,
  inject,
  output,
  signal,
  viewChild,
} from "@angular/core";
import { Icon } from "../support/icon";
import { CockpitService } from "../cockpit.service";
import { DocumentsService } from "../support/documents.service";
import { ViewerService } from "../support/viewer.service";
import type {
  BoardModuleView,
  CockpitAction,
  CockpitSessionView,
  LayoutItem,
  ModuleKind,
  ModuleRef,
  SourceRef,
} from "@shared/cockpit-types";
import type { DocSummary, MusicTrack } from "@shared/types";
import { MODULE_KINDS } from "./module-kinds";
import {
  ADD_KINDS,
  addModeFor,
  type AddKind,
  type AddMode,
} from "./add-kinds";
import { Ledger } from "./ledger";
import { CombatOverlayService } from "../combat/combat-overlay.service";
import { CockpitCanvas } from "../canvas/canvas";
import { MusicPlayerService } from "../../music/music-player.service";
import { MusicApiService } from "../../music/music-api.service";
import { MusicBoardAdd } from "../../music/board-add";
import { StatusService } from "../../core/status.service";
import { I18n, type TranslationKey } from "../../i18n";
import { TooltipDirective } from "../../core/tooltip.directive";
import { BoardViewService } from "../board-view.service";
import { ToastService } from "../../core/toast.service";

type Panel = "ledger" | null;

/** An archive image as GET /api/cockpit/images lists it. */
interface ArchiveImage {
  path: string;
  title: string;
  kind: string;
  area: string;
  audience: string;
}

/** One row of the add dialog, whatever its source. */
type AddRow =
  | { type: "doc"; doc: DocSummary }
  | { type: "track"; track: MusicTrack }
  | { type: "image"; image: ArchiveImage }
  | { type: "upload" };

/** Rows shown in the music and archive pickers (the server caps archive results at 30). */
const ADD_FETCH_LIMIT = 8;
const ADD_DEBOUNCE_MS = 200;

function normalizeText(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Same board card: same type and path, same anchor, same block number (the block text is not compared). */
function sameRef(a: ModuleRef, b: ModuleRef): boolean {
  if (a.type === "doc" && b.type === "doc")
    return a.path === b.path && a.anchor === b.anchor && a.block?.n === b.block?.n;
  if (a.type === "asset" && b.type === "asset") return a.path === b.path;
  return false;
}

/** The title a chat gets from its first master message: whitespace collapsed, cut to 60 characters with "…" when cut. */
function titleFromText(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(collapsed);
  if (chars.length <= 60) return collapsed;
  return `${chars.slice(0, 60).join("")}…`;
}

@Component({
  selector: "cockpit-board",
  imports: [Icon, CockpitCanvas, Ledger, TooltipDirective],
  templateUrl: "./board.html",
  styleUrl: "./board.css",
})
export class Board {
  openSource = input<(source: SourceRef) => void>(() => {});
  api = inject(CockpitService);
  readonly i18n = inject(I18n);
  private musicPlayer = inject(MusicPlayerService);
  private musicApi = inject(MusicApiService);
  private musicBoardAdd = inject(MusicBoardAdd);
  private status = inject(StatusService);
  private boardView = inject(BoardViewService);
  private toast = inject(ToastService);
  documents = inject(DocumentsService);
  viewer = inject(ViewerService);
  private readonly combatOverlay = inject(CombatOverlayService);
  /** Music controls exist only when the campaign has the music module on. */
  musicOn = computed(() => !!this.status.modules()?.music);
  /** Session management lives in a modal owned by the cockpit. */
  openSessions = output<void>();
  error = signal("");
  session = computed(() => this.api.session());
  latestIds = computed(
    () =>
      new Set(
        (this.api
          .lastGroup()
          ?.actions.map((a) => a.targetId)
          .filter(Boolean) as string[]) || [],
      ),
  );

  /** Side panel over the canvas: only one at a time, never persisted. */
  panel = signal<Panel>(null);
  private addInput = viewChild<ElementRef<HTMLInputElement>>("addInput");
  private uploadInput = viewChild<ElementRef<HTMLInputElement>>("uploadInput");
  /** Canvas point where a document is being added; null when closed. */
  addAt = signal<{ x: number; y: number } | null>(null);
  addQuery = signal("");
  addIndex = signal(0);
  /** What the add dialog picks: documents (of one kind, or all), music, or archive images. */
  addMode = signal<AddMode>({ source: "doc" });
  /** Music or archive rows from the last request that may still change the list. */
  private fetched = signal<AddRow[]>([]);
  addLoading = signal(false);
  private addTimer: ReturnType<typeof setTimeout> | null = null;
  /** Counts the requests: only the newest may change the list. */
  private addSeq = 0;
  addResults = computed(() => {
    if (!this.addAt()) return [];
    const mode = this.addMode();
    if (mode.source !== "doc") return [];
    const query = normalizeText(this.addQuery().trim());
    return this.documents
      .docs()
      .filter((doc) => !mode.kind || doc.kind === mode.kind)
      .filter((doc) =>
        normalizeText(`${doc.title} ${doc.path}`).includes(query),
      )
      .slice(0, 8);
  });
  /** The rows the dialog lists, in order: documents, tracks, or the upload row then archive images. */
  addRows = computed<AddRow[]>(() => {
    if (!this.addAt()) return [];
    const mode = this.addMode();
    if (mode.source === "doc")
      return this.addResults().map((doc) => ({ type: "doc", doc }));
    if (mode.source === "music") return this.fetched();
    const upload: AddRow[] = mode.kind === "image" ? [{ type: "upload" }] : [];
    return [...upload, ...this.fetched()];
  });
  /** The dialog's title: the toolbar kind's label, or "add a sheet" in the generic mode. */
  addTitle = computed(() => {
    const mode = this.addMode();
    if (mode.source === "music") return this.i18n.t("boardManual.addMusic");
    const entry = mode.kind
      ? ADD_KINDS.find((item) => item.kind === mode.kind)
      : undefined;
    return this.i18n.t(entry ? entry.label : "liveAgent.addSheet");
  });
  /** The placeholder: the generic search text, or the kind's title when a kind is picked. */
  addPlaceholder = computed(() => {
    const mode = this.addMode();
    const generic = mode.source === "doc" && !mode.kind;
    return generic
      ? this.i18n.t("liveAgent.searchSheet")
      : this.addTitle();
  });
  /** A kind with no document at all (no query typed): the dialog says so instead of an empty list. */
  addNoneOfKind = computed(() => {
    if (this.addAt() === null) return false;
    const mode = this.addMode();
    if (mode.source === "doc")
      return !!mode.kind && !this.addQuery() && !this.addResults().length;
    // Music and archive: nothing in the library or the archive yet, and no query typed.
    return !this.addLoading() && !this.addQuery() && !this.fetched().length;
  });

  /**
   * Labels of the last undo group, joined for the undo tooltip; the server's Italian hand-move label is translated.
   * When the group came from one of several open conversations, the label names that conversation.
   */
  undoLabel(): string {
    const group = this.api.lastGroup();
    const labels =
      group?.actions?.map((a) =>
        a.label === "Spostamento a mano"
          ? this.i18n.t("liveAgent.movedByHand")
          : a.label,
      ) ?? [];
    const text = labels.join(", ") || this.i18n.t("liveAgent.noAction");
    const name = this.conversationName(group?.chatId);
    return name ? this.i18n.t("liveBoard.undoChat", { label: text, name }) : text;
  }

  /** The name of the conversation with this id, when the table has several open ones and it is one of them; '' otherwise. */
  private conversationName(chatId: string | undefined): string {
    if (!chatId) return "";
    const chats = this.api.session()?.chats ?? [];
    if (chats.length < 2) return "";
    const chat = chats.find((c) => c.id === chatId);
    if (!chat) return "";
    if (chat.title) return chat.title;
    const first = chat.messages.find((m) => m.role === "dm");
    return first ? titleFromText(first.text) : "";
  }

  /** The icon of a sheet in the add list: its card kind's icon, as on the canvas; the file icon when the kind is unknown. */
  docIcon(doc: DocSummary): string {
    return MODULE_KINDS[doc.kind as keyof typeof MODULE_KINDS]?.icon ?? "file";
  }

  /** The muted text of a track row: its mood and its sheet, the empty parts left out. */
  trackMeta(track: MusicTrack): string {
    return [track.mood, track.docTitle].filter(Boolean).join(" · ");
  }

  togglePanel(panel: Exclude<Panel, null>) {
    this.panel.set(this.panel() === panel ? null : panel);
  }
  openCombat(): void {
    this.combatOverlay.restore();
  }

  async undo() {
    const group = this.api.lastGroup();
    if (group)
      try {
        await this.api.undo(group);
      } catch (e) {
        this.error.set(String(e));
      }
  }
  async apply(action: CockpitAction) {
    await this.applyMany([action]);
  }
  async applyMany(actions: CockpitAction[]) {
    try {
      await this.api.action(...actions);
    } catch (e) {
      this.error.set(String(e));
    }
  }
  async layout(items: LayoutItem[]) {
    try {
      await this.api.layout(items);
    } catch (e) {
      this.error.set(String(e));
    }
  }
  openModule(module: BoardModuleView) {
    const ref = module.ref;
    if (ref.type === "doc")
      this.openSource()({ path: ref.path, anchor: ref.anchor });
    else if (ref.type === "asset") this.openSource()({ path: ref.path });
    else if (ref.type === "image") {
      if (module.content.image) this.viewer.openImage(module.content.image);
    } else if (ref.type === "track") this.play(ref.trackId);
  }
  openFullscreen(module: BoardModuleView) {
    if (module.content.image)
      this.viewer.openImage(module.content.image, null, {
        fullscreen: true,
        master: module.content.master === true,
      });
  }
  /**
   * Plays a track of the music library, or stops it when it is the one playing.
   * Tracks come from the same list as the music page; nothing plays when music is off.
   */
  async play(trackId: string) {
    if (!this.musicOn()) return;
    const current = this.musicPlayer.current();
    if (current?.id === trackId) {
      this.musicPlayer.toggle();
      return;
    }
    try {
      const { tracks } = await this.musicApi.tracks("");
      const track = tracks.find((t) => t.id === trackId);
      if (track) this.musicPlayer.playTrack(track, tracks);
    } catch (e) {
      this.error.set(String(e));
    }
  }
  async uploadImage({ file, x, y }: { file: File; x: number; y: number }) {
    try {
      const name = await this.api.upload(file);
      await this.api.action({
        type: "module.show",
        module: {
          kind: "image",
          ref: { type: "image", path: name },
          reason: this.i18n.t("liveAgent.reasonImage"),
          x,
          y,
        },
      });
    } catch (e) {
      this.error.set(String(e));
    }
  }
  startAddDoc(at: { x: number; y: number }) {
    this.startAdd({ source: "doc" }, at);
  }
  /** A toolbar kind: the dialog of its picker mode, at a canvas point. */
  startAddKind(event: { kind: AddKind["kind"]; x: number; y: number }) {
    const entry = ADD_KINDS.find((item) => item.kind === event.kind);
    if (!entry) return;
    this.startAdd(addModeFor(entry), { x: event.x, y: event.y });
  }
  /** Opens the add dialog in the given mode, at a canvas point. */
  startAdd(mode: AddMode, at: { x: number; y: number }) {
    this.clearAddTimer();
    this.addMode.set(mode);
    this.addQuery.set("");
    this.addIndex.set(0);
    this.addAt.set(at);
    this.fetched.set([]);
    if (!this.documents.docs().length)
      void this.documents.loadIndex().catch((e) => this.error.set(String(e)));
    // Music and archive: the first list comes at once, with the empty query.
    void this.fetchAdd("");
    setTimeout(() => this.addInput()?.nativeElement.focus(), 0);
  }
  setAddQuery(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.addQuery.set(value);
    this.addIndex.set(0);
    if (this.addMode().source === "doc") return;
    this.clearAddTimer();
    this.addTimer = setTimeout(() => {
      this.addTimer = null;
      void this.fetchAdd(value.trim());
    }, ADD_DEBOUNCE_MS);
  }
  closeAddDoc() {
    this.clearAddTimer();
    this.addAt.set(null);
  }
  private clearAddTimer() {
    if (this.addTimer !== null) clearTimeout(this.addTimer);
    this.addTimer = null;
  }
  /** Asks the music library or the archive for the rows of the query. Documents are filtered locally. */
  private async fetchAdd(query: string) {
    const seq = ++this.addSeq;
    const mode = this.addMode();
    if (mode.source === "doc") return;
    this.addLoading.set(true);
    let rows: AddRow[];
    try {
      if (mode.source === "music") {
        const res = await this.musicApi.tracks(query);
        rows = res.tracks
          .slice(0, ADD_FETCH_LIMIT)
          .map((track) => ({ type: "track", track }));
      } else {
        const res = await this.api.request<{ images: ArchiveImage[] }>(
          `/api/cockpit/images?q=${encodeURIComponent(query)}&kind=${mode.kind}`,
        );
        rows = res.images
          .slice(0, ADD_FETCH_LIMIT)
          .map((image) => ({ type: "image", image }));
      }
    } catch {
      rows = [];
    }
    if (seq !== this.addSeq) return;
    this.fetched.set(rows);
    this.addLoading.set(false);
  }

  /** Inline scene editor next to the scene strip; closed, nothing is sent. */
  editing = signal(false);
  sceneDraft = signal({ location: "", moment: "", summary: "" });
  private sceneInput = viewChild<ElementRef<HTMLInputElement>>("sceneInput");
  openSceneEdit() {
    const p = this.session()?.state.position;
    this.sceneDraft.set({
      location: p?.location || "",
      moment: p?.moment || "",
      summary: p?.summary || "",
    });
    this.editing.set(true);
    setTimeout(() => this.sceneInput()?.nativeElement.focus(), 0);
  }
  closeSceneEdit() {
    this.editing.set(false);
  }
  setDraft(
    field: "location" | "moment" | "summary",
    event: Event,
  ) {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.sceneDraft.update((d) => ({ ...d, [field]: value }));
  }
  /** One position.set action with the three values, then the editor closes. */
  async saveScene() {
    const d = this.sceneDraft();
    await this.apply({
      type: "position.set",
      patch: {
        location: d.location.trim(),
        moment: d.moment.trim(),
        summary: d.summary.trim(),
      },
    });
    this.closeSceneEdit();
  }
  onAddKey(event: KeyboardEvent) {
    const count = this.addRows().length;
    if (event.key === "Escape") {
      event.preventDefault();
      this.closeAddDoc();
    } else if (event.key === "ArrowDown" && count) {
      event.preventDefault();
      this.addIndex.set((this.addIndex() + 1) % count);
    } else if (event.key === "ArrowUp" && count) {
      event.preventDefault();
      this.addIndex.set((this.addIndex() - 1 + count) % count);
    } else if (event.key === "Enter") {
      event.preventDefault();
      void this.chooseResult(this.addIndex());
    }
  }
  /** Picks the row at an index: a sheet, a track, an archive image, or the upload. */
  async chooseResult(index: number) {
    const row = this.addRows()[index];
    if (!row) return;
    if (row.type === "doc") return this.chooseDoc(row.doc);
    if (row.type === "upload") {
      // The dialog stays open: the file picker's change event closes it.
      this.uploadInput()?.nativeElement.click();
      return;
    }
    const at = this.addAt();
    if (!at) return;
    this.closeAddDoc();
    if (row.type === "track") {
      await this.musicBoardAdd.add({ id: row.track.id, title: row.track.title });
      return;
    }
    const mode = this.addMode();
    if (mode.source !== "archive") return;
    await this.placeOnce(
      { type: "asset", path: row.image.path },
      mode.kind,
      at,
    );
  }
  /** The file picker chose a file: the dialog closes and the image is uploaded at the dialog's point. */
  async onUploadPicked(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    const at = this.addAt();
    this.closeAddDoc();
    if (file && at) await this.uploadImage({ file, x: at.x, y: at.y });
  }
  async chooseDoc(doc: DocSummary) {
    const at = this.addAt();
    if (!at) return;
    this.closeAddDoc();
    // The server replaces the kind with the right one for the sheet.
    await this.placeOnce({ type: "doc", path: doc.path }, "plot", at);
  }
  /** Puts a card on the board at a point, unless the same card is already there: then the master is taken to it. */
  private async placeOnce(
    ref: ModuleRef,
    kind: ModuleKind,
    at: { x: number; y: number },
  ) {
    const existing = this.api
      .session()
      ?.state.board.modules.find((card) => sameRef(card.ref, ref));
    if (existing) {
      this.boardView.focusLater(existing.id);
      this.toast.show(this.i18n.t("boardManual.already"));
      return;
    }
    try {
      await this.api.action({
        type: "module.show",
        module: {
          kind,
          ref,
          reason: this.i18n.t("liveAgent.reasonAddedByMaster"),
          x: at.x,
          y: at.y,
        },
      });
      this.toast.show(this.i18n.t("boardManual.added"));
    } catch (e) {
      this.error.set(String(e));
    }
  }
  sourceLabel(source: SourceRef) {
    const file = source.path.split("/").pop()?.replace(/\.md$/, "") || "";
    const doc = source.anchor
      ? source.anchor.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase())
      : "";
    return doc ? `${file} · ${doc}` : file;
  }
  hasScene(s: CockpitSessionView) {
    const p = s.state.position;
    return !!(
      p.location ||
      p.moment ||
      p.summary ||
      s.state.party.length ||
      p.source
    );
  }
  activeLedger = computed(
    () =>
      this.session()?.state.ledger.filter((e) => e.status === "active")
        .length || 0,
  );
  kindIcon(kind: string) {
    return MODULE_KINDS[kind as keyof typeof MODULE_KINDS]?.icon || "file";
  }
  /** Translation key of the kind's label (the kinds are fixed by the server). */
  kindLabel(kind: string): string {
    const key = MODULE_KINDS[kind as keyof typeof MODULE_KINDS]?.label;
    return key ? this.i18n.t(key as TranslationKey) : "";
  }
}
