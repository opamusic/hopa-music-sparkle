export enum LeadSite {
  Opa = "opa",
  Rona = "rona",
}

// Leads posted from these sites belong to Rona: they go to Rona's Airtable table and Make scenario.
const RONA_ORIGINS = new Set([
  "https://ronaweddings.co.il",
  "https://rona-exact-copy.ilaiattias.chatgpt.site",
]);

export function siteFromOrigin(origin: string | null): LeadSite {
  return origin && RONA_ORIGINS.has(origin) ? LeadSite.Rona : LeadSite.Opa;
}
