/**
 * Runtime tuning + controls panel. Every movement parameter can be adjusted
 * live and every key can be rebound — no source edits, no restart. Changes
 * persist to localStorage (see movementConfig.ts / bindings.ts). Toggle
 * with the panel key (` by default); press Esc to release the mouse so the
 * sliders and binding buttons can be used.
 */

import { BUILD_STAMP } from '../config/buildInfo';
import type { MovementConfig } from '../config/movementConfig';
import { length } from '../core/vec3';
import {
  ACTION_LABELS,
  BINDING_PRESETS,
  detectPreset,
  formatKeyCode,
  INPUT_ACTIONS,
  MAX_KEYS_PER_ACTION,
  type BindingPresetId,
  type InputAction,
  type KeyBindings,
} from '../input/bindings';
import { playerBasis, type PlayerState } from '../player/playerState';
import { SURFACE_LEGEND } from '../world/materials';
import { fmtVec } from './hud';

interface SliderSpec {
  key:
    | 'forwardAcceleration'
    | 'lateralAcceleration'
    | 'maxSpeed'
    | 'brakeStrength'
    | 'mouseSensitivity'
    | 'rollSpeed'
    | 'fieldOfView'
    | 'playerRadius'
    | 'bounceRestitution'
    | 'panelRestitution'
    | 'boostSpeed'
    | 'soundVolume'
    | 'gravityStrength'
    | 'gravityRadius'
    | 'droneRestitution'
    | 'salvageMassScale'
    | 'salvageBounceScale'
    | 'musicVolume'
    | 'forwardImpulse'
    | 'lateralImpulse'
    | 'heldControl'
    | 'thrustFeedback';
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}

