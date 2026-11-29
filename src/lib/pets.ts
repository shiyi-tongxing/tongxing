/**
 * 宠物养成——情侣云端共享（抖音桌宠风格）。
 * 会动的宠物 + 金币商店 + 分部位装饰穿戴。两人共享金币池、衣橱、宠物。
 * 一方操作另一方实时可见。数据全部塞进现有 pets jsonb 列，无需改 SQL。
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

/** ============ 装饰商店 ============ */
export type DecorSlot = 'hat' | 'face' | 'neck' | 'hand' | 'back' | 'effect';
export const DECOR_SLOTS: { key: DecorSlot; label: string; pos: string }[] = [
  { key: 'hat',    label: '帽子', pos: '头顶' },
  { key: 'face',   label: '脸部', pos: '眼睛' },
  { key: 'neck',   label: '脖子', pos: '脖子' },
  { key: 'hand',   label: '手持', pos: '爪子' },
  { key: 'back',   label: '背饰', pos: '背后' },
  { key: 'effect', label: '特效', pos: '环绕' },
];

export interface Decor {
  id: string;
  emoji: string;
  name: string;
  slot: DecorSlot;
  price: number;
  rarity: Rarity;
}
export const DECORS: Decor[] = [
  // 帽子
  { id: 'h_bow',    emoji: '🎀', name: '蝴蝶结',   slot: 'hat', price: 20,  rarity: 'common' },
  { id: 'h_cap',    emoji: '🧢', name: '鸭舌帽',   slot: 'hat', price: 25,  rarity: 'common' },
  { id: 'h_straw',  emoji: '👒', name: '草帽',     slot: 'hat', price: 25,  rarity: 'common' },
  { id: 'h_top',    emoji: '🎩', name: '礼帽',     slot: 'hat', price: 45,  rarity: 'rare' },
  { id: 'h_santa',  emoji: '🎅', name: '圣诞帽',   slot: 'hat', price: 45,  rarity: 'rare' },
  { id: 'h_grad',   emoji: '🎓', name: '学士帽',   slot: 'hat', price: 55,  rarity: 'rare' },
  { id: 'h_antler', emoji: '🦌', name: '鹿角',     slot: 'hat', price: 70,  rarity: 'epic' },
  { id: 'h_crown',  emoji: '👑', name: '王冠',     slot: 'hat', price: 120, rarity: 'legend' },
  // 脸部
  { id: 'f_glass',  emoji: '👓', name: '眼镜',     slot: 'face', price: 20,  rarity: 'common' },
  { id: 'f_sung',   emoji: '🕶️', name: '墨镜',    slot: 'face', price: 35,  rarity: 'rare' },
  { id: 'f_goggle', emoji: '🥽', name: '护目镜',   slot: 'face', price: 40,  rarity: 'rare' },
  { id: 'f_mask',   emoji: '😷', name: '口罩',     slot: 'face', price: 30,  rarity: 'common' },
  // 脖子
  { id: 'n_scarf',  emoji: '🧣', name: '围巾',     slot: 'neck', price: 30,  rarity: 'common' },
  { id: 'n_bow',    emoji: '🦋', name: '蝴蝶领结', slot: 'neck', price: 25,  rarity: 'common' },
  { id: 'n_beads',  emoji: '📿', name: '佛珠',     slot: 'neck', price: 45,  rarity: 'rare' },
  { id: 'n_medal',  emoji: '🏅', name: '奖牌',     slot: 'neck', price: 55,  rarity: 'rare' },
  { id: 'n_chain',  emoji: '⛓️', name: '金项链',  slot: 'neck', price: 60,  rarity: 'epic' },
  // 手持
  { id: 'a_lolly',  emoji: '🍭', name: '棒棒糖',   slot: 'hand', price: 15,  rarity: 'common' },
  { id: 'a_balloon',emoji: '🎈', name: '气球',     slot: 'hand', price: 20,  rarity: 'common' },
  { id: 'a_ice',    emoji: '🍦', name: '冰淇淋',   slot: 'hand', price: 20,  rarity: 'common' },
  { id: 'a_ball',   emoji: '⚽', name: '足球',     slot: 'hand', price: 25,  rarity: 'common' },
  { id: 'a_rose',   emoji: '🌹', name: '玫瑰花',   slot: 'hand', price: 35,  rarity: 'rare' },
  { id: 'a_wand',   emoji: '🪄', name: '魔法棒',   slot: 'hand', price: 80,  rarity: 'epic' },
  // 背饰
  { id: 'b_bag',    emoji: '🎒', name: '小书包',   slot: 'back', price: 30,  rarity: 'common' },
  { id: 'b_leaf',   emoji: '🍃', name: '叶子',     slot: 'back', price: 20,  rarity: 'common' },
  { id: 'b_wing',   emoji: '🪽', name: '翅膀',     slot: 'back', price: 90,  rarity: 'epic' },
  // 特效
  { id: 'e_star',   emoji: '✨', name: '星光',     slot: 'effect', price: 50,  rarity: 'rare' },
  { id: 'e_dizzy',  emoji: '💫', name: '眩晕',     slot: 'effect', price: 40,  rarity: 'rare' },
  { id: 'e_fire',   emoji: '🔥', name: '火焰',     slot: 'effect', price: 70,  rarity: 'epic' },
  { id: 'e_rainbow',emoji: '🌈', name: '彩虹',     slot: 'effect', price: 90,  rarity: 'epic' },
  { id: 'e_spark',  emoji: '🎇', name: '烟花',     slot: 'effect', price: 100, rarity: 'legend' },
];
export function decorById(id: string | undefined): Decor | null {
  if (!id) return null;
  return DECORS.find((d) => d.id === id) ?? null;
}

