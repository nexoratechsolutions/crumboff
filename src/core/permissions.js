// Gesture-safe host-permission request helper.
// IMPORTANT (Firefox): permissions.request() must be invoked synchronously
// from the click handler. Awaiting permissions.contains() first consumes the
// user-input handler and Firefox rejects the request with
// "permissions.request may only be called from a user input handler".
// Requesting an already-granted origin resolves true silently, so handlers
// can request unconditionally without a contains pre-check.
import { B } from "../shared/browser-api.js";
import { buildScopePattern } from "../shared/domain.js";

export function requestScopePermission(site, scope) {
  if (!site || !B.hasPermissions()) return Promise.resolve(true);
  return B.permissionsRequest({ origins: [buildScopePattern(site, scope)] });
}
