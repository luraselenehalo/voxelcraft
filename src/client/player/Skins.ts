// Preset player skins. Palette-based (per-part colours) rather than 64×64
// texture atlases — distinct characters with far less complexity, and reusable
// for the menu preview, the first-person hand, and future multiplayer avatars.

export interface SkinPreset {
  id: string;
  name: string;
  skin: number; // face / hands
  hair: number;
  shirt: number;
  pants: number;
  shoes: number;
}

export const SKINS: SkinPreset[] = [
  { id: 'classic', name: 'Classic', skin: 0xe8b48f, hair: 0x4a3322, shirt: 0x2c9b8f, pants: 0x3a4a8c, shoes: 0x40342a },
  { id: 'miner', name: 'Miner', skin: 0xd9a06a, hair: 0x202020, shirt: 0x8a5a2a, pants: 0x39414f, shoes: 0x2a2a2a },
  { id: 'knight', name: 'Knight', skin: 0xc9b8a0, hair: 0x8a9098, shirt: 0x9aa0aa, pants: 0x6a6e76, shoes: 0x3a3a3a },
  { id: 'rosie', name: 'Rosie', skin: 0xf0c7a0, hair: 0x7a2f5a, shirt: 0xd96aa0, pants: 0x5a3a6a, shoes: 0x402a40 },
  { id: 'ranger', name: 'Ranger', skin: 0xd8a878, hair: 0x3a2a1a, shirt: 0x4a7a3a, pants: 0x3a5a2a, shoes: 0x24331a },
];

export function getSkin(id: string): SkinPreset {
  return SKINS.find((s) => s.id === id) ?? SKINS[0]!;
}
