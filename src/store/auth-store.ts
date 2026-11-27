import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { AppError } from '@/lib/errors';
import { queryClient } from '@/lib/query-client';

export type AgentUser = {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  role?: string;
  agentId?: string;
  agentCode?: string;
};

export function getSessionRole(user: AgentUser | null) {
  if (user?.role === 'admin') return 'admin';
  if (typeof user?.agentId === 'string' && user.agentId && (user.role === 'agent' || user.role === undefined)) return 'agent';
  return null;
}

type AuthState = {
  isHydrated: boolean;
  accessToken: string | null;
  user: AgentUser | null;
  sessionVersion: number;
  hydrate: () => Promise<void>;
  signIn: (token: string, user: AgentUser) => Promise<void>;
  signOut: () => Promise<void>;
};

type PersistedSession = { accessToken: string; user: AgentUser };

const SESSION_KEY = 'kezza_agent_session';
const LEGACY_TOKEN_KEY = 'kezza_agent_access_token';
const LEGACY_USER_KEY = 'kezza_agent_user';
let pendingStorage = Promise.resolve();

function serializeStorage(operation: () => Promise<void>) {
  const write = pendingStorage.then(operation);
  pendingStorage = write.catch(() => {});
  return write;
}

async function getItem(key: string) {
  if (Platform.OS === 'web') return localStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}

async function setItem(key: string, value: string) {
  if (Platform.OS === 'web') localStorage.setItem(key, value);
  else await SecureStore.setItemAsync(key, value);
}

async function removeItem(key: string) {
  if (Platform.OS === 'web') localStorage.removeItem(key);
  else await SecureStore.deleteItemAsync(key);
}

function isSession(value: unknown): value is PersistedSession {
  if (typeof value !== 'object' || value === null) return false;
  const { accessToken, user } = value as Partial<PersistedSession>;
  return !!(
    typeof accessToken === 'string' && accessToken.trim() &&
    user && typeof user.id === 'string' && user.id && typeof user.fullName === 'string' &&
    typeof user.phone === 'string' && getSessionRole(user)
  );
}

async function readSession() {
  const stored = await getItem(SESSION_KEY);
  if (stored !== null) {
    const value: unknown = JSON.parse(stored);
    return isSession(value) ? value : null;
  }

  const [accessToken, user] = await Promise.all([getItem(LEGACY_TOKEN_KEY), getItem(LEGACY_USER_KEY)]);
  const legacy = { accessToken, user: user ? JSON.parse(user) : null };
  return isSession(legacy) ? legacy : null;
}

async function writeSession(session: PersistedSession | null) {
  await setItem(SESSION_KEY, JSON.stringify(session));
  await Promise.allSettled([removeItem(LEGACY_TOKEN_KEY), removeItem(LEGACY_USER_KEY)]);
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isHydrated: false,
  accessToken: null,
  user: null,
  sessionVersion: 0,
  hydrate: async () => {
    const version = get().sessionVersion;
    try {
      const session = await readSession();
      if (session && get().sessionVersion === version) set(session);
    } catch {
      // Treat inaccessible or invalid saved data as a signed-out session.
    } finally {
      set({ isHydrated: true });
    }
  },
  signIn: async (accessToken, user) => {
    const session = { accessToken, user };
    if (!isSession(session)) throw new AppError('This account cannot sign in to Kezza Agent.');
    const version = get().sessionVersion + 1;
    set({ sessionVersion: version });
    try {
      await serializeStorage(() => writeSession(session));
    } catch {
      throw new AppError('Could not save your sign-in on this device. Check device storage and try again.');
    }
    if (get().sessionVersion === version) {
      queryClient.clear();
      set({ ...session, isHydrated: true });
    }
  },
  signOut: async () => {
    set((state) => ({ accessToken: null, user: null, sessionVersion: state.sessionVersion + 1 }));
    queryClient.clear();
    await serializeStorage(async () => {
      try {
        await writeSession(null);
      } catch {
        await Promise.allSettled([removeItem(SESSION_KEY), removeItem(LEGACY_TOKEN_KEY), removeItem(LEGACY_USER_KEY)]);
      }
    });
  },
}));
