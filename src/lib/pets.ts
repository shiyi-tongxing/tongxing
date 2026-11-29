/**
 * 宠物养成——情侣云端共享（增强版）。
 * 可自定义名字、养多只、24 种动物（含花枝鼠）、稀有度、等级/经验/金币、
 * 成长日记、随机事件、连续照顾签到、装扮。一方操作另一方实时可见。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getCouplePets, saveCouplePets, subscribeCoupleExtras } from './supabase';

const KEY = 'tongxing.pets.v1';

export type Rarity = 'common' | 'rare' | 'epic' | 'legend';

/** 动物图鉴：emoji / 名称 / 稀有度 / 领养价 */
export const SPECIES: { key: string; emoji: string; label: string; rarity: Rarity; cost: number }[] = [
  { key: 'dog',      emoji: '🐶', label: '小狗',   rarity: 'common', cost: 0 },
  { key: 'cat',      emoji: '🐱', label: '小猫',   rarity: 'common', cost: 0 },
  { key: 'rabbit',   emoji: '🐰', label: '兔子',   rarity: 'common', cost: 0 },
  { key: 'hamster',  emoji: '🐹', label: '仓鼠',   rarity: 'common', cost: 0 },
  { key: 'rat',      emoji: '🐀', label: '花枝鼠', rarity: 'rare',   cost: 30 },
  { key: 'mouse',    emoji: '🐭', label: '小老鼠', rarity: 'common', cost: 0 },
  { key: 'bear',     emoji: '🐻', label: '小熊',   rarity: 'rare',   cost: 30 },
  { key: 'panda',    emoji: '🐼', label: '熊猫',   rarity: 'epic',   cost: 80 },
  { key: 'fox',      emoji: '🦊', label: '狐狸',   rarity: 'rare',   cost: 30 },
  { key: 'tiger',    emoji: '🐯', label: '老虎',   rarity: 'epic',   cost: 80 },
  { key: 'lion',     emoji: '🦁', label: '狮子',   rarity: 'epic',   cost: 80 },
  { key: 'koala',    emoji: '🐨', label: '考拉',   rarity: 'rare',   cost: 30 },
  { key: 'pig',      emoji: '🐷', label: '小猪',   rarity: 'common', cost: 0 },
  { key: 'cow',      emoji: '🐮', label: '奶牛',   rarity: 'common', cost: 0 },
  { key: 'frog',     emoji: '🐸', label: '青蛙',   rarity: 'common', cost: 0 },
  { key: 'monkey',   emoji: '🐵', label: '猴子',   rarity: 'rare',   cost: 30 },
  { key: 'horse',    emoji: '🐴', label: '小马',   rarity: 'rare',   cost: 30 },
  { key: 'unicorn',  emoji: '🦄', label: '独角兽', rarity: 'legend', cost: 150 },
  { key: 'dragon',   emoji: '🐲', label: '小恐龙', rarity: 'legend', cost: 150 },
  { key: 'penguin',  emoji: '🐧', label: '企鹅',   rarity: 'rare',   cost: 30 },
  { key: 'chicken',  emoji: '🐔', label: '小鸡',   rarity: 'common', cost: 0 },
  { key: 'owl',      emoji: '🦉', label: '猫头鹰', rarity: 'rare',   cost: 30 },
  { key: 'turtle',   emoji: '🐢', label: '乌龟',   rarity: 'rare',   cost: 30 },
  { key: 'dolphin',  emoji: '🐬', label: '海豚',   rarity: 'epic',   cost: 80 },
  { key: 'whale',    emoji: '🐳', label: '鲸鱼',   rarity: 'legend', cost: 150 },
  { key: 'octopus',  emoji: '🐙', label: '章鱼',   rarity: 'rare',   cost: 30 },
];

export const RARITY_META: Record<Rarity, { label: string; color: string }> = {
  common: { label: '普通', color: '#9E9E9E' },
  rare: { label: '稀有', color: '#5B8DEF' },
  epic: { label: '史诗', color: '#9C6ADE' },
  legend: { label: '传说', color: '#FF9F43' },
};

export interface PetStats {
  hunger: number;
  happy: number;
  clean: number;
  energy: number;
}
export interface DiaryEntry {
  id: string;
  text: string;
  at: string;   // YYYY-MM-DD HH:mm
  icon: string;
}
export interface Pet {
  id: string;
  name: string;
  species: string;
  stats: PetStats;
  level: number;
  exp: number;
  coins: number;          // 宠物自身金币
  outfit: string;         // 装扮 emoji，'' 为无
  diary: DiaryEntry[];
  adoptedAt: string;
  lastCareDate: string;   // 上次照顾日期，用于连续签到
  careStreak: number;     // 连续照顾天数
}
export interface PetsStore {
  pets: Pet[];
  wallet: number;         // 共同金币池
}

export type Action = 'feed' | 'play' | 'bath' | 'sleep';

