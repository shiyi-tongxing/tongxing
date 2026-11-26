import AsyncStorage from '@react-native-async-storage/async-storage';

const MY_ID_KEY = 'couplelocation.my_user_id';
const PARTNER_ID_KEY = 'couplelocation.partner_user_id';
const PARTNER_NAME_KEY = 'couplelocation.partner_name';
const PARTNER_EMOJI_KEY = 'couplelocation.partner_emoji';

export async function saveSession(myId: string, partnerId: string | null) {
  await AsyncStorage.setItem(MY_ID_KEY, myId);
  if (partnerId) await AsyncStorage.setItem(PARTNER_ID_KEY, partnerId);
  else await AsyncStorage.removeItem(PARTNER_ID_KEY);
}

export async function savePartnerMeta(name: string, emoji: string) {
  await AsyncStorage.setItem(PARTNER_NAME_KEY, name);
  await AsyncStorage.setItem(PARTNER_EMOJI_KEY, emoji);
}

export async function getPartnerId(): Promise<string | null> {
  return AsyncStorage.getItem(PARTNER_ID_KEY);
}

export async function getPartnerMeta(): Promise<{ name: string; emoji: string }> {
  const [name, emoji] = await Promise.all([
    AsyncStorage.getItem(PARTNER_NAME_KEY),
    AsyncStorage.getItem(PARTNER_EMOJI_KEY),
  ]);
  return { name: name ?? 'TA', emoji: emoji ?? '❤️' };
}

export async function clearPartnerSession(): Promise<void> {
  await Promise.all([
    AsyncStorage.removeItem(PARTNER_ID_KEY),
    AsyncStorage.removeItem(PARTNER_NAME_KEY),
    AsyncStorage.removeItem(PARTNER_EMOJI_KEY),
  ]);
}
