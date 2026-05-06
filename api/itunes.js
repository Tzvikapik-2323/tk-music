// Vercel Serverless Function — proxy to Apple Music's modern "Most Played" RSS feed.
// The browser can't hit rss.marketingtools.apple.com directly because Apple
// doesn't send a CORS header, so we fetch it server-side and re-emit with one.
// Mirrors netlify/functions/itunes.js but uses Vercel's req/res signature.
export default async function handler(req, res) {
  const p = req.query || {};
  const country = String(p.country || 'il').toLowerCase().replace(/[^a-z]/g, '').slice(0, 4);
  const type = (p.type === 'albums') ? 'albums' : 'songs';
  const count = Math.max(1, Math.min(parseInt(p.count, 10) || 20, 100));

  const upstream = `https://rss.marketingtools.apple.com/api/v2/${country}/music/most-played/${count}/${type}.json`;

  try {
    const r = await fetch(upstream, { headers: { 'User-Agent': 'TK-Music/1.0' } });
    if (!r.ok) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.status(r.status).json({ error: `Upstream returned ${r.status}` });
      return;
    }
    const data = await r.json();
    res.setHeader('Access-Control-Allow-Origin', '*');
    // Cache at the edge for 1 hour — Apple's chart only updates a few times/day
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
    res.status(200).json(data);
  } catch (e) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.status(500).json({ error: String(e && e.message || e) });
  }
}
