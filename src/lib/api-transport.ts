import { create } from 'axios';
import { Platform } from 'react-native';
import { AppError } from '@/lib/errors';

export const usesBrowserSession = Platform.OS === 'web';
const devApiPort = process.env.EXPO_PUBLIC_DEV_API_PORT;
const baseURL = __DEV__ && usesBrowserSession && typeof window !== 'undefined' && devApiPort
  ? `http://${window.location.hostname}:${devApiPort}/api/v1`
  : process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/$/, '');

function hasValidApiAddress() {
  if (usesBrowserSession && baseURL === '/api/v1') return true;
  if (!baseURL) return false;
  try {
    const url = new URL(baseURL);
    const secure = url.protocol === 'https:' || (__DEV__ && url.protocol === 'http:');
    return secure && url.pathname === '/api/v1' && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

export const apiTransport = create({
  baseURL,
  timeout: 15_000,
  withCredentials: usesBrowserSession,
  headers: usesBrowserSession
    ? { 'Content-Type': 'application/json', 'X-Kezza-Web': '1' }
    : { 'Content-Type': 'application/json' },
});

apiTransport.interceptors.request.use((config) => {
  if (!hasValidApiAddress() || config.baseURL !== baseURL) {
    throw new AppError('Configure the Kezza API address with an HTTPS URL ending in /api/v1.');
  }
  if (!config.url?.startsWith('/') || config.url.startsWith('//') || config.url.includes('\\')) {
    throw new AppError('Invalid Kezza API request.');
  }
  return config;
});
