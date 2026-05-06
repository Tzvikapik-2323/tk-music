// Netlify Function — proxy to Apple Music's modern "Most Played" RSS feed.
// The browser can't hit rss.marketingtools.apple.com directly because Apple
// doesn't send a CORS header, so we fetch it server-side and re-emit with one.
// Free Netlify tier covers ~125k requests/month — plenty for this app.
exports.handler = async (event) => {
  const p = event.queryStringParameters || {};
  const country = String(p.country || 'il').toLowerCase().replace(/[^a-z]/g, '').slice(0, 4);
  const type = (p.type === 'albums') ? 'albums' : 'songs';
  const count = Math.max(1, Math.min(parseInt(p.count, 10) || 20, 100));

  const upstream = `https://rss.marketingtools.apple.com/api/v2/${country}/music/most-played/${count}/${type}.json`;

  try {
    const r = await fetch(upstream, { headers: { 'User-Agent': 'TK-Music/1.0' } });
    if (!r.ok) {
      return {
        statusCode: r.status,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ error: `Upstream returned ${r.status}` }),
      };
    }
    const data = await r.json();
    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
        // Cache at the edge for 1 hour — Apple's chart only updates a few times/day
        'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        'Netlify-CDN-Cache-Control': 'public, max-age=3600',
      },
      body: JSON.stringify(data),
    };
  } catch (e) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ error: String(e && e.message || e) }),
    };
  }
};
