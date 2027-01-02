/**
 * Game HUD: salvage objective, connected players, chat, interact prompt.
 *
 * Chat opens with Enter (releases pointer lock so you can type) and sends
 * with Enter; Esc closes it. While typing, game keys are ignored
 * (InputManager checks the event target).
 */

import type { RemotePlayerState } from '../net/multiplayer';

export interface GameHudCallbacks {
  onSendChat: (text: string) => void;
  onChatOpenChange: (open: boolean) => void;
}

const colorCss = (color: number): string =>
  `#${color.toString(16).padStart(6, '0')}`;

export class GameHud {
  private readonly objectiveEl: HTMLDivElement;
  private readonly trialEl: HTMLDivElement;
  private readonly playersEl: HTMLDivElement;
  private readonly chatLogEl: HTMLDivElement;
  private readonly chatInputEl: HTMLInputElement;
  private readonly promptEl: HTMLDivElement;
  private readonly statusEl: HTMLDivElement;
  chatOpen = false;

  constructor(
    container: HTMLElement,
    private readonly callbacks: GameHudCallbacks,
  ) {
    container.innerHTML = `
      <div id="objective"></div>
      <div id="trial"></div>
      <div id="spawn-status">Spawn: Cargo Bay (default)</div>
      <div id="death-banner" class="hidden">💥 DRONE DESTROYED — press R to respawn</div>
      <div id="player-list"></div>
      <div id="interact-prompt" class="hidden"></div>
      <div id="chat-panel">
        <div id="chat-status">Connecting…</div>
        <div id="chat-log"></div>
        <input id="chat-input" type="text" maxlength="300"
          placeholder="Enter to chat…" autocomplete="off" />
      </div>
    `;
    this.objectiveEl = container.querySelector('#objective') as HTMLDivElement;
    this.trialEl = container.querySelector('#trial') as HTMLDivElement;
    this.playersEl = container.querySelector('#player-list') as HTMLDivElement;
    this.chatLogEl = container.querySelector('#chat-log') as HTMLDivElement;
    this.chatInputEl = container.querySelector('#chat-input') as HTMLInputElement;
    this.promptEl = container.querySelector('#interact-prompt') as HTMLDivElement;
    this.statusEl = container.querySelector('#chat-status') as HTMLDivElement;

    this.chatInputEl.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.code === 'Enter') {
        const text = this.chatInputEl.value.trim();
        if (text) this.callbacks.onSendChat(text);
        this.chatInputEl.value = '';
        this.closeChat();
      } else if (event.code === 'Escape') {
        this.chatInputEl.value = '';
        this.closeChat();
      }
    });
    this.chatInputEl.addEventListener('click', () => this.openChat());
    this.setObjective(0, 0);
  }

  setStatus(connected: boolean): void {
    this.statusEl.textContent = connected
      ? 'Connected — Enter to chat'
      : 'Offline (single-player) — reconnecting; a free-tier server may be waking up';
    this.statusEl.classList.toggle('offline', !connected);
  }

  setObjective(collected: number, total: number): void {
    this.objectiveEl.textContent =
      total > 0 && collected >= total
        ? `Salvage complete — ${collected}/${total} retrieved`
        : `Salvage ${collected}/${total}`;
    this.objectiveEl.classList.toggle('complete', total > 0 && collected >= total);
  }

  setPlayers(players: readonly RemotePlayerState[], localId: number | null): void {
    this.playersEl.innerHTML =
      '<div class="player-list-title">Drones</div>' +
      players
        .map(
          (player) =>
            `<div class="player-row"><span class="player-dot" style="background:${colorCss(player.color)}"></span>` +
            `${escapeHtml(player.name)}${player.id === localId ? ' (you)' : ''}</div>`,
        )
        .join('');
  }

  addChat(from: string, color: number, text: string, system: boolean): void {
    const row = document.createElement('div');
    row.className = system ? 'chat-row system' : 'chat-row';
    row.innerHTML = system
      ? escapeHtml(text)
      : `<span style="color:${colorCss(color)}">${escapeHtml(from)}</span> ${escapeHtml(text)}`;
    this.chatLogEl.appendChild(row);
    while (this.chatLogEl.children.length > 40) {
      this.chatLogEl.firstChild?.remove();
    }
    this.chatLogEl.scrollTop = this.chatLogEl.scrollHeight;
  }

  setSpawn(name: string | null): void {
    const el = document.querySelector('#spawn-status');
    if (el) el.textContent = name ? `Spawn: ${name}` : 'Spawn: Cargo Bay (default)';
  }

  setPrompt(text: string | null): void {
    if (text) {
      this.promptEl.textContent = text;
      this.promptEl.classList.remove('hidden');
    } else {
      this.promptEl.classList.add('hidden');
    }
  }

  openChat(): void {
    if (this.chatOpen) return;
    this.chatOpen = true;
    this.chatInputEl.focus();
    this.callbacks.onChatOpenChange(true);
  }

  closeChat(): void {
    if (!this.chatOpen) return;
    this.chatOpen = false;
    this.chatInputEl.blur();
    this.callbacks.onChatOpenChange(false);
  }

  setTrial(text: string): void {
    if (this.trialEl.textContent !== text) this.trialEl.textContent = text;
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}