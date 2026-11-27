import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Geofence } from './types';

const GEOFENCE_KEY = 'couplelocation.geofences';

export async function loadGeofences(): Promise<Geofence[]> {
  try {
    const raw = await AsyncStorage.getItem(GEOFENCE_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? (list as Geofence[]) : [];
  } catch {
    return [];
  }
}

export async function saveGeofences(list: Geofence[]): Promise<void> {
  await AsyncStorage.setItem(GEOFENCE_KEY, JSON.stringify(list));
}

export async function addGeofence(fence: Geofence): Promise<Geofence[]> {
  const list = await loadGeofences();
  const next = [...list.filter((f) => f.id !== fence.id), fence];
  await saveGeofences(next);
  return next;
}

export async function removeGeofence(id: string): Promise<Geofence[]> {
  const list = await loadGeofences();
  const next = list.filter((f) => f.id !== id);
  await saveGeofences(next);
  return next;
}
