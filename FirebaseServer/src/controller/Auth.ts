/**
 * Copyright 2021 Chris Cartland. All Rights Reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import * as firebase from 'firebase-admin';

/**
 * The email a decoded ID token proves the caller owns, or `null`.
 *
 * `verifyIdToken` proves only that Firebase issued the token. An
 * email/password account can carry any address its creator typed, with
 * `email_verified: false`, so an allowlist must never be checked against
 * the raw `email` claim. Google Sign-In sets `email_verified: true`.
 */
export function getVerifiedEmail(decodedToken: firebase.auth.DecodedIdToken): string | null {
  if (!decodedToken.email || decodedToken.email_verified !== true) return null;
  return decodedToken.email;
}

/**
 * Generic email-allowlist check. Used by every auth-gated handler that
 * resolves a Firebase ID token to an email and checks it against a
 * config-managed list. Null-tolerant so callers can pass the result of
 * a missing-field accessor (`getXAuthorizedEmails(config)`) without a
 * pre-check — `null` reads as deny-all, matching the deny-by-default
 * security stance for missing config. A `null` email (no verified address,
 * see `getVerifiedEmail`) is denied too.
 */
export function isEmailInAllowlist(email: string | null, allowedEmails: string[] | null): boolean {
  if (!email || !allowedEmails) return false;
  return allowedEmails.includes(email);
}
