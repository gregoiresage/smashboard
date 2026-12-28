// Source des clubs : API publique « Recherche d'entreprises » (data.gouv.fr), sans clé.
// Elle connaît les associations qui ont un numéro SIREN ; les autres s'ajoutent à la main.
const BASE = 'https://recherche-entreprises.api.gouv.fr/search';
const cache = new Map();

async function query(q) {
  const hit = cache.get(q);
  if (hit && Date.now() - hit.at < 36e5) return hit.data;
  const url = `${BASE}?${new URLSearchParams({ q, est_association: 'true', etat_administratif: 'A', per_page: '15' })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`API clubs : HTTP ${res.status}`);
  const data = ((await res.json()).results || []).map((r) => ({
    siren: r.siren,
    name: r.nom_raison_sociale || r.nom_complet,
    city: r.siege?.libelle_commune || '',
    postcode: r.siege?.code_postal || '',
  }));
  if (cache.size > 500) cache.clear();
  cache.set(q, { at: Date.now(), data });
  return data;
}

export async function searchClubs(text) {
  const q = /bad/i.test(text) ? text : `badminton ${text}`;
  return query(q);
}

export async function clubBySiren(siren) {
  return (await query(siren)).find((c) => c.siren === siren) || null;
}
