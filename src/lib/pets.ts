/**
 * 宠物养成——情侣云端共享。
 * 可自定义名字、养多只、多种动物；属性（饱腹/开心/干净/精力）双方共同照顾。
 * 一方操作（喂食/玩耍/洗澡/睡觉/改名/新增/删除），另一方实时可见。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCouplePets, saveCouplePets, subscribeCoupleExtras } from './supabase';

const KEY = 'tongxing.pets.v1';

/** 可选动物种类 */
export const SPECIES = [
  { key: 'dog', emoji: '🐶', label: '小狗' },
  { key: 'cat', emoji: '🐱', label: '小猫' },
  { key: 'rabbit', emoji: '🐰', label: '兔子' },
  { key: 'bear', emoji: '🐻', label: '小熊' },
  { key: 'panda', emoji: '🐼', label: '熊猫' },
  { key: 'fox', emoji: '🦊', label: '狐狸' },
  { key: 'tiger', emoji: '🐯', label: '老虎' },
  { key: 'koala', emoji: '🐨', label: '考拉' },
  { key: 'pig', emoji: '🐷', label: '小猪' },
  { key: 'frog', emoji: '🐸', label: '青蛙' },
  { key: 'unicorn', emoji: '🦄', label: '独角兽' },
  { key: 'dragon', emoji: '🐲', label: '小恐龙' },
];

export interface PetStats {
  hunger: number;   // 饱腹 0-100
  happy: number;    // 开心 0-100
  clean: number;    // 干净 0-100
  energy: number;   // 精力 0-100
}

export interface Pet {
  id: string;
  name: string;
  species: string;  // SPECIES 的 key
  stats: PetStats;
  adoptedAt: string; // YYYY-MM-DD
}

export type Action = 'feed' | 'play' | 'bath' | 'sleep';

function uid(): string {
  return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function speciesInfo(key: unknown): string {
  return SPECIES.some((s) => s.key === key) ? key as string : 'dog';
}

function sanitizePet(x: unknown): Pet | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const st = (o.stats && typeof o.stats === 'object') ? o.stats as Record<string, unknown> : {};
  const stat = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? clamp(n) : 60;
  };
  return {
    id: typeof o.id === 'string' && o.id ? o.id : uid(),
    name: typeof o.name === 'string' && o.name ? o.name : '小可爱',
    species: speciesInfo(o.species),
    stats: {
      hunger: stat(st.hunger),
      happy: stat(st.happy),
      clean: stat(st.clean),
      energy: stat(st.energy),
    },
    adoptedAt: typeof o.adoptedAt === 'string' ? o.adoptedAt : '',
  };
}

function sanitize(x: unknown): Pet[] {
  if (!Array.isArray(x)) return [];
  const seen = new Set<string>();
  const out: Pet[] = [];
  for (const raw of x) {
    const p = sanitizePet(raw);
    if (!p) continue;
    if (seen.has(p.id)) p.id = uid();
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

export function petEmoji(species: string): string {
  return SPECIES.find((s) => s.key === species)?.emoji ?? '🐶';
}

export function petLabel(species: string): string {
  return SPECIES.find((s) => s.key === species)?.label ?? '小狗';
}

export async function loadPets(): Promise<Pet[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : []);
  } catch {
    return [];
  }
}

export async function savePets(pets: Pet[]): Promise<void> {
  const clean = sanitize(pets);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  void saveCouplePets(clean as unknown[]);
}

export async function adoptPet(name: string, species: string): Promise<Pet[]> {
  const list = await loadPets();
  const pet: Pet = {
    id: uid(),
    name: name.trim() || '小可爱',
    species: speciesInfo(species),
    stats: { hunger: 60, happy: 60, clean: 60, energy: 60 },
    adoptedAt: new Date().toISOString().slice(0, 10),
  };
  const next = [...list, pet];
  await savePets(next);
  return next;
}

export async function removePet(id: string): Promise<Pet[]> {
  const next = (await loadPets()).filter((p) => p.id !== id);
  await savePets(next);
  return next;
}

export async function renamePet(id: string, name: string): Promise<Pet[]> {
  const next = (await loadPets()).map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p));
  await savePets(next);
  return next;
}

/** 互动：按动作调整属性 */
export async function actOnPet(id: string, action: Action): Promise<Pet[]> {
  const list = await loadPets();
  const next = list.map((p) => {
    if (p.id !== id) return p;
    const s = { ...p.stats };
    switch (action) {
      case 'feed':  s.hunger = clamp(s.hunger + 20); s.happy = clamp(s.happy + 5); break;
      case 'play':  s.happy = clamp(s.happy + 20); s.energy = clamp(s.energy - 10); s.hunger = clamp(s.hunger - 5); break;
      case 'bath':  s.clean = clamp(s.clean + 25); s.happy = clamp(s.happy + 3); break;
      case 'sleep': s.energy = clamp(s.energy + 25); break;
    }
    return { ...p, stats: s };
  });
  await savePets(next);
  return next;
}

export async function syncPetsFromCloud(): Promise<Pet[] | null> {
  const remote = await getCouplePets();
  if (!remote) return null;
  const clean = sanitize(remote.pets);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  return clean;
}

export function subscribePets(onChange: (pets: Pet[]) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'pets') return;
    void syncPetsFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}
