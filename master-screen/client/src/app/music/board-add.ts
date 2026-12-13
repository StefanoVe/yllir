import { Injectable, inject } from '@angular/core';
import { BoardViewService } from '../cockpit/board-view.service';
import { CockpitService } from '../cockpit/cockpit.service';
import { StatusService } from '../core/status.service';
import { ToastService } from '../core/toast.service';
import { I18n } from '../i18n';
import type { CockpitAction, CockpitSessionView } from '@shared/cockpit-types';

/**
 * Puts a music track on the board by hand: one card at the centre of the view. A track that is
 * already a card is not added twice: the board scrolls to that card and says so.
 */
@Injectable({ providedIn: 'root' })
export class MusicBoardAdd {
  private readonly cockpit = inject(CockpitService);
  private readonly status = inject(StatusService);
  private readonly boardView = inject(BoardViewService);
  private readonly toast = inject(ToastService);
  private readonly i18n = inject(I18n);

  /**
   * Music is on for the campaign and a session is known (open, or remembered from the last visit),
   * so a card has somewhere to go. The music library page has no open session.
   */
  canAdd(): boolean {
    return (
      this.status.modules()?.music === true &&
      (this.cockpit.session() !== null || this.cockpit.lastSessionId() !== null)
    );
  }

  async add(track: { id: string; title: string }): Promise<void> {
    const attached = this.cockpit.session();
    const id = attached?.id ?? this.cockpit.lastSessionId();
    if (!id) return;
    let session: CockpitSessionView;
    if (attached) {
      session = attached;
    } else {
      try {
        session = await this.cockpit.request<CockpitSessionView>(`/api/cockpit/sessions/${id}`);
      } catch {
        // The remembered session is gone (deleted): there is no board to add to.
        return;
      }
    }
    const existing = session.state.board.modules.find(
      (card) => card.ref.type === 'track' && card.ref.trackId === track.id,
    );
    if (existing) {
      this.boardView.focusLater(existing.id);
      this.toast.show(this.i18n.t('boardManual.already'));
      return;
    }
    const center = this.boardView.center();
    const action: CockpitAction = {
      type: 'module.show',
      module: {
        kind: 'music',
        ref: { type: 'track', trackId: track.id, title: track.title },
        reason: this.i18n.t('boardManual.addToBoard'),
        x: center.x,
        y: center.y,
      },
    };
    if (attached) {
      await this.cockpit.action(action);
    } else {
      await this.cockpit.request(`/api/cockpit/sessions/${id}/actions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ actions: [action] }),
      });
    }
    this.toast.show(this.i18n.t('boardManual.added'));
  }
}