const SLIDERS: readonly SliderSpec[] = [
  {
    key: 'forwardAcceleration',
    label: 'Forward acceleration (m/s²)',
    min: 0,
    max: 12,
    step: 0.1,
    format: (v) => v.toFixed(1),
  },
  {
    key: 'lateralAcceleration',
    label: 'Side/vertical acceleration (m/s²)',
    min: 0,
    max: 8,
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
    min: 0.0001,
    max: 0.006,
    step: 0.00005,
    format: (v) => v.toFixed(5),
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
    key: 'bounceRestitution',
    label: 'Bouncy restitution',
    min: 0,
    max: 1,
    step: 0.01,
    format: (v) => v.toFixed(2),
  },
  {
    key: 'panelRestitution',
    label: 'Wall (metal) restitution',
    min: 0,
    max: 1,
    step: 0.01,
    format: (v) => v.toFixed(2),
  },
  {
    key: 'boostSpeed',
    label: 'Boost pad speed (m/s)',
    min: 2,
    max: 25,
    step: 0.5,
    format: (v) => v.toFixed(1),
  },
  {
    key: 'soundVolume',
    label: 'Collision sound volume',
    min: 0,
    max: 1,
    step: 0.01,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'gravityStrength',
    label: 'Gravity node strength (μ)',
    min: 0,
    max: 400,
    step: 5,
    format: (v) => v.toFixed(0),
  },
  {
    key: 'gravityRadius',
    label: 'Gravity node radius (m)',
    min: 2,
    max: 40,
    step: 1,
    format: (v) => v.toFixed(0),
  },
  {
    key: 'droneRestitution',
    label: 'Drone bounce restitution',
    min: 0,
    max: 1,
    step: 0.01,
    format: (v) => v.toFixed(2),
  },
  {
    key: 'salvageMassScale',
    label: 'Salvage mass scale (tow lag)',
    min: 0.2,
    max: 3,
    step: 0.05,
    format: (v) => `${v.toFixed(2)}×`,
  },
  {
    key: 'salvageBounceScale',
    label: 'Salvage bounce scale (material)',
    min: 0,
    max: 2,
    step: 0.05,
    format: (v) => `${v.toFixed(2)}×`,
  },
  {
    key: 'musicVolume',
    label: 'Ambient music volume',
    min: 0,
    max: 1,
    step: 0.01,
    format: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'forwardImpulse',
    label: 'Forward initial impulse (m/s)',
    min: 0,
    max: 1.2,
    step: 0.05,
    format: (v) => v.toFixed(2),
  },
  {
    key: 'lateralImpulse',
    label: 'Side/vertical initial impulse (m/s)',
    min: 0,
    max: 0.6,
    step: 0.02,
    format: (v) => v.toFixed(2),
  },
  {
    key: 'heldControl',
    label: 'Control while grabbed (0=vulnerable, 1=ride)',
    min: 0,
    max: 1,
    step: 0.1,
    format: (v) => v.toFixed(1),
  },
  {
    key: 'thrustFeedback',
    label: 'Thrust feedback intensity',
    min: 0,
    max: 2,
    step: 0.05,
    format: (v) => `${v.toFixed(2)}×`,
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
  /** code = null means clear that slot. */
  onRebind: (action: InputAction, slot: number, code: string | null) => void;
  onSelectPreset: (preset: BindingPresetId) => void;
  onResetControls: () => void;
  onResetSalvage: () => void;
  onResetSectors: () => void;
}

export class DebugPanel {
  private readonly readouts: HTMLDivElement;
  private readonly inputs = new Map<SliderSpec['key'], HTMLInputElement>();
  private readonly valueLabels = new Map<SliderSpec['key'], HTMLSpanElement>();
  private readonly bindingButtons = new Map<string, HTMLButtonElement>();
  private readonly presetButtons = new Map<string, HTMLButtonElement>();
  private readonly uncappedCheckbox: HTMLInputElement;
  private muteCheckbox: HTMLInputElement | null = null;
  private bindings: KeyBindings;
  private capturing: { action: InputAction; slot: number } | null = null;

  constructor(
    private readonly container: HTMLElement,
    private readonly config: MovementConfig,
    bindings: KeyBindings,
    private readonly callbacks: DebugPanelCallbacks,
  ) {
    this.bindings = bindings;
    container.innerHTML = `
      <div class="debug-header">
        <h2>Tuning + controls</h2>
        <span class="debug-hint">Esc releases mouse</span>
      </div>
      <div class="debug-sliders"></div>
      <label class="debug-checkbox">
        <input type="checkbox" id="uncapped-max-speed" />
        <span>No max-speed cap</span>
      </label>
      <label class="debug-checkbox">
        <input type="checkbox" id="sound-muted" />
        <span>Mute collision sound</span>
      </label>
      <label class="debug-checkbox">
        <input type="checkbox" id="friend-trackers" />
        <span>Friend tracker markers</span>
      </label>
      <label class="debug-checkbox">
        <input type="checkbox" id="rear-camera" />
        <span>Rear camera PiP</span>
      </label>
      <div class="debug-section-title">Spray paint colour (C cycles)</div>
      <div class="debug-swatches"></div>
      <div class="debug-section-title">Surfaces</div>
      <div class="debug-legend"></div>
      <div class="debug-section-title">Controls — pick a preset, or click a slot to rebind</div>
      <div class="debug-presets"></div>
      <div class="debug-preset-description"></div>
      <div class="debug-bindings"></div>
      <div class="debug-readouts mono"></div>
      <div class="debug-buttons">
        <button type="button" id="debug-reset-player">Reset position</button>
        <button type="button" id="debug-reset-defaults">Reset tuning</button>
        <button type="button" id="debug-reset-controls">Reset controls</button>
        <button type="button" id="debug-reset-salvage">Reset salvage</button>
        <button type="button" id="debug-reset-sectors">Reset sectors</button>
      </div>
      <div class="build-stamp">${BUILD_STAMP}</div>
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

    const swatches = container.querySelector('.debug-swatches');
    if (swatches) {
      const palette = [0, 0xff5252, 0xffa726, 0xffd54f, 0x66bb6a, 0x26c6da, 0x5c8dff, 0xab7df8, 0xf06292, 0xffffff];
      for (const color of palette) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = color === 0 ? 'Drone colour' : '#' + color.toString(16).padStart(6, '0');
        button.style.cssText =
          'width:26px;height:26px;border-radius:50%;border:2px solid rgba(255,255,255,.35);cursor:pointer;margin:2px;' +
          (color === 0
            ? 'background:conic-gradient(#ff5252,#ffd54f,#66bb6a,#26c6da,#ab7df8,#ff5252);'
            : 'background:#' + color.toString(16).padStart(6, '0') + ';');
        button.addEventListener('click', () => {
          this.config.paintColor = color;
          this.callbacks.onConfigChange();
          button.blur();
        });
        swatches.appendChild(button);
      }
      const picker = document.createElement('input');
      picker.type = 'color';
      picker.title = 'Custom colour';
      picker.style.cssText = 'width:34px;height:28px;vertical-align:middle;margin-left:6px;cursor:pointer;';
      picker.addEventListener('input', () => {
        this.config.paintColor = parseInt(picker.value.slice(1), 16);
        this.callbacks.onConfigChange();
      });
      swatches.appendChild(picker);
    }

    const legend = container.querySelector('.debug-legend');
    if (legend) {
      legend.innerHTML = SURFACE_LEGEND.map(
        (entry) =>
          `<div class="legend-row"><span class="legend-swatch" style="background:${entry.swatch}"></span>` +
          `<span><strong>${entry.label}</strong> — ${entry.description}</span></div>`,
      ).join('');
    }
    const muteCheckbox = container.querySelector<HTMLInputElement>('#sound-muted');
    if (muteCheckbox) {
      muteCheckbox.checked = this.config.soundMuted;
      muteCheckbox.addEventListener('change', () => {
        this.config.soundMuted = muteCheckbox.checked;
        this.callbacks.onConfigChange();
      });
      this.muteCheckbox = muteCheckbox;
    }
    const trackerCheckbox = container.querySelector<HTMLInputElement>('#friend-trackers');
    if (trackerCheckbox) {
      trackerCheckbox.checked = this.config.showFriendTrackers;
      trackerCheckbox.addEventListener('change', () => {
        this.config.showFriendTrackers = trackerCheckbox.checked;
        this.callbacks.onConfigChange();
      });
    }

    const rearCheckbox = container.querySelector<HTMLInputElement>('#rear-camera');
    if (rearCheckbox) {
      rearCheckbox.checked = this.config.showRearCamera;
      rearCheckbox.addEventListener('change', () => {
        this.config.showRearCamera = rearCheckbox.checked;
        this.callbacks.onConfigChange();
      });
    }
    const presetsContainer = container.querySelector('.debug-presets');
    if (!presetsContainer) throw new Error('Debug presets container missing');
    for (const preset of BINDING_PRESETS) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'preset-button';
      button.textContent = preset.label;
      button.dataset['preset'] = preset.id;
      button.addEventListener('click', () => {
        this.callbacks.onSelectPreset(preset.id);
        button.blur();
      });
      presetsContainer.appendChild(button);
      this.presetButtons.set(preset.id, button);
    }
    const customButton = document.createElement('button');
    customButton.type = 'button';
    customButton.className = 'preset-button';
    customButton.textContent = 'Custom';
    customButton.dataset['preset'] = 'custom';
    customButton.disabled = true;
    customButton.title = 'Rebind any slot to make it custom';
    presetsContainer.appendChild(customButton);
    this.presetButtons.set('custom', customButton);

    const bindingsContainer = container.querySelector('.debug-bindings');
    if (!bindingsContainer) throw new Error('Debug bindings container missing');
    for (const action of INPUT_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'binding-row';
      const label = document.createElement('span');
      label.textContent = ACTION_LABELS[action];
      row.appendChild(label);
      for (let slot = 0; slot < MAX_KEYS_PER_ACTION; slot++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'binding-button';
        button.dataset['action'] = action;
        button.dataset['slot'] = String(slot);
        button.addEventListener('click', () => this.startCapture(action, slot));
        row.appendChild(button);
        this.bindingButtons.set(`${action}:${slot}`, button);
      }
      bindingsContainer.appendChild(row);
    }
    // Capture phase + stopPropagation so the key being bound does not also
    // trigger its current action (thrust, panel toggle, reset, ...).
    window.addEventListener('keydown', this.handleCaptureKeyDown, true);

    const wireButton = (selector: string, handler: () => void) => {
      container.querySelector<HTMLButtonElement>(selector)?.addEventListener('click', (event) => {
        handler();
        // Keep Space/Enter from re-triggering the button while flying.
        (event.currentTarget as HTMLButtonElement).blur();
      });
    };
    wireButton('#debug-reset-player', () => this.callbacks.onResetPlayer());
    wireButton('#debug-reset-defaults', () => this.callbacks.onResetDefaults());
    wireButton('#debug-reset-controls', () => this.callbacks.onResetControls());
    wireButton('#debug-reset-salvage', () => this.callbacks.onResetSalvage());
    wireButton('#debug-reset-sectors', () => this.callbacks.onResetSectors());

    const readouts = container.querySelector('.debug-readouts');
    if (!readouts) throw new Error('Debug readouts missing');
    this.readouts = readouts as HTMLDivElement;

    this.refresh();
    this.refreshBindings(bindings);
  }

  private startCapture(action: InputAction, slot: number): void {
    this.capturing = { action, slot };
    this.refreshBindings(this.bindings);
  }

  private readonly handleCaptureKeyDown = (event: KeyboardEvent): void => {
    if (!this.capturing) return;
    event.preventDefault();
    event.stopPropagation();
    const { action, slot } = this.capturing;
    this.capturing = null;
    this.bindingButtons.get(`${action}:${slot}`)?.blur();
    if (event.code === 'Escape') {
      this.refreshBindings(this.bindings); // cancelled
    } else if (event.code === 'Backspace' || event.code === 'Delete') {
      this.callbacks.onRebind(action, slot, null);
    } else {
      this.callbacks.onRebind(action, slot, event.code);
    }
  };

  /** Syncs preset selector + binding slots from the live bindings. */
  refreshBindings(bindings: KeyBindings): void {
    this.bindings = bindings;
    const selection = detectPreset(bindings);
    for (const [id, button] of this.presetButtons) {
      button.classList.toggle('active', id === selection);
    }
    const description = this.container.querySelector('.debug-preset-description');
    if (description) {
      const preset = BINDING_PRESETS.find((entry) => entry.id === selection);
      description.textContent = preset
        ? preset.description
        : 'Your own bindings (click a preset to go back)';
    }
    for (const action of INPUT_ACTIONS) {
      for (let slot = 0; slot < MAX_KEYS_PER_ACTION; slot++) {
        const button = this.bindingButtons.get(`${action}:${slot}`);
        if (!button) continue;
        const capturing =
          this.capturing?.action === action && this.capturing.slot === slot;
        if (capturing) {
          button.textContent = 'Press a key…';
          button.classList.add('capturing');
          button.classList.remove('unbound', 'empty');
        } else {
          const code = bindings[action][slot];
          button.textContent = code ? formatKeyCode(code) : '+';
          button.classList.remove('capturing');
          button.classList.toggle('empty', !code);
          button.classList.toggle('unbound', bindings[action].length === 0);
        }
      }
    }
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
    if (this.muteCheckbox) this.muteCheckbox.checked = this.config.soundMuted;
  }

  toggle(): void {
    this.container.classList.toggle('hidden');
  }

  get isVisible(): boolean {
    return !this.container.classList.contains('hidden');
  }

  updateReadouts(player: PlayerState, gravityStrength = 0, fps = 0, worstFrameMs = 0, debugInfo = ''): void {
    if (!this.isVisible) return;
    const basis = playerBasis(player);
    const q = player.orientation;
    this.readouts.innerHTML =
      `pos&nbsp;&nbsp;&nbsp;${fmtVec(player.position, 2)}<br>` +
      `vel&nbsp;&nbsp;&nbsp;${fmtVec(player.velocity, 2)} &nbsp;|v| ${length(player.velocity).toFixed(2)}<br>` +
      `fwd&nbsp;&nbsp;&nbsp;${fmtVec(basis.forward, 2)}<br>` +
      `head&nbsp;&nbsp;${fmtVec(basis.head, 2)}<br>` +
      `right&nbsp;${fmtVec(basis.right, 2)}<br>` +
      `quat&nbsp;&nbsp;(${q.x.toFixed(3)}, ${q.y.toFixed(3)}, ${q.z.toFixed(3)}, ${q.w.toFixed(3)})<br>` +
      `grav&nbsp;&nbsp;${gravityStrength.toFixed(2)} m/s² at drone<br>` +
      `fps&nbsp;&nbsp;&nbsp;${fps.toFixed(0)} &nbsp;worst frame ${worstFrameMs.toFixed(1)} ms` +
      (debugInfo ? `<br>${debugInfo}` : '');
  }
}
