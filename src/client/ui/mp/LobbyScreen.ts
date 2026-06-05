// Lobby waiting room shown to students after they join (M1). Lists everyone in
// the room and waits for the host to start.
import type { LobbyPlayer } from '../../../shared/protocol';

export interface LobbyCallbacks {
  onLeave: () => void;
}

export class LobbyScreen {
  private readonly root: HTMLDivElement;
  private readonly codeEl: HTMLSpanElement;
  private readonly list: HTMLDivElement;
  private readonly status: HTMLDivElement;

  constructor(parent: HTMLElement, cb: LobbyCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'screen mp-screen hidden';

    const panel = document.createElement('div');
    panel.className = 'panel';

    const title = document.createElement('h2');
    title.className = 'menu-title small';
    title.textContent = 'Lobby';
    panel.appendChild(title);

    const codeLine = document.createElement('div');
    codeLine.className = 'mp-codeline';
    codeLine.append(document.createTextNode('Room '));
    this.codeEl = document.createElement('span');
    this.codeEl.className = 'mp-code';
    codeLine.appendChild(this.codeEl);
    panel.appendChild(codeLine);

    this.list = document.createElement('div');
    this.list.className = 'mp-playerlist';
    panel.appendChild(this.list);

    this.status = document.createElement('div');
    this.status.className = 'mp-status';
    this.status.textContent = 'Waiting for the host to start…';
    panel.appendChild(this.status);

    const leave = document.createElement('button');
    leave.className = 'menu-btn';
    leave.textContent = 'Leave';
    leave.addEventListener('click', cb.onLeave);
    panel.appendChild(leave);

    this.root.appendChild(panel);
    parent.appendChild(this.root);
  }

  setCode(code: string): void {
    this.codeEl.textContent = code;
  }

  setPlayers(players: LobbyPlayer[], myId: string): void {
    this.list.replaceChildren();
    for (const p of players) {
      const row = document.createElement('div');
      row.className = 'mp-player';
      if (p.id === myId) row.classList.add('me');
      const name = document.createElement('span');
      name.textContent = p.name + (p.id === myId ? ' (you)' : '');
      row.appendChild(name);
      if (p.role === 'host') {
        const badge = document.createElement('span');
        badge.className = 'mp-badge host';
        badge.textContent = 'HOST';
        row.appendChild(badge);
      }
      this.list.appendChild(row);
    }
    if (this.status.textContent?.startsWith('Waiting')) {
      this.status.textContent = `Waiting for the host to start…  (${players.length} in room)`;
    }
  }

  setDisconnected(down: boolean): void {
    this.status.textContent = down ? 'Connection lost — reconnecting…' : 'Waiting for the host to start…';
  }

  setStarting(): void {
    this.status.textContent = 'Game starting!';
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