/** 互动配置：经验、属性变化、日记文案、可能的额外金币 */
const ACTION_META: Record<Action, { emoji: string; label: string; exp: number; diary: string }> = {
  feed:  { emoji: '🍖', label: '喂食', exp: 8,  diary: '吃饱啦，好满足～' },
  play:  { emoji: '🎾', label: '玩耍', exp: 12, diary: '玩得好开心！' },
  bath:  { emoji: '🛁', label: '洗澡', exp: 10, diary: '洗得香香的～' },
  sleep: { emoji: '😴', label: '睡觉', exp: 6,  diary: '睡了个好觉，精神满满' },
};

function uid(): string {
  return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}
function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}
function speciesInfo(key: unknown) {
  return SPECIES.some((s) => s.key === key) ? key as string : 'dog';
}
function stat(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n) : 60;
}
function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function nowStr(): string {
  const d = new Date();
  return `${todayStr()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  if (!ay || !by) return 999;
  return Math.round((new Date(by, bm - 1, bd).getTime() - new Date(ay, am - 1, ad).getTime()) / 86400000);
}

function sanitizeDiary(x: unknown): DiaryEntry[] {
  if (!Array.isArray(x)) return [];
  return x.slice(-30).filter((e): e is DiaryEntry => !!e && typeof e === 'object'
    && typeof (e as any).text === 'string').map((e: any) => ({
    id: typeof e.id === 'string' ? e.id : uid(),
    text: String(e.text),
    at: typeof e.at === 'string' ? e.at : '',
    icon: typeof e.icon === 'string' ? e.icon : '✨',
  }));
}

function sanitizePet(x: unknown): Pet | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const st = (o.stats && typeof o.stats === 'object') ? o.stats as Record<string, unknown> : {};
  const level = Number(o.level);
  const exp = Number(o.exp);
  return {
    id: typeof o.id === 'string' && o.id ? o.id : uid(),
    name: typeof o.name === 'string' && o.name ? o.name : '小可爱',
    species: speciesInfo(o.species),
    stats: { hunger: stat(st.hunger), happy: stat(st.happy), clean: stat(st.clean), energy: stat(st.energy) },
    level: Number.isFinite(level) && level > 0 ? Math.floor(level) : 1,
    exp: Number.isFinite(exp) && exp >= 0 ? Math.floor(exp) : 0,
    coins: Number.isFinite(Number(o.coins)) && Number(o.coins) >= 0 ? Math.floor(Number(o.coins)) : 0,
    outfit: typeof o.outfit === 'string' ? o.outfit : '',
    diary: sanitizeDiary(o.diary),
    adoptedAt: typeof o.adoptedAt === 'string' ? o.adoptedAt : '',
    lastCareDate: typeof o.lastCareDate === 'string' ? o.lastCareDate : '',
    careStreak: Number.isFinite(Number(o.careStreak)) && Number(o.careStreak) >= 0 ? Math.floor(Number(o.careStreak)) : 0,
  };
}

function sanitize(x: unknown): PetsStore {
  const o = (x && typeof x === 'object') ? x as Record<string, unknown> : x;
  // 兼容旧版：直接是数组
  const arr = Array.isArray(x) ? x : (o && Array.isArray((o as any).pets) ? (o as any).pets : []);
  const pets: Pet[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const p = sanitizePet(raw);
    if (!p) continue;
    if (seen.has(p.id)) p.id = uid();
    seen.add(p.id);
    pets.push(p);
  }
  const walletRaw = Array.isArray(x) ? 0 : Number((o as any)?.wallet);
  return { pets, wallet: Number.isFinite(walletRaw) && walletRaw >= 0 ? Math.floor(walletRaw) : 60 };
}

export async function loadPets(): Promise<PetsStore> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : null);
  } catch {
    return { pets: [], wallet: 60 };
  }
}

export async function savePets(store: PetsStore): Promise<void> {
  const clean = sanitize(store);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  void saveCouplePets(clean.pets as unknown[], clean.wallet);
}

export function petEmoji(species: string): string {
  return SPECIES.find((s) => s.key === species)?.emoji ?? '🐶';
}
export function petLabel(species: string): string {
  return SPECIES.find((s) => s.key === species)?.label ?? '小狗';
}
export function petRarity(species: string): Rarity {
  return SPECIES.find((s) => s.key === species)?.rarity ?? 'common';
}
export function speciesCost(species: string): number {
  return SPECIES.find((s) => s.key === species)?.cost ?? 0;
}

/** 等级所需经验 */
export function expNeeded(level: number): number {
  return 30 + level * 20;
}

/** 根据属性生成宠物状态心情 */
export function petMood(p: Pet): string {
  if (p.stats.hunger < 30) return '饿得咕咕叫';
  if (p.stats.energy < 30) return '困得睁不开眼';
  if (p.stats.clean < 30) return '脏兮兮想洗澡';
  if (p.stats.happy >= 80 && p.stats.hunger >= 60) return '超级开心 ✨';
  if (p.stats.happy < 40) return '有点闷闷不乐';
  return '状态不错～';
}

export async function adoptPet(name: string, species: string): Promise<{ store: PetsStore; ok: boolean; msg: string }> {
  const store = await loadPets();
  const cost = speciesCost(species);
  if (store.wallet < cost) {
    return { store, ok: false, msg: `金币不够，领养${petLabel(species)}需要 ${cost} 金币（互动可赚金币）` };
  }
  const pet: Pet = {
    id: uid(),
    name: name.trim() || petLabel(species),
    species: speciesInfo(species),
    stats: { hunger: 60, happy: 60, clean: 60, energy: 60 },
    level: 1, exp: 0, coins: 0, outfit: '',
    diary: [{ id: uid(), text: '来到新家啦，要和你们一起生活～', at: nowStr(), icon: '🏠' }],
    adoptedAt: todayStr(),
    lastCareDate: todayStr(),
    careStreak: 1,
  };
  const next: PetsStore = { pets: [...store.pets, pet], wallet: store.wallet - cost };
  await savePets(next);
  return { store: next, ok: true, msg: cost > 0 ? `花费 ${cost} 金币领养了${pet.name}` : `成功领养${pet.name}` };
}

export async function releasePet(id: string): Promise<PetsStore> {
  const store = await loadPets();
  const pet = store.pets.find((p) => p.id === id);
  const refund = pet ? Math.floor(speciesCost(pet.species) / 2) : 0;
  const next: PetsStore = { pets: store.pets.filter((p) => p.id !== id), wallet: store.wallet + refund };
  await savePets(next);
  return next;
}

export async function renamePet(id: string, name: string): Promise<PetsStore> {
  const store = await loadPets();
  const next: PetsStore = { ...store, pets: store.pets.map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p)) };
  await savePets(next);
  return next;
}

export async function setOutfit(id: string, outfit: string): Promise<PetsStore> {
  const store = await loadPets();
  const next: PetsStore = { ...store, pets: store.pets.map((p) => (p.id === id ? { ...p, outfit } : p)) };
  await savePets(next);
  return next;
}

/** 互动：属性变化 + 经验/升级 + 金币 + 随机事件 + 连续签到 + 日记 */
export async function actOnPet(id: string, action: Action): Promise<{ store: PetsStore; reward: string }> {
  const store = await loadPets();
  const meta = ACTION_META[action];
  let reward = '';
  const pets = store.pets.map((p) => {
    if (p.id !== id) return p;
    const s = { ...p.stats };
    switch (action) {
      case 'feed':  s.hunger = clamp(s.hunger + 20); s.happy = clamp(s.happy + 5); break;
      case 'play':  s.happy = clamp(s.happy + 20); s.energy = clamp(s.energy - 10); s.hunger = clamp(s.hunger - 5); break;
      case 'bath':  s.clean = clamp(s.clean + 25); s.happy = clamp(s.happy + 3); break;
      case 'sleep': s.energy = clamp(s.energy + 25); break;
    }
    let exp = p.exp + meta.exp;
    let level = p.level;
    let levelUp = false;
    while (exp >= expNeeded(level)) { exp -= expNeeded(level); level++; levelUp = true; }

    // 随机小事件（约 25% 概率）
    let coinGain = 2;
    let eventText = meta.diary;
    const roll = Math.random();
    if (roll < 0.15) {
      const bonus = 5 + Math.floor(Math.random() * 10);
      coinGain += bonus;
      eventText = `${meta.diary} 还捡到了 ${bonus} 金币！`;
      reward = `捡到 ${bonus} 金币`;
    } else if (roll < 0.28) {
      coinGain += 3;
      eventText = `${meta.diary} 今天特别乖，额外奖励 3 金币`;
      reward = '额外奖励 3 金币';
    }

    // 连续照顾签到
    let careStreak = p.careStreak;
    if (p.lastCareDate !== todayStr()) {
      const gap = daysBetween(p.lastCareDate, todayStr());
      careStreak = gap === 1 ? careStreak + 1 : 1;
      if (careStreak > 0 && careStreak % 3 === 0) {
        coinGain += 10;
        eventText += ` 连续照顾 ${careStreak} 天，奖励 10 金币！`;
        reward = `连续照顾 ${careStreak} 天，+10 金币`;
      }
    }
    if (levelUp) reward = reward || `升到 ${level} 级啦！`;

    const diary: DiaryEntry[] = [
      ...p.diary,
      { id: uid(), text: eventText, at: nowStr(), icon: meta.emoji },
    ].slice(-30);

    return {
      ...p, stats: s, exp, level, coins: p.coins + coinGain,
      diary, careStreak, lastCareDate: todayStr(),
    };
  });
  const next: PetsStore = { pets, wallet: store.wallet + 2 };
  await savePets(next);
  return { store: next, reward: reward || '+' + meta.exp + ' 经验' };
}

export async function syncPetsFromCloud(): Promise<PetsStore | null> {
  const remote = await getCouplePets();
  if (!remote) return null;
  const clean = sanitize(remote);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  return clean;
}

export function subscribePets(onChange: (store: PetsStore) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'pets') return;
    void syncPetsFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}
