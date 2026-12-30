/**
 * Runtime tuning panel. Every movement parameter can be adjusted live —
 * no source edits, no restart. Changes persist to localStorage (see
 * movementConfig.ts). Toggle with the ` key; press Esc to release the
 * mouse so the sliders can be dragged.
 */

import type { MovementConfig } from '../config/movementConfig';
import { length } from '../core/vec3';
import { playerBasis, type PlayerState } from '../player/playerState';
import { fmtVec } from './hud';

interface SliderSpec {
  key: 'acceleration' | 'maxSpeed' | 'brakeStrength' | 'mouseSensitivity' | 'rollSpeed' | 'fieldOfView' | 'playerRadius';
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}

const SLIDERS: readonly SliderSpec[] = [
  {
    key: 'acceleration',
    label: 'Acceleration (m/s²)',
    min: 0,
    max: 30,
    step: 0.1,
    format: (v) => v.toFixed(1),
  },
  {
    key: 'maxSpeed',
    label: 'Max speed (m/s)',
    min: 1,
    max: 40,
    step: 0.5,
    format: (v) => v.toFixed(1),
  },
  {
    key: 'brakeStrength',
    label: 'Brake strength (m/s²)',
    min: 0,
    max: 40,
    step: 0.5,
    format: (v) => v.toFixed(1),
  },
  {
    key: 'mouseSensitivity',
    label: 'Mouse sensitivity (rad/px)',
    min: 0.0002,
    max: 0.006,
    step: 0.0001,
    format: (v) => v.toFixed(4),
  },
  {
    key: 'rollSpeed',
    label: 'Roll speed',
    min: 0.1,
    max: 4,
    step: 0.05,
    format: (v) => `${v.toFixed(2)} rad/s (${Math.round((v * 180) / Math.PI)}°/s)`,
  },
  {
    key: 'fieldOfView',
    label: 'Field of view (°)',
    min: 55,
    max: 115,
    step: 1,
    format: (v) => v.toFixed(0),
  },
  {
    key: 'playerRadius',
    label: 'Player radius (m)',
    min: 0.1,
    max: 0.8,
    step: 0.01,
    format: (v) => v.toFixed(2),
  },
];

export interface DebugPanelCallbacks {
  onConfigChange: () => void;
  onResetPlayer: () => void;
  onResetDefaults: () => void;
}

export class DebugPanel {
  private readonly readouts: HTMLDivElement;
  private readonly inputs = new Map<SliderSpec['key'], HTMLInputElement>();
  private readonly valueLabels = new Map<SliderSpec['key'], HTMLSpanElement>();
  private readonly uncappedCheckbox: HTMLInputElement;

  constructor(
    private readonly container: HTMLElement,
    private readonly config: MovementConfig,
    private readonly callbacks: DebugPanelCallbacks,
  ) {
    container.innerHTML = `
      <div class="debug-header">
        <h2>Movement tuning</h2>
        <span class="debug-hint">\` toggles · Esc releases mouse</span>
      </div>
      <div class="debug-sliders"></div>
      <label class="debug-checkbox">
        <input type="checkbox" id="uncapped-max-speed" />
        <span>No max-speed cap</span>
      </label>
      <div class="debug-readouts mono"></div>
      <div class="debug-buttons">
        <button type="button" id="debug-reset-player">Reset position (R)</button>
        <button type="button" id="debug-reset-defaults">Reset defaults</button>
      </div>
    `;

    const slidersContainer = container.querySelector('.debug-sliders');
    if (!slidersContainer) throw new Error('Debug panel sliders container missing');
    for (const spec of SLIDERS) {
      const row = document.createElement('div');
      row.className = 'debug-row';
      row.innerHTML = `
        <div class="debug-row-label">
          <label for="slider-${spec.key}">${spec.label}</label>
          <span class="debug-value mono"></span>
        </div>
        <input id="slider-${spec.key}" type="range"
          min="${spec.min}" max="${spec.max}" step="${spec.step}" />
      `;
      const input = row.querySelector('input');
      const valueLabel = row.querySelector('.debug-value');
      if (!input || !valueLabel) throw new Error('Debug slider row malformed');
      input.addEventListener('input', () => {
        this.config[spec.key] = Number(input.value);
        valueLabel.textContent = spec.format(this.config[spec.key]);
        this.callbacks.onConfigChange();
      });
      this.inputs.set(spec.key, input);
      this.valueLabels.set(spec.key, valueLabel as HTMLSpanElement);
      slidersContainer.appendChild(row);
    }

    const checkbox = container.querySelector<HTMLInputElement>('#uncapped-max-speed');
    if (!checkbox) throw new Error('Uncapped checkbox missing');
    this.uncappedCheckbox = checkbox;
    checkbox.addEventListener('change', () => {
      this.config.maxSpeedUncapped = checkbox.checked;
      this.callbacks.onConfigChange();
    });

    container
      .querySelector('#debug-reset-player')
      ?.addEventListener('click', () => this.callbacks.onResetPlayer());
    container
      .querySelector('#debug-reset-defaults')
      ?.addEventListener('click', () => this.callbacks.onResetDefaults());

    const readouts = container.querySelector('.debug-readouts');
    if (!readouts) throw new Error('Debug readouts missing');
    this.readouts = readouts as HTMLDivElement;

    this.refresh();
  }

  /** Syncs all controls from the config (e.g. after resetting defaults). */
  refresh(): void {
    for (const spec of SLIDERS) {
      const input = this.inputs.get(spec.key);
      const label = this.valueLabels.get(spec.key);
      if (input) input.value = String(this.config[spec.key]);
      if (label) label.textContent = spec.format(this.config[spec.key]);
    }
    this.uncappedCheckbox.checked = this.config.maxSpeedUncapped;
  }

  toggle(): void {
    this.container.classList.toggle('hidden');
  }

  get isVisible(): boolean {
    return !this.container.classList.contains('hidden');
  }

  updateReadouts(player: PlayerState): void {
    if (!this.isVisible) return;
    const basis = playerBasis(player);
    const q = player.orientation;
    this.readouts.innerHTML =
      `pos&nbsp;&nbsp;&nbsp;${fmtVec(player.position, 2)}<br>` +
      `vel&nbsp;&nbsp;&nbsp;${fmtVec(player.velocity, 2)} &nbsp;|v| ${length(player.velocity).toFixed(2)}<br>` +
      `fwd&nbsp;&nbsp;&nbsp;${fmtVec(basis.forward, 2)}<br>` +
      `head&nbsp;&nbsp;${fmtVec(basis.head, 2)}<br>` +
      `right&nbsp;${fmtVec(basis.right, 2)}<br>` +
      `quat&nbsp;&nbsp;(${q.x.toFixed(3)}, ${q.y.toFixed(3)}, ${q.z.toFixed(3)}, ${q.w.toFixed(3)})`;
  }
}
