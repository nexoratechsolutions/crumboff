// E2E-only: re-export the production core modules for Playwright driving.
import { cleanSite } from "./core/cleaner.js";
import { listCookies, deleteCookie } from "./core/cookies.js";
import { inspectPageStorage, clearPageStorageType } from "./core/page-storage.js";
import { parseSiteUrl, suggestRegistrableDomain } from "./shared/domain.js";

window.__crumb = {
  cleanSite, listCookies, deleteCookie, inspectPageStorage,
  clearPageStorageType, parseSiteUrl, suggestRegistrableDomain,
};
window.__crumbReady = true;
