import { useState } from 'react';

const INDIAN_MOBILE = /^[6-9]\d{9}$/;
const INDIAN_MOBILE_LENGTH = 10;
export const MOBILE_LENGTH_ERROR = 'Enter exactly 10 digits after +91.';
export const MOBILE_FORMAT_ERROR = 'Enter a valid mobile number: 10 digits, or +91 and the 10 digits.';

/**
 * The 10-digit mobile number in what was typed or pasted: 9876543210, +91 98765 43210, 919876543210,
 * 0091 98765 43210 or the national 098765 43210. Anything else comes back as its digits, for the caller to reject.
 */
export function normalizeIndianMobile(value: string) {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('0091')) digits = digits.slice(4);
  else if (digits.startsWith('91') && (value.trimStart().startsWith('+') || digits.length === 12)) digits = digits.slice(2);
  // India's national format starts with a trunk 0 (098765 43210), which phone autofill
  // and contact cards often use for a "tel-national" field.
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

/**
 * A mobile number field. `text` is what the field shows: it keeps what the person types, so the number can be
 * entered as 10 digits or with +91 in front. `number` is the 10-digit mobile number without +91.
 */
export function useIndianMobileInput() {
  const [text, setText] = useState('');
  const number = normalizeIndianMobile(text);
  // More than 10 digits are kept on screen with an error, so the person can see and correct them.
  const hasExtraDigits = number.length > INDIAN_MOBILE_LENGTH;

  function update(value: string) {
    const normalized = normalizeIndianMobile(value);
    // Once a number typed with +91 (or 0091, or a leading 0) is complete, show its 10 digits after the field's +91.
    setText(isIndianMobile(normalized) && normalized !== value.replace(/\D/g, '') ? normalized : value);
  }

  return { text, number, hasExtraDigits, update };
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
