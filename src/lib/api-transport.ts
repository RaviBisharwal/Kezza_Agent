import { create } from 'axios';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { AppError } from '@/lib/errors';

export const usesBrowserSession = Platform.OS === 'web';
const lanIPv4 = /^(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}$/;

function resolveApiAddress() {
  const configured = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/$/, '');
  const devPort = process.env.EXPO_PUBLIC_DEV_API_PORT;
  if (!__DEV__ || !devPort) return configured;
  if (usesBrowserSession) {
    return typeof window === 'undefined' ? configured : `http://${window.location.hostname}:${devPort}/api/v1`;
  }

  // Expo Go knows the current LAN address even when the launcher has a stale IP.
  // Only substitute private hosts. A Metro tunnel doesn't forward API requests.
  const hostUri = Constants.expoConfig?.hostUri;
  if (!hostUri || !configured?.startsWith('http://')) return configured;
  const port = Number(devPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return configured;
  try {
    const api = new URL(configured);
    const expoHost = new URL(`http://${hostUri}`).hostname;
    const localApi = lanIPv4.test(api.hostname) || ['localhost', '127.0.0.1', '[::1]'].includes(api.hostname);
    if (!localApi || !lanIPv4.test(expoHost)) return configured;
    api.hostname = expoHost;
    api.port = String(port);
    return api.href;
  } catch {
    // Leave invalid configuration to the request guard below.
    return configured;
  }
}

const baseURL = resolveApiAddress();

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
