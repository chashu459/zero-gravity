/**
 * Heads-up display: speed/velocity readout, prograde & retrograde markers,
 * control reference, and the click-to-fly overlay.
 *
 * The markers show where the velocity vector points relative to where the
 * player is looking — the single most useful instrument when facing and
 * travelling are independent. Prograde (⊙) is the direction of travel;
 * retrograde (⊗) is its opposite, i.e. where to point thrust to slow down
 * by hand instead of braking.
 */

import { projectDirection } from '../camera/firstPersonCamera';
import { BUILD_STAMP } from '../config/buildInfo';
import type { MovementConfig } from '../config/movementConfig';
import { dot, length, scale, sub, type Vec3 } from '../core/vec3';
import { controlReference, type KeyBindings } from '../input/bindings';
import { playerBasis, type PlayerState } from '../player/playerState';

const fmt = (value: number, digits = 1): string =>
  `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(digits)}`;

const fmtVec = (v: Vec3, digits = 1): string =>
  `(${fmt(v.x, digits)}, ${fmt(v.y, digits)}, ${fmt(v.z, digits)})`;

function mustQuery<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing HUD element: ${selector}`);
  return element;
}

export interface FriendTracker {
  id: number;
  name: string;
  color: number;
  position: Vec3;
}

export class Hud {
  private readonly trackerLayer = mustQuery<HTMLDivElement>('#trackers');
  private readonly trackerElements = new Map<number, HTMLDivElement>();
  private readonly overlay = mustQuery<HTMLDivElement>('#overlay');
  private readonly speedValue = mustQuery<HTMLSpanElement>('#speed-value');
  private readonly speedBar = mustQuery<HTMLDivElement>('#speed-bar');
  private readonly velocityReadout = mustQuery<HTMLDivElement>('#velocity-readout');
  private readonly prograde = mustQuery<HTMLDivElement>('#prograde');
  private readonly retrograde = mustQuery<HTMLDivElement>('#retrograde');

  constructor(bindings: KeyBindings) {
    this.refreshControls(bindings);
    const stamp = document.querySelector('#build-stamp');
    if (stamp) stamp.textContent = BUILD_STAMP;
  }

  /** Re-renders the control reference from the live bindings. */
  refreshControls(bindings: KeyBindings): void {
    const controlsHtml = controlReference(bindings)
      .map(
        (entry) =>
          `<div class="control-row"><kbd>${entry.keys}</kbd><span>${entry.action}</span></div>`,
      )
      .join('');
    mustQuery('#hud-controls').innerHTML = controlsHtml;
    mustQuery('#overlay-controls').innerHTML = controlsHtml;
  }

  setPointerLocked(locked: boolean): void {
    this.overlay.classList.toggle('hidden', locked);
  }

  update(player: PlayerState, config: MovementConfig, aspect: number): void {
    const speed = length(player.velocity);
    this.speedValue.textContent = speed.toFixed(1);
    const barScale = config.maxSpeedUncapped ? 20 : Math.max(config.maxSpeed, 0.001);
    this.speedBar.style.width = `${Math.min(100, (speed / barScale) * 100).toFixed(1)}%`;

    const basis = playerBasis(player);
    const local = {
      forward: dot(player.velocity, basis.forward),
      right: dot(player.velocity, basis.right),
      head: dot(player.velocity, basis.head),
    };
    this.velocityReadout.innerHTML =
      `vel xyz ${fmtVec(player.velocity)}<br>` +
      `fwd ${fmt(local.forward)} · right ${fmt(local.right)} · head ${fmt(local.head)}`;

    this.placeMarker(this.prograde, player.velocity, player, config, aspect, speed);
    this.placeMarker(
      this.retrograde,
      scale(player.velocity, -1),
      player,
      config,
      aspect,
      speed,
    );
  }

  /**
   * Friend trackers: a marker per remote drone. On-screen it sits on the
   * drone; off-screen or behind, it clamps to the screen edge with an
   * arrow pointing the way to turn. Name + distance always shown.
   */
  updateTrackers(
    player: PlayerState,
    config: MovementConfig,
    aspect: number,
    friends: FriendTracker[],
  ): void {
    const seen = new Set<number>();
    if (config.showFriendTrackers) {
      for (const friend of friends) {
        seen.add(friend.id);
        let element = this.trackerElements.get(friend.id);
        if (!element) {
          element = document.createElement('div');
          element.className = 'friend-tracker';
          element.innerHTML =
            '<span class="tracker-arrow">➤</span><span class="tracker-label"></span>';
          this.trackerLayer.appendChild(element);
          this.trackerElements.set(friend.id, element);
        }
        const toFriend = sub(friend.position, player.position);
        const distance = length(toFriend);
        const projected = projectDirection(toFriend, player, config.fieldOfView, aspect);
        const x = (projected.ndcX * 0.5 + 0.5) * window.innerWidth;
        const y = (0.5 - projected.ndcY * 0.5) * window.innerHeight;
        const colorCss = `#${friend.color.toString(16).padStart(6, '0')}`;
        element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        element.style.color = colorCss;
        element.style.opacity = distance < 4 && !projected.clamped ? '0.35' : '0.95';
        const arrow = element.firstElementChild as HTMLSpanElement;
        const labelEl = element.lastElementChild as HTMLSpanElement;
        if (projected.clamped) {
          // True direction angle from unclamped NDC (aspect-corrected),
          // not the angle to the clamped edge point.
          const angle = Math.atan2(
            -projected.rawNdcY * window.innerHeight,
            projected.rawNdcX * window.innerWidth,
          );
          arrow.style.transform = `translate(-50%, -50%) rotate(${angle}rad)`;
          arrow.style.opacity = '1';
          labelEl.style.transform =
            x > window.innerWidth - 180
              ? 'translate(calc(-100% - 14px), -50%)'
              : 'translate(14px, -50%)';
        } else {
          arrow.style.opacity = '0';
          labelEl.style.transform = 'translate(-50%, -160%)';
        }
        const label = element.lastElementChild as HTMLSpanElement;
        label.textContent = `${friend.name} · ${distance.toFixed(0)}m`;
        // No behind marker: the rear PiP covers that hemisphere, and an
        // edge arrow for behind-you read as front-offscreen.
        element.style.display = projected.behind ? 'none' : '';
      }
    }
    for (const [id, element] of this.trackerElements) {
      if (!seen.has(id)) {
        element.remove();
        this.trackerElements.delete(id);
      }
    }
  }

  private placeMarker(
    element: HTMLDivElement,
    direction: Vec3,
    player: PlayerState,
    config: MovementConfig,
    aspect: number,
    speed: number,
  ): void {
    if (speed < 0.05) {
      element.style.opacity = '0';
      return;
    }
    const projected = projectDirection(direction, player, config.fieldOfView, aspect);
    const x = (projected.ndcX * 0.5 + 0.5) * window.innerWidth;
    const y = (0.5 - projected.ndcY * 0.5) * window.innerHeight;
    element.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
    element.style.opacity = projected.clamped ? '0.45' : '0.95';
  }
}

export { fmtVec };
