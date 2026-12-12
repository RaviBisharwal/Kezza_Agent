import { isAxiosError } from 'axios';
import { apiTransport } from '@/lib/api-transport';
import { useAuthStore } from '@/store/auth-store';

const publicAuthRequests = new Set(['/auth/admin/login', '/auth/otp/request', '/auth/otp/verify', '/auth/register']);
const requestSessions = new WeakMap<object, number>();

export const api = apiTransport;

api.interceptors.request.use((config) => {
  const { accessToken, user, sessionVersion } = useAuthStore.getState();
  if (user && !publicAuthRequests.has(config.url ?? '') && config.url !== '/auth/logout') {
    if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
    requestSessions.set(config, sessionVersion);
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (isAxiosError(error) && error.response?.status === 401 && error.config) {
      const session = useAuthStore.getState();
      if (session.user && requestSessions.get(error.config) === session.sessionVersion) {
        // Keep the original API error if clearing device storage fails.
        await session.clearSession().catch(() => {});
      }
    }
    return Promise.reject(error);
  },
);
