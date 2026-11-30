/**
 * Pure, Firebase-free helpers shared by the browser Google Sign-In flow and its tests.
 * Keeping this module side-effect free makes the role-safety rules unit-testable.
 */
export type AccountRole = 'CUSTOMER' | 'SHOPKEEPER';

export interface GoogleProfileDraft {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: AccountRole;
}

export interface GoogleProfileCompletionParams {
  displayName: string;
  phone: string;
  deliveryAddress?: string;
  storeName?: string;
  storeAddress?: string;
  upiId?: string;
}

export function roleMismatchMessage(expectedRole: AccountRole): string {
  return expectedRole === 'CUSTOMER'
    ? 'This Google account belongs to a shopkeeper. Please use the Shopkeeper experience for this account.'
    : 'This Google account belongs to a customer. Please use the Customer experience for this account.';
}

export function isRoleMismatch(expectedRole: AccountRole, storedRole: AccountRole): boolean {
  return expectedRole !== storedRole;
}

/** Returns a user-facing validation error, or null when the profile can be created. */
export function validateGoogleProfileCompletion(
  params: GoogleProfileCompletionParams,
  role: AccountRole
): string | null {
  if (!params.displayName.trim()) return 'Please enter the full name.';
  if (!params.phone.trim()) return 'Please enter the phone number.';
  if (role === 'SHOPKEEPER' && !params.storeName?.trim()) return 'Please enter the kirana store name.';
  return null;
}

/** Maps Firebase Auth popup/cancellation errors to clear, actionable messages. */
export function describeGoogleAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Google sign-in was cancelled. Please try again.';
    case 'auth/popup-blocked':
      return 'The Google sign-in popup was blocked. Allow popups for this site and try again.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Please use that method.';
    case 'auth/unauthorized-domain':
      return 'This website domain is not authorized in Firebase Authentication. Add it to Authorized domains.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is not enabled for this Firebase project yet.';
    default:
      return error instanceof Error && error.message
        ? error.message
        : 'Google sign-in failed. Please try again.';
  }
}
