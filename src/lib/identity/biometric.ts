import type { BiometricAdapter, BiometricKind, BiometricOutcome } from './types';

/**
 * Used when no biometric reader is installed. It never pretends to match anyone:
 * every call reports the method as unavailable, so the identity plan skips it.
 */
export class NullBiometricAdapter implements BiometricAdapter {
  readonly kind: BiometricKind;

  constructor(kind: BiometricKind = 'fingerprint') {
    this.kind = kind;
  }

  async available(): Promise<boolean> {
    return false;
  }

  async verify(): Promise<{ outcome: BiometricOutcome; vendorRef?: string }> {
    return { outcome: 'unavailable' };
  }
}

export const biometricAdapter: BiometricAdapter = new NullBiometricAdapter();