export interface PetStats { hunger: number; happy: number; clean: number; energy: number }
export interface DiaryEntry { id: string; text: string; at: string; icon: string }
export interface Pet {
  id: string;
  name: string;
  species: string;
  stats: PetStats;
  level: number;
  exp: number;
  coins: number;          // 该宠物累计赚取（统计用）
  outfit: string;         // 旧版单装饰 emoji（兼容）
  wear: Partial<Record<DecorSlot, string>>;  // 当前穿戴：部位 -> 装饰 id
  diary: DiaryEntry[];
  adoptedAt: string;
  lastCareDate: string;
  careStreak: number;
}
export interface PetsStore {
  pets: Pet[];
  wallet: number;         // 共同金币池
  owned: string[];        // 已购装饰 id（共享衣橱）
}

export type Action = 'feed' | 'play' | 'bath' | 'sleep';

const ACTION_META: Record<Action, { emoji: string; label: string; exp: number; diary: string }> = {
  feed:  { emoji: '🍖', label: '喂食', exp: 8,  diary: '吃饱啦，好满足～' },
  play:  { emoji: '🎾', label: '玩耍', exp: 12, diary: '玩得好开心！' },
  bath:  { emoji: '🛁', label: '洗澡', exp: 10, diary: '洗得香香的～' },
  sleep: { emoji: '😴', label: '睡觉', exp: 6,  diary: '睡了个好觉，精神满满' },
};

function uid(): string {
  return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}
function clamp(n: number): number { return Math.max(0, Math.min(100, Math.round(n))); }
function speciesInfo(key: unknown) { return SPECIES.some((s) => s.key === key) ? key as string : 'dog'; }
function stat(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? clamp(n) : 60; }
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

