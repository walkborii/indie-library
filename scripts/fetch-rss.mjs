import fs from 'node:fs/promises';
import path from 'node:path';
import Parser from 'rss-parser';

const SITE_TITLE = '독립서재';
const SITE_URL = process.env.SITE_URL || 'https://example.github.io/indie-library';
const MAX_POSTS_PER_BLOG = 10;
const MAX_TOTAL_POSTS = 300;
const FETCH_TIMEOUT_MS = 12000;

const parser = new Parser({
  timeout: FETCH_TIMEOUT_MS,
  headers: {
    'User-Agent': 'IndieLibraryRSSBot/1.0 (+https://github.com)'
  }
});

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function cleanText(str = '') {
  return String(str).replace(/\s+/g, ' ').trim();
}

function parseDate(item) {
  const raw = item.isoDate || item.pubDate || item.date || item.updated;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function main() {
  const blogsRaw = await fs.readFile('blogs.json', 'utf-8');
  const blogs = JSON.parse(blogsRaw);

  const allPosts = [];
  const enrichedBlogs = [];

  for (const blog of blogs) {
    const engine = cleanText(blog.engine || 'Custom');
    let latestDate = null;
    let status = 'ok';
    let postCount = 0;

    try {
      const feed = await parser.parseURL(blog.rss);
      const items = (feed.items || []).slice(0, MAX_POSTS_PER_BLOG);

      for (const item of items) {
        const title = cleanText(item.title);
        const link = cleanText(item.link);
        if (!title || !link) continue;

        const dateObj = parseDate(item);
        const isoDate = dateObj ? dateObj.toISOString() : null;

        if (dateObj && (!latestDate || dateObj > latestDate)) {
          latestDate = dateObj;
        }

        allPosts.push({
          title,
          link,
          date: isoDate,
          blogName: cleanText(blog.name),
          blogUrl: cleanText(blog.url),
          engine,
          lang: blog.lang || 'ko'
        });
        postCount++;
      }
      console.log(`[OK] ${blog.name} (${engine}): ${postCount} posts`);
    } catch (err) {
      status = 'error';
      console.warn(`[WARN] Failed to fetch ${blog.name} (${blog.rss}): ${err.message}`);
    }

    enrichedBlogs.push({
      name: cleanText(blog.name),
      url: cleanText(blog.url),
      rss: cleanText(blog.rss),
      engine,
      description: cleanText(blog.description || ''),
      lang: blog.lang || 'ko',
      lastPostDate: latestDate ? latestDate.toISOString() : null,
      postCount,
      status
    });
  }

  // Sort newest first
  allPosts.sort((a, b) => {
    const ta = a.date ? new Date(a.date).getTime() : 0;
    const tb = b.date ? new Date(b.date).getTime() : 0;
    return tb - ta;
  });

  const limitedPosts = allPosts.slice(0, MAX_TOTAL_POSTS);

  // Auto-calculate engines from registered blogs
  const engineCounts = {};
  for (const b of enrichedBlogs) {
    engineCounts[b.engine] = (engineCounts[b.engine] || 0) + 1;
  }

  const outputData = {
    updatedAt: new Date().toISOString(),
    engines: engineCounts,
    blogs: enrichedBlogs,
    posts: limitedPosts
  };

  await fs.mkdir('data', { recursive: true });
  await fs.writeFile('data/feed.json', JSON.stringify(outputData, null, 2), 'utf-8');

  // Generate combined RSS 2.0 (feed.xml)
  const rssItems = limitedPosts.slice(0, 50).map((p) => {
    const pubDate = p.date ? new Date(p.date).toUTCString() : new Date().toUTCString();
    return `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${escapeXml(p.link)}</link>
      <guid isPermaLink="true">${escapeXml(p.link)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${escapeXml(`${p.blogName} (${p.engine})`)}</description>
    </item>`;
  }).join('\n');

  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${escapeXml(SITE_TITLE)}</title>
    <link>${escapeXml(SITE_URL)}</link>
    <description>Self-hosted personal blogs meta feed</description>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
${rssItems}
  </channel>
</rss>
`;
  await fs.writeFile('feed.xml', rssXml, 'utf-8');

  // Generate OPML (blogs.opml)
  const outlines = enrichedBlogs.map((b) =>
    `      <outline type="rss" text="${escapeXml(b.name)}" title="${escapeXml(b.name)}" xmlUrl="${escapeXml(b.rss)}" htmlUrl="${escapeXml(b.url)}" />`
  ).join('\n');

  const opmlXml = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${escapeXml(SITE_TITLE)} - Subscriptions</title>
    <dateCreated>${new Date().toUTCString()}</dateCreated>
  </head>
  <body>
    <outline text="Self-hosted Personal Blogs">
${outlines}
    </outline>
  </body>
</opml>
`;
  await fs.writeFile('blogs.opml', opmlXml, 'utf-8');

  console.log(`Done! Saved ${limitedPosts.length} posts from ${enrichedBlogs.length} blogs.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
