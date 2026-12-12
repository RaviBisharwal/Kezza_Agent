import { useState } from 'react';

const INDIAN_MOBILE = /^[6-9]\d{9}$/;
const INDIAN_MOBILE_LENGTH = 10;
export const MOBILE_LENGTH_ERROR = 'Enter exactly 10 digits after +91.';

export function normalizeIndianMobile(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.startsWith('0091')) return digits.slice(4);
  if (digits.startsWith('91') && (value.trimStart().startsWith('+') || digits.length === 12)) {
    return digits.slice(2);
  }
  return digits;
}

export function useIndianMobileInput() {
  const [number, setNumber] = useState('');
  const [hasExtraDigits, setHasExtraDigits] = useState(false);

  function update(value: string) {
    const normalized = normalizeIndianMobile(value);
    const exceedsLimit = normalized.length > INDIAN_MOBILE_LENGTH;
    setHasExtraDigits(exceedsLimit);
    // Keep the previous value and require a correction before submitting.
    if (!exceedsLimit) setNumber(normalized);
  }

  return { number, hasExtraDigits, update };
}

export function isIndianMobile(value: string) {
  return INDIAN_MOBILE.test(value);
}

export function toE164(value: string) {
  return `+91${value}`;
}

export function isIndianE164(value: string) {
  return value.length === 13 && value.startsWith('+91') && isIndianMobile(value.slice(3));
}

/** Shows +919876543210 as "+91 98765 43210"; any other value is returned unchanged. */
export function formatIndianPhone(value: string) {
  return isIndianE164(value) ? `+91 ${value.slice(3, 8)} ${value.slice(8)}` : value;
}
