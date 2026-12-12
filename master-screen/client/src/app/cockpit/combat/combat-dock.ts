import { Component, computed, inject } from "@angular/core";
import { Icon } from "../support/icon";
import { CockpitService } from "../cockpit.service";
import { I18n } from "../../i18n";
import { TooltipDirective } from "../../core/tooltip.directive";
import { CombatOverlayService } from "./combat-overlay.service";

/**
 * Dock of a fight that is running while the overlay is minimized: one button at the bottom left
 * of the cockpit that brings the overlay back. It shows the round and the creature on turn.
 */
@Component({
  selector: "cockpit-combat-dock",
  imports: [Icon, TooltipDirective],
  templateUrl: "./combat-dock.html",
  styleUrl: "./combat-dock.css",
})
export class CombatDock {
  readonly svc = inject(CombatOverlayService);
  readonly api = inject(CockpitService);
  readonly i18n = inject(I18n);
  readonly combat = computed(() => this.api.session()?.state.combat ?? null);
  readonly visible = computed(() => this.svc.state() === "minimized" && !!this.combat());
  readonly activeName = computed(() => {
    const combat = this.combat();
    return combat?.participants.find((p) => p.id === combat.activeId)?.name ?? "";
  });
  readonly label = computed(() => {
    const combat = this.combat();
    if (combat?.round === 0) return this.i18n.t("combat.notStarted");
    return this.i18n.t("combat.dock.label", { n: combat?.round ?? 0, name: this.activeName() });
  });

  restore(): void {
    this.svc.restore();
  }
}
