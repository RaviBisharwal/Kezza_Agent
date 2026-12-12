import { isAxiosError } from 'axios';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';
import type { AgentProfileResponse } from '@/features/auth/types';
import { apiTransport, usesBrowserSession } from '@/lib/api-transport';
import { AppError } from '@/lib/errors';
import { queryClient } from '@/lib/query-client';

export type AgentUser = {
  id: string;
  fullName: string;
  phone: string;
  email?: string;
  role: 'admin' | 'agent' | 'patient';
  agentId?: string;
  agentCode?: string;
  patientId?: string;
};

export function getSessionRole(user: AgentUser | null) {
  return user?.role ?? null;
}

export const sessionHome = {
  admin: '/admin', agent: '/(tabs)', patient: '/(patient)/patient', guest: '/(auth)/login',
} as const;

type AuthState = {
  isHydrated: boolean;
  accessToken: string | null;
  user: AgentUser | null;
  sessionVersion: number;
  hydrate: () => Promise<void>;
  signIn: (accessToken: string | null, profile: AgentProfileResponse) => Promise<void>;
  signOut: () => Promise<void>;
  clearSession: () => Promise<void>;
};

const SESSION_KEY = 'kezza_agent_bearer_v2';
const LEGACY_KEYS = ['kezza_agent_session', 'kezza_agent_access_token', 'kezza_agent_user'];
const STORAGE_OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let pendingStorage = Promise.resolve();

function serializeStorage(operation: () => Promise<void>) {
  const write = pendingStorage.then(operation);
  pendingStorage = write.catch(() => {});
  return write;
}

function toUser(profile: AgentProfileResponse): AgentUser | null {
  if (!profile?.id || typeof profile.full_name !== 'string' || typeof profile.phone_e164 !== 'string') return null;
  const isPatient = profile.role === 'patient' && Boolean(profile.patient_id);
  const isAgent = profile.role === 'agent' && Boolean(profile.agent_id);
  if (profile.role !== 'admin' && !isAgent && !isPatient) return null;
  return {
    id: profile.id,
    fullName: profile.full_name,
    phone: profile.phone_e164,
    email: profile.email ?? undefined,
    role: profile.role,
    agentId: profile.agent_id ?? undefined,
    agentCode: profile.agent_code ?? undefined,
    patientId: profile.patient_id ?? undefined,
  };
}

function credentialHeaders(accessToken: string | null) {
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : undefined;
}

async function loadProfile(accessToken: string | null) {
  const { data } = await apiTransport.get<AgentProfileResponse>('/auth/me', { headers: credentialHeaders(accessToken) });
  return toUser(data);
}

async function removeLegacyCredentials() {
  if (usesBrowserSession) {
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } else {
    await Promise.allSettled(LEGACY_KEYS.map((key) => SecureStore.deleteItemAsync(key)));
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isHydrated: false,
  accessToken: null,
  user: null,
  sessionVersion: 0,
  hydrate: async () => {
    const { sessionVersion } = get();
    try {
      await removeLegacyCredentials().catch(() => {});
      const accessToken = usesBrowserSession ? null : await SecureStore.getItemAsync(SESSION_KEY, STORAGE_OPTIONS);
      if (!usesBrowserSession && !accessToken) return;
      const user = await loadProfile(accessToken);
      if (user && get().sessionVersion === sessionVersion) set({ user, accessToken });
    } catch (error) {
      if (!usesBrowserSession && isAxiosError(error) && error.response?.status === 401) {
        await serializeStorage(async () => {
          if (get().sessionVersion === sessionVersion) await SecureStore.deleteItemAsync(SESSION_KEY, STORAGE_OPTIONS);
        }).catch(() => {});
      }
    } finally {
      set({ isHydrated: true });
    }
  },
  signIn: async (accessToken, profile) => {
    let user = toUser(profile);
    if (!user || (usesBrowserSession ? accessToken !== null : !accessToken)) {
      throw new AppError('This account cannot sign in to Kezza Agent.');
    }
    const version = get().sessionVersion + 1;
    set({ sessionVersion: version });
    if (usesBrowserSession) {
      const verifiedUser = await loadProfile(null);
      if (verifiedUser?.id !== user.id) throw new AppError('Could not verify the browser session. Sign in again.');
      user = verifiedUser;
    } else if (accessToken) {
      try {
        await serializeStorage(() => SecureStore.setItemAsync(SESSION_KEY, accessToken, STORAGE_OPTIONS));
      } catch {
        await apiTransport.post('/auth/logout', null, { headers: credentialHeaders(accessToken) }).catch(() => {});
        throw new AppError('Could not save your sign-in on this device. Check device storage and try again.');
      }
    }
    if (get().sessionVersion === version) {
      queryClient.clear();
      set({ user, accessToken, isHydrated: true });
    }
  },
  signOut: async () => {
    const { sessionVersion, accessToken } = get();
    await apiTransport.post('/auth/logout', null, { headers: credentialHeaders(accessToken) });
    if (get().sessionVersion === sessionVersion) await get().clearSession();
  },
  clearSession: async () => {
    set((state) => ({ accessToken: null, user: null, sessionVersion: state.sessionVersion + 1 }));
    queryClient.clear();
    if (!usesBrowserSession) {
      // expo-secure-store 58 rejects on iOS when the keychain refuses the delete. The session is already
      // cleared here, and a leftover token is removed by `hydrate` after its next 401.
      await serializeStorage(() => SecureStore.deleteItemAsync(SESSION_KEY, STORAGE_OPTIONS)).catch(() => {});
    }
  },
}));
