// ChemFlow Studio - Economics TCI routes (Lang factor / Guthrie / profitability).
// Export contract consumed by server.mjs dynamic route loader:
//   GET  /api/economics/tci   (?CEPCI_now=&langFactor=&discountRate=&taxRate=)
//   POST /api/economics/tci   (JSON body passed to buildTCIReport)

import { buildTCIReport } from '../../economics/tci.mjs';

function queryNumber(url, name) {
  const search = url && url.searchParams ? url.searchParams : new URLSearchParams();
  const raw = search.get(name);
  if (raw == null || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid numeric query parameter "${name}": ${raw}`);
  }
  return n;
}

export const getRoutes = {
  '/api/economics/tci': (url) => {
    const overrides = {};
    const CEPCI_now = queryNumber(url, 'CEPCI_now');
    const langFactor = queryNumber(url, 'langFactor');
    const discountRate = queryNumber(url, 'discountRate');
    const taxRate = queryNumber(url, 'taxRate');
    if (CEPCI_now !== undefined) overrides.CEPCI_now = CEPCI_now;
    if (langFactor !== undefined) overrides.langFactor = langFactor;
    if (discountRate !== undefined) overrides.discountRate = discountRate;
    if (taxRate !== undefined) overrides.taxRate = taxRate;
    return buildTCIReport(overrides);
  },
};

export const postRoutes = {
  '/api/economics/tci': async (body) => buildTCIReport(body || {}),
};

export default { getRoutes, postRoutes };