function sanitizeWear(x: unknown): Partial<Record<DecorSlot, string>> {
  const out: Partial<Record<DecorSlot, string>> = {};
  if (!x || typeof x !== 'object') return out;
  const o = x as Record<string, unknown>;
  for (const slot of DECOR_SLOTS) {
    const id = o[slot.key];
    if (typeof id === 'string' && decorById(id)?.slot === slot.key) out[slot.key] = id;
  }
  return out;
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
    wear: sanitizeWear(o.wear),
    diary: sanitizeDiary(o.diary),
    adoptedAt: typeof o.adoptedAt === 'string' ? o.adoptedAt : '',
    lastCareDate: typeof o.lastCareDate === 'string' ? o.lastCareDate : '',
    careStreak: Number.isFinite(Number(o.careStreak)) && Number(o.careStreak) >= 0 ? Math.floor(Number(o.careStreak)) : 0,
  };
}

/** 兼容三种形状：旧数组 / 新包裹对象 {pets,owned} / 云端行 {pets,wallet} */
function sanitize(input: unknown, walletOverride?: number): PetsStore {
  let petsRaw: unknown[] = [];
  let ownedRaw: unknown = [];
  let walletRaw: unknown = walletOverride;

  if (Array.isArray(input)) {
    petsRaw = input;
  } else if (input && typeof input === 'object') {
    const o = input as Record<string, unknown>;
    if (Array.isArray(o.pets)) {
      petsRaw = o.pets;
      ownedRaw = o.owned;
      if (walletRaw === undefined) walletRaw = o.wallet;
    }
  }

  const pets: Pet[] = [];
  const seen = new Set<string>();
  for (const raw of petsRaw) {
    const p = sanitizePet(raw);
    if (!p) continue;
    if (seen.has(p.id)) p.id = uid();
    seen.add(p.id);
    pets.push(p);
  }
  const owned = Array.isArray(ownedRaw)
    ? ownedRaw.filter((id): id is string => typeof id === 'string' && !!decorById(id))
    : [];
  const w = Number(walletRaw);
  return { pets, wallet: Number.isFinite(w) && w >= 0 ? Math.floor(w) : 60, owned };
}

export async function loadPets(): Promise<PetsStore> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    return sanitize(raw ? JSON.parse(raw) : null);
  } catch { return { pets: [], wallet: 60, owned: [] }; }
}

export async function savePets(store: PetsStore): Promise<void> {
  const clean = sanitize(store);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  // 整个 store 作为 jsonb 存进 pets 列；SQL 纯存取，不假设结构。
  void saveCouplePets({ pets: clean.pets, owned: clean.owned } as unknown as unknown[], clean.wallet);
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
export function expNeeded(level: number): number { return 30 + level * 20; }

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
    id: uid(), name: name.trim() || petLabel(species), species: speciesInfo(species),
    stats: { hunger: 60, happy: 60, clean: 60, energy: 60 },
    level: 1, exp: 0, coins: 0, outfit: '', wear: {},
    diary: [{ id: uid(), text: '来到新家啦，要和你们一起生活～', at: nowStr(), icon: '🏠' }],
    adoptedAt: todayStr(), lastCareDate: todayStr(), careStreak: 1,
  };
  const next: PetsStore = { pets: [...store.pets, pet], wallet: store.wallet - cost, owned: store.owned };
  await savePets(next);
  return { store: next, ok: true, msg: cost > 0 ? `花费 ${cost} 金币领养了${pet.name}` : `成功领养${pet.name}` };
}

export async function releasePet(id: string): Promise<PetsStore> {
  const store = await loadPets();
  const pet = store.pets.find((p) => p.id === id);
  const refund = pet ? Math.floor(speciesCost(pet.species) / 2) : 0;
  const next: PetsStore = { pets: store.pets.filter((p) => p.id !== id), wallet: store.wallet + refund, owned: store.owned };
  await savePets(next);
  return next;
}

export async function renamePet(id: string, name: string): Promise<PetsStore> {
  const store = await loadPets();
  const next: PetsStore = { ...store, pets: store.pets.map((p) => (p.id === id ? { ...p, name: name.trim() || p.name } : p)) };
  await savePets(next);
  return next;
}

