import * as THREE from 'three';
import { SKINS } from '../player/Skins';
import { buildPlayerModel, buildTexturedPlayerModel, skinTextureFromDataURL } from '../player/PlayerModel';

const W = 260;
const H = 340;

export interface SkinCallbacks {
  onSelectPreset: (id: string) => void;
  onUpload: (dataURL: string) => void;
  onSlim: (slim: boolean) => void;
}

/** Preset skin picker + Minecraft 64×64 upload, with a live rotating 3D preview. */
export class SkinScreen {
  private readonly root: HTMLDivElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly pivot = new THREE.Group();
  private model: THREE.Group | null = null;
  private readonly buttons = new Map<string, HTMLButtonElement>();
  private customTex: THREE.Texture | null = null;
  private raf = 0;
  private rot = 0;
  private currentId: string;
  private slim: boolean;
  private modelToggle!: HTMLButtonElement;

  constructor(
    parent: HTMLElement,
    currentSkinId: string,
    customSkin: string | undefined,
    slim: boolean,
    private readonly cb: SkinCallbacks,
    onBack: () => void,
  ) {
    this.currentId = currentSkinId;
    this.slim = slim;
    if (customSkin) this.customTex = skinTextureFromDataURL(customSkin);

    this.root = document.createElement('div');
    this.root.id = 'skinscreen';
    this.root.className = 'screen hidden';

    const win = document.createElement('div');
    win.className = 'panel skin-panel';
    const title = document.createElement('h2');
    title.className = 'menu-title small';
    title.textContent = 'Choose Your Skin';
    win.appendChild(title);

    const body = document.createElement('div');
    body.className = 'skin-body';

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(W, H);
    this.renderer.domElement.className = 'skin-preview';
    body.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(40, W / H, 0.1, 100);
    this.camera.position.set(0, 1.05, 3.4);
    this.camera.lookAt(0, 1.0, 0);
    this.scene.add(this.pivot);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x556070, 1.2));
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(0.6, 1, 0.8);
    this.scene.add(dir);

    const list = document.createElement('div');
    list.className = 'skin-list';
    for (const s of SKINS) {
      const b = document.createElement('button');
      b.className = 'menu-btn small';
      b.textContent = s.name;
      b.addEventListener('click', () => this.selectPreset(s.id));
      this.buttons.set(s.id, b);
      list.appendChild(b);
    }

    // upload control
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/png,image/*';
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', () => this.handleFile(fileInput.files));
    const uploadBtn = document.createElement('button');
    uploadBtn.className = 'menu-btn small upload';
    uploadBtn.textContent = '⤓ Upload Skin';
    uploadBtn.addEventListener('click', () => fileInput.click());
    this.buttons.set('custom', uploadBtn);
    list.appendChild(uploadBtn);
    list.appendChild(fileInput);

    // Classic (4px arms) / Slim (3px arms) model toggle
    this.modelToggle = document.createElement('button');
    this.modelToggle.className = 'menu-btn small';
    this.modelToggle.addEventListener('click', () => {
      this.slim = !this.slim;
      this.updateModelToggle();
      this.setModel(this.currentId);
      this.cb.onSlim(this.slim);
    });
    list.appendChild(this.modelToggle);

    body.appendChild(list);
    win.appendChild(body);

    const note = document.createElement('div');
    note.className = 'inv-hint';
    note.textContent = 'Upload a 64×64 Minecraft skin PNG';
    win.appendChild(note);

    const back = document.createElement('button');
    back.className = 'menu-btn';
    back.textContent = 'Done';
    back.addEventListener('click', onBack);
    win.appendChild(back);

    this.root.appendChild(win);
    parent.appendChild(this.root);

    this.updateModelToggle();
    this.setModel(currentSkinId);
  }

  private updateModelToggle(): void {
    this.modelToggle.textContent = this.slim ? 'Model: Slim ♀' : 'Model: Classic ♂';
  }

  private setModel(id: string): void {
    if (this.model) {
      this.pivot.remove(this.model);
      this.disposeModel(this.model);
    }
    if (id === 'custom' && this.customTex) {
      this.model = buildTexturedPlayerModel(this.customTex, this.slim);
    } else {
      this.model = buildPlayerModel(id);
    }
    this.pivot.add(this.model);
    this.buttons.forEach((b, key) => b.classList.toggle('active', key === id));
  }

  private disposeModel(group: THREE.Group): void {
    group.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }

  private selectPreset(id: string): void {
    this.currentId = id;
    this.setModel(id);
    this.cb.onSelectPreset(id);
  }

  private handleFile(files: FileList | null): void {
    const file = files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataURL = reader.result as string;
      this.customTex = skinTextureFromDataURL(dataURL);
      this.currentId = 'custom';
      this.setModel('custom');
      this.cb.onUpload(dataURL);
    };
    reader.readAsDataURL(file);
  }

  private readonly loop = (): void => {
    this.rot += 0.012;
    this.pivot.rotation.y = this.rot;
    this.renderer.render(this.scene, this.camera);
    this.raf = requestAnimationFrame(this.loop);
  };

  show(): void {
    this.root.classList.remove('hidden');
    this.setModel(this.currentId);
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  }

  hide(): void {
    this.root.classList.add('hidden');
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }
}
