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

/** The app a referral partner opens when the same account also holds a patient wallet. */
export type PartnerApp = 'agent' | 'patient';
export type SessionRole = AgentUser['role'] | 'choose';

/** The app a session opens. A referral partner who also holds a patient wallet chooses one first. */
export function getSessionRole(user: AgentUser | null, activeApp: PartnerApp | null = null): SessionRole | null {
  if (!user) return null;
  if (user.role === 'agent' && user.patientId) return activeApp ?? 'choose';
  return user.role;
}

export const sessionHome = {
  admin: '/admin', agent: '/(tabs)', patient: '/(patient)/patient', choose: '/choose-app', guest: '/(auth)/login',
} as const;

export function useSessionRole(): keyof typeof sessionHome {
  return useAuthStore((state) => getSessionRole(state.user, state.activeApp) ?? 'guest');
}

/** Where the signed-in session starts, for screens that navigate right after signing in. */
export function currentSessionHome() {
  const { user, activeApp } = useAuthStore.getState();
  return sessionHome[getSessionRole(user, activeApp) ?? 'guest'];
}

type AuthState = {
  isHydrated: boolean;
  /** The saved session could not be checked because Kezza did not answer. It is kept, and `hydrate` can run again. */
  restoreFailed: boolean;
  accessToken: string | null;
  user: AgentUser | null;
  activeApp: PartnerApp | null;
  sessionVersion: number;
  /** This device just deleted its account. The sign-in screen says so until the next sign-in. */
  accountDeleted: boolean;
  hydrate: () => Promise<void>;
  signIn: (accessToken: string | null, profile: AgentProfileResponse) => Promise<void>;
  chooseApp: (app: PartnerApp) => Promise<void>;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  clearSession: () => Promise<void>;
};

const SESSION_KEY = 'kezza_agent_bearer_v2';
const ACTIVE_APP_KEY = 'kezza_active_app_v1';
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

// The saved choice is `<user id>:<app>`, so it never carries over to another account on this device.
async function readActiveApp(user: AgentUser): Promise<PartnerApp | null> {
  if (user.role !== 'agent' || !user.patientId) return null;
  try {
    const value = usesBrowserSession ? localStorage.getItem(ACTIVE_APP_KEY) : await SecureStore.getItemAsync(ACTIVE_APP_KEY, STORAGE_OPTIONS);
    const [savedUser, app] = value?.split(':') ?? [];
    return savedUser === user.id && (app === 'agent' || app === 'patient') ? app : null;
  } catch {
    return null;
  }
}

function saveActiveApp(userId: string | null, app: PartnerApp | null) {
  return serializeStorage(async () => {
    if (usesBrowserSession) {
      if (userId && app) localStorage.setItem(ACTIVE_APP_KEY, `${userId}:${app}`);
      else localStorage.removeItem(ACTIVE_APP_KEY);
    } else if (userId && app) {
      await SecureStore.setItemAsync(ACTIVE_APP_KEY, `${userId}:${app}`, STORAGE_OPTIONS);
    } else {
      await SecureStore.deleteItemAsync(ACTIVE_APP_KEY, STORAGE_OPTIONS);
    }
  }).catch(() => {
    // The choice still applies to this session when device storage is unavailable.
  });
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
  restoreFailed: false,
  accessToken: null,
  user: null,
  activeApp: null,
  sessionVersion: 0,
  accountDeleted: false,
  hydrate: async () => {
    const { sessionVersion } = get();
    try {
      await removeLegacyCredentials().catch(() => {});
      const accessToken = usesBrowserSession ? null : await SecureStore.getItemAsync(SESSION_KEY, STORAGE_OPTIONS);
      if (!usesBrowserSession && !accessToken) {
        set({ isHydrated: true });
        return;
      }
      const user = await loadProfile(accessToken);
      const activeApp = user ? await readActiveApp(user) : null;
      if (user && get().sessionVersion === sessionVersion) set({ user, accessToken, activeApp });
    } catch (error) {
      if (isAxiosError(error) && (!error.response || error.response.status >= 500)) {
        set({ restoreFailed: true });
        return;
      }
      if (!usesBrowserSession && isAxiosError(error) && error.response?.status === 401) {
        await serializeStorage(async () => {
          if (get().sessionVersion === sessionVersion) await SecureStore.deleteItemAsync(SESSION_KEY, STORAGE_OPTIONS);
        }).catch(() => {});
      }
    }
    set({ isHydrated: true, restoreFailed: false });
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
      // A partner who also holds a patient wallet chooses the app again after each sign-in.
      set({ user, accessToken, activeApp: null, isHydrated: true, accountDeleted: false });
      await saveActiveApp(null, null);
    }
  },
  chooseApp: async (app) => {
    const { user } = get();
    if (!user) return;
    set({ activeApp: app });
    await saveActiveApp(user.id, app);
  },
  refreshProfile: async () => {
    const { sessionVersion, accessToken, user: current } = get();
    const user = await loadProfile(accessToken);
    if (!user || user.id !== current?.id) throw new AppError('Could not refresh your account. Sign in again.');
    if (get().sessionVersion === sessionVersion) set({ user });
  },
  signOut: async () => {
    const { sessionVersion, accessToken } = get();
    await apiTransport.post('/auth/logout', null, { headers: credentialHeaders(accessToken) });
    if (get().sessionVersion === sessionVersion) await get().clearSession();
  },
  deleteAccount: async () => {
    const { sessionVersion, accessToken } = get();
    await apiTransport.delete('/auth/me', { headers: credentialHeaders(accessToken) });
    set({ accountDeleted: true });
    if (get().sessionVersion === sessionVersion) await get().clearSession();
  },
  clearSession: async () => {
    set((state) => ({ accessToken: null, user: null, activeApp: null, sessionVersion: state.sessionVersion + 1 }));
    queryClient.clear();
    if (!usesBrowserSession) {
      // expo-secure-store 58 rejects on iOS when the keychain refuses the delete. The session is already
      // cleared here, and a leftover token is removed by `hydrate` after its next 401.
      await serializeStorage(() => SecureStore.deleteItemAsync(SESSION_KEY, STORAGE_OPTIONS)).catch(() => {});
    }
    await saveActiveApp(null, null);
  },
}));