/** 兼容旧接口：按 emoji 设置头顶装饰（无对应商品则忽略） */
export async function setOutfit(id: string, outfit: string): Promise<PetsStore> {
  const store = await loadPets();
  const next: PetsStore = { ...store, pets: store.pets.map((p) => (p.id === id ? { ...p, outfit } : p)) };
  await savePets(next);
  return next;
}

/** 购买装饰（扣共享金币池，加入共享衣橱） */
export async function buyDecor(decorId: string): Promise<{ store: PetsStore; ok: boolean; msg: string }> {
  const store = await loadPets();
  const d = decorById(decorId);
  if (!d) return { store, ok: false, msg: '装饰不存在' };
  if (store.owned.includes(decorId)) return { store, ok: false, msg: '衣橱里已经有了' };
  if (store.wallet < d.price) return { store, ok: false, msg: `金币不够，还差 ${d.price - store.wallet} 金币` };
  const next: PetsStore = { ...store, wallet: store.wallet - d.price, owned: [...store.owned, decorId] };
  await savePets(next);
  return { store: next, ok: true, msg: `买下了「${d.name}」，去给宠物穿上吧！` };
}

/** 穿戴：同一部位新的覆盖旧的 */
export async function equipDecor(petId: string, decorId: string): Promise<{ store: PetsStore; ok: boolean; msg: string }> {
  const store = await loadPets();
  const pet = store.pets.find((p) => p.id === petId);
  const d = decorById(decorId);
  if (!pet || !d) return { store, ok: false, msg: '宠物或装饰不存在' };
  if (!store.owned.includes(decorId)) return { store, ok: false, msg: '还没买这个装饰' };
  const next: PetsStore = {
    ...store,
    pets: store.pets.map((p) => (p.id === petId ? { ...p, wear: { ...p.wear, [d.slot]: decorId } } : p)),
  };
  await savePets(next);
  return { store: next, ok: true, msg: `给${pet.name}戴上了${d.name}` };
}

/** 脱下某部位装饰 */
export async function unequipDecor(petId: string, slot: DecorSlot): Promise<PetsStore> {
  const store = await loadPets();
  const next: PetsStore = {
    ...store,
    pets: store.pets.map((p) => {
      if (p.id !== petId) return p;
      const wear = { ...p.wear };
      delete wear[slot];
      return { ...p, wear };
    }),
  };
  await savePets(next);
  return next;
}

/** 互动：属性变化 + 经验/升级 + 金币(进共享池) + 随机事件 + 连续签到 + 日记 */
export async function actOnPet(id: string, action: Action): Promise<{ store: PetsStore; reward: string }> {
  const store = await loadPets();
  const meta = ACTION_META[action];
  let reward = '';
  let walletGain = 2;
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
    walletGain += coinGain;
    if (levelUp) reward = reward || `升到 ${level} 级啦！`;

    const diary: DiaryEntry[] = [
      ...p.diary,
      { id: uid(), text: eventText, at: nowStr(), icon: meta.emoji },
    ].slice(-30);

    return { ...p, stats: s, exp, level, coins: p.coins + coinGain, diary, careStreak, lastCareDate: todayStr() };
  });
  const next: PetsStore = { ...store, pets, wallet: store.wallet + walletGain, owned: store.owned };
  await savePets(next);
  if (!reward) reward = `+${meta.exp} 经验 · +${walletGain} 金币`;
  return { store: next, reward };
}

export async function syncPetsFromCloud(): Promise<PetsStore | null> {
  const remote = await getCouplePets();
  if (!remote) return null;
  // remote.pets 现在是 {pets,owned} 包裹对象；wallet 是独立列。
  const clean = sanitize(remote.pets, remote.wallet);
  await AsyncStorage.setItem(KEY, JSON.stringify(clean));
  return clean;
}

export function subscribePets(onChange: (store: PetsStore) => void): () => void {
  return subscribeCoupleExtras((table) => {
    if (table !== 'pets') return;
    void syncPetsFromCloud().then((d) => { if (d) onChange(d); }).catch(() => {});
  });
}
