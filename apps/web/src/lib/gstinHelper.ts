import { getStateNameByCode } from '../constants/indianStates';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const CHARSET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export interface GstinValidationResult {
  normalized: string;
  stateCode: string | null;
  stateName: string | null;
  isComplete: boolean;
  isValidFormat: boolean;
  isValidChecksum: boolean;
  error: string | null;
}

/**
 * Computes the official GSTIN 15th-character mod-36 check digit.
 */
function computeCheckDigit(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const codePoint = CHARSET.indexOf(first14[i]);
    if (codePoint === -1) return '';
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }
  const remainder = sum % 36;
  const checkCodePoint = (36 - remainder) % 36;
  return CHARSET[checkCodePoint] || '';
}

/**
 * Validates an Indian GSTIN and resolves its 2-digit state code to a state name.
 */
export function inspectGstin(raw: string): GstinValidationResult {
  const normalized = (raw || '').toUpperCase().replace(/\s+/g, '');
  const stateCode = normalized.length >= 2 && /^[0-9]{2}/.test(normalized) ? normalized.slice(0, 2) : null;
  const stateName = stateCode ? getStateNameByCode(stateCode) : null;

  if (!normalized) {
    return {
      normalized,
      stateCode: null,
      stateName: null,
      isComplete: false,
      isValidFormat: false,
      isValidChecksum: false,
      error: null,
    };
  }

  if (normalized.length < 15) {
    return {
      normalized,
      stateCode,
      stateName,
      isComplete: false,
      isValidFormat: false,
      isValidChecksum: false,
      error: stateCode && !stateName ? `Unknown state code "${stateCode}"` : null,
    };
  }

  if (!GSTIN_REGEX.test(normalized)) {
    return {
      normalized,
      stateCode,
      stateName,
      isComplete: true,
      isValidFormat: false,
      isValidChecksum: false,
      error: 'Invalid GSTIN format (expected 15 chars, e.g. 27AABCA1234A1Z5)',
    };
  }

  if (!stateName) {
    return {
      normalized,
      stateCode,
      stateName: null,
      isComplete: true,
      isValidFormat: false,
      isValidChecksum: false,
      error: `Invalid state code "${stateCode}"`,
    };
  }

  const expectedCheck = computeCheckDigit(normalized.slice(0, 14));
  const isValidChecksum = expectedCheck === normalized[14];

  return {
    normalized,
    stateCode,
    stateName,
    isComplete: true,
    isValidFormat: true,
    isValidChecksum,
    error: isValidChecksum ? null : 'GSTIN check digit mismatch — please double-check',
  };
}
