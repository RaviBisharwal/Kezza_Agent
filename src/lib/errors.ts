import { isAxiosError } from 'axios';

type ApiErrorBody = { detail?: string; message?: string };

export class AppError extends Error {}

export function getErrorMessage(error: unknown, fallback = 'Something went wrong. Please try again.') {
  if (error instanceof AppError) return error.message;
  if (!isAxiosError<ApiErrorBody>(error)) return fallback;
  const message = error.response?.data?.detail ?? error.response?.data?.message;
  if (typeof message === 'string') return message;
  if (!error.response && (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT')) return 'The request timed out. Check your connection and try again.';
  if (!error.response && error.code === 'ERR_NETWORK') return 'Could not reach Kezza. Check that the API is running and this device can reach it.';
  return fallback;
}
