// Host (teacher) landing screen (M1): big room code, a QR + the LAN URLs students
// open, the live roster, and a Start button. Shown when the page is opened with
// ?host=1.
import QRCode from 'qrcode';
import type { LobbyPlayer } from '../../../shared/protocol';

export interface HostCallbacks {
  onStart: () => void;
}

export class HostLanding {
  private readonly root: HTMLDivElement;
  private readonly codeEl: HTMLDivElement;
  private readonly qrImg: HTMLImageElement;
  private readonly urlList: HTMLDivElement;
  private readonly list: HTMLDivElement;
  private readonly count: HTMLSpanElement;
  private readonly startBtn: HTMLButtonElement;

  constructor(parent: HTMLElement, cb: HostCallbacks) {
    this.root = document.createElement('div');
    this.root.className = 'screen mp-host hidden';

    const panel = document.createElement('div');
    panel.className = 'mp-host-panel';

    const left = document.createElement('div');
    left.className = 'mp-host-left';

    const h = document.createElement('div');
    h.className = 'mp-host-title';
    h.textContent = 'Join the game';
    left.appendChild(h);

    const codeCap = document.createElement('div');
    codeCap.className = 'mp-host-cap';
    codeCap.textContent = 'ROOM CODE';
    left.appendChild(codeCap);

    this.codeEl = document.createElement('div');
    this.codeEl.className = 'mp-host-code';
    this.codeEl.textContent = '----';
    left.appendChild(this.codeEl);

    this.urlList = document.createElement('div');
    this.urlList.className = 'mp-host-urls';
    left.appendChild(this.urlList);

    const right = document.createElement('div');
    right.className = 'mp-host-right';
    this.qrImg = document.createElement('img');
    this.qrImg.className = 'mp-qr';
    this.qrImg.alt = 'Join QR code';
    right.appendChild(this.qrImg);
    const qrCap = document.createElement('div');
    qrCap.className = 'mp-host-cap';
    qrCap.textContent = 'Scan to join';
    right.appendChild(qrCap);

    const top = document.createElement('div');
    top.className = 'mp-host-top';
    top.append(left, right);
    panel.appendChild(top);

    const rosterHead = document.createElement('div');
    rosterHead.className = 'mp-host-roster-head';
    rosterHead.append(document.createTextNode('Players  '));
    this.count = document.createElement('span');
    this.count.className = 'mp-code';
    this.count.textContent = '0';
    rosterHead.appendChild(this.count);
    panel.appendChild(rosterHead);

    this.list = document.createElement('div');
    this.list.className = 'mp-playerlist host';
    panel.appendChild(this.list);

    this.startBtn = document.createElement('button');
    this.startBtn.className = 'menu-btn big';
    this.startBtn.textContent = 'Start Game';
    this.startBtn.addEventListener('click', cb.onStart);
    panel.appendChild(this.startBtn);

    const hint = document.createElement('div');
    hint.className = 'mp-status';
    hint.textContent = 'Students: open the link or scan the QR, type the code, pick a name.';
    panel.appendChild(hint);

    const firewall = document.createElement('div');
    firewall.className = 'mp-firewall';
    firewall.innerHTML =
      '🛡️ <b>First run:</b> if Windows asks about the firewall, click <b>Allow access</b> ' +
      'and tick <b>Private networks</b> — otherwise students on the Wi-Fi can’t join.';
    panel.appendChild(firewall);

    this.root.appendChild(panel);
    parent.appendChild(this.root);
  }

  setInfo(code: string, urls: string[]): void {
    this.codeEl.textContent = code;
    this.urlList.replaceChildren();
    for (const u of urls) {
      const a = document.createElement('div');
      a.className = 'mp-host-url';
      a.textContent = u.replace(/\?.*$/, '');
      this.urlList.appendChild(a);
    }
    const target = urls[0] ?? `${location.origin}/?code=${code}`;
    void QRCode.toDataURL(target, { width: 320, margin: 1 })
      .then((data) => {
        this.qrImg.src = data;
      })
      .catch(() => {
        /* QR is a nice-to-have; the code/URL still work */
      });
  }

  setPlayers(players: LobbyPlayer[]): void {
    this.count.textContent = String(players.length);
    this.list.replaceChildren();
    for (const p of players) {
      const row = document.createElement('div');
      row.className = 'mp-player';
      const name = document.createElement('span');
      name.textContent = p.name;
      row.appendChild(name);
      if (p.role === 'host') {
        const badge = document.createElement('span');
        badge.className = 'mp-badge host';
        badge.textContent = 'HOST';
        row.appendChild(badge);
      }
      this.list.appendChild(row);
    }
  }

  setStarting(): void {
    this.startBtn.disabled = true;
    this.startBtn.textContent = 'Starting…';
  }

  show(): void {
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
  }
}
