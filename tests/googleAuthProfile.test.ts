import test from 'node:test';
import assert from 'node:assert/strict';
import {
  describeGoogleAuthError,
  isRoleMismatch,
  roleMismatchMessage,
  validateGoogleProfileCompletion,
} from '../src/services/googleAuthProfile';

test('existing Google account role is respected and mismatches are detected', () => {
  assert.equal(isRoleMismatch('CUSTOMER', 'SHOPKEEPER'), true);
  assert.equal(isRoleMismatch('SHOPKEEPER', 'CUSTOMER'), true);
  assert.equal(isRoleMismatch('CUSTOMER', 'CUSTOMER'), false);
  assert.equal(isRoleMismatch('SHOPKEEPER', 'SHOPKEEPER'), false);
  assert.match(roleMismatchMessage('CUSTOMER'), /shopkeeper/i);
  assert.match(roleMismatchMessage('SHOPKEEPER'), /customer/i);
});

test('first-time Google profile validation covers both roles', () => {
  assert.equal(
    validateGoogleProfileCompletion({ displayName: 'Asha', phone: '9820012345' }, 'CUSTOMER'),
    null
  );
  assert.equal(
    validateGoogleProfileCompletion({ displayName: 'Asha', phone: '9820012345', storeName: 'Asha Kirana' }, 'SHOPKEEPER'),
    null
  );
  assert.equal(
    validateGoogleProfileCompletion({ displayName: '  ', phone: '9820012345' }, 'CUSTOMER'),
    'Please enter the full name.'
  );
  assert.equal(
    validateGoogleProfileCompletion({ displayName: 'Asha', phone: ' ' }, 'CUSTOMER'),
    'Please enter the phone number.'
  );
  assert.equal(
    validateGoogleProfileCompletion({ displayName: 'Asha', phone: '9820012345' }, 'SHOPKEEPER'),
    'Please enter the kirana store name.'
  );
});

test('Google popup cancellation, blocking and provider errors are user-readable', () => {
  assert.match(describeGoogleAuthError({ code: 'auth/popup-closed-by-user' }), /cancelled/i);
  assert.match(describeGoogleAuthError({ code: 'auth/cancelled-popup-request' }), /cancelled/i);
  assert.match(describeGoogleAuthError({ code: 'auth/popup-blocked' }), /blocked/i);
  assert.match(describeGoogleAuthError({ code: 'auth/account-exists-with-different-credential' }), /different sign-in method/i);
  assert.match(describeGoogleAuthError({ code: 'auth/unauthorized-domain' }), /Authorized domains/i);
  assert.match(describeGoogleAuthError({ code: 'auth/operation-not-allowed' }), /not enabled/i);
  assert.equal(describeGoogleAuthError(new Error('network down')), 'network down');
  assert.equal(describeGoogleAuthError(null), 'Google sign-in failed. Please try again.');
});
