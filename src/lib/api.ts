import { create, isAxiosError } from 'axios';
import { AppError } from '@/lib/errors';
import { useAuthStore } from '@/store/auth-store';

const baseURL = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/$/, '');
const publicAuthRequests = new Set(['/auth/admin/login', '/auth/otp/request', '/auth/otp/verify', '/auth/register']);
const requestSessions = new WeakMap<object, number>();

export const api = create({
  baseURL,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  if (!baseURL) {
    throw new AppError('API address is not configured. Copy .env.example to .env and set EXPO_PUBLIC_API_URL.');
  }
  const { accessToken, sessionVersion } = useAuthStore.getState();
  if (accessToken && !publicAuthRequests.has(config.url ?? '')) {
    config.headers.Authorization = `Bearer ${accessToken}`;
    requestSessions.set(config, sessionVersion);
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (isAxiosError(error) && error.response?.status === 401 && error.config) {
      const session = useAuthStore.getState();
      if (session.accessToken && requestSessions.get(error.config) === session.sessionVersion) {
        // Keep the original API error if clearing device storage fails.
        await session.signOut().catch(() => {});
      }
    }
    return Promise.reject(error);
  },
);
