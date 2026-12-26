import fs from 'node:fs/promises';
import Parser from 'rss-parser';

const SITE_TITLE = '독립서재';
const SITE_URL = process.env.SITE_URL || 'https://walkborii.github.io/indie-library';
const DEFAULT_MAX_POSTS_PER_BLOG = 200; // 기본값: 블로그 1곳당 최대 누적 보관 개수
const MAX_TOTAL_POSTS = 5000;           // 전체 안전 한도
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

function extractAuthor(item) {
  const raw = item.creator || item.author || item['dc:creator'] || '';
  if (typeof raw === 'string') return cleanText(raw);
  if (raw && typeof raw === 'object') return cleanText(raw.name || raw._ || '');
  return '';
}

function parseDate(item) {
  const raw = item.isoDate || item.pubDate || item.date || item.updated;
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function loadExistingFeed() {
  try {
    const raw = await fs.readFile('data/feed.json', 'utf-8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function main() {
  const blogsRaw = await fs.readFile('blogs.json', 'utf-8');
  const blogs = JSON.parse(blogsRaw);

  const blogMap = new Map();
  for (const b of blogs) {
    const url = cleanText(b.url);
    const customLimit = Number(b.maxPosts);
    blogMap.set(url, {
      name: cleanText(b.name),
      author: cleanText(b.author || ''),
      url,
      rss: cleanText(b.rss),
      engine: cleanText(b.engine || 'Custom'),
      description: cleanText(b.description || ''),
      lang: b.lang || 'ko',
      maxPosts: Number.isInteger(customLimit) && customLimit > 0
        ? customLimit
        : DEFAULT_MAX_POSTS_PER_BLOG
    });
  }

  // 1. 기존 누적 글 불러오기
  const prevFeed = await loadExistingFeed();
  const existingPosts = Array.isArray(prevFeed?.posts) ? prevFeed.posts : [];
  const postMap = new Map();

  for (const p of existingPosts) {
    const activeBlog = blogMap.get(cleanText(p.blogUrl));
    if (!activeBlog || !p.link) continue;
    postMap.set(cleanText(p.link), {
      title: cleanText(p.title),
      link: cleanText(p.link),
      date: p.date || null,
      blogName: activeBlog.name,
      author: activeBlog.author || cleanText(p.author || ''),
      blogUrl: activeBlog.url,
      engine: activeBlog.engine,
      lang: activeBlog.lang
    });
  }

  // 2. 새 RSS 수집하여 기존 글에 합치기
  const statusMap = new Map();
  for (const blog of blogMap.values()) {
    try {
      const feed = await parser.parseURL(blog.rss);
      const items = (feed.items || []).slice(0, blog.maxPosts);
      let fetched = 0;

      for (const item of items) {
        const title = cleanText(item.title);
        const link = cleanText(item.link);
        if (!title || !link) continue;

        const dateObj = parseDate(item);
        const prev = postMap.get(link);
        const rssAuthor = extractAuthor(item);

        postMap.set(link, {
          title,
          link,
          date: dateObj ? dateObj.toISOString() : (prev?.date || null),
          blogName: blog.name,
          author: blog.author || rssAuthor || prev?.author || '',
          blogUrl: blog.url,
          engine: blog.engine,
          lang: blog.lang
        });
        fetched++;
      }
      statusMap.set(blog.url, 'ok');
      console.log(`[OK] ${blog.name} (${blog.engine}, limit ${blog.maxPosts}): ${fetched} posts fetched`);
    } catch (err) {
      statusMap.set(blog.url, 'error');
      console.warn(`[WARN] Failed to fetch ${blog.name} (${blog.rss}): ${err.message}`);
    }
  }

  // 3. 블로그별 최대 누적 개수 적용
  const postsByBlog = new Map();
  for (const p of postMap.values()) {
    if (!postsByBlog.has(p.blogUrl)) postsByBlog.set(p.blogUrl, []);
    postsByBlog.get(p.blogUrl).push(p);
  }

  const perBlogLimitedPosts = [];
  for (const [blogUrl, list] of postsByBlog.entries()) {
    const blog = blogMap.get(blogUrl);
    const limit = blog ? blog.maxPosts : DEFAULT_MAX_POSTS_PER_BLOG;
    list.sort((a, b) => {
      const ta = a.date ? new Date(a.date).getTime() : 0;
      const tb = b.date ? new Date(b.date).getTime() : 0;
      return tb - ta;
    });
    perBlogLimitedPosts.push(...list.slice(0, limit));
  }

  // 4. 전체 최신순 정렬 후 안전 한도(5,000개) 적용
  const limitedPosts = perBlogLimitedPosts
    .sort((a, b) => {
      const ta = a.date ? new Date(a.date).getTime() : 0;
      const tb = b.date ? new Date(b.date).getTime() : 0;
      return tb - ta;
    })
    .slice(0, MAX_TOTAL_POSTS);

  // 5. 블로그별 통계 정리
  const enrichedBlogs = Array.from(blogMap.values()).map(({ maxPosts, ...blog }) => {
    const blogPosts = limitedPosts.filter((p) => p.blogUrl === blog.url);
    return {
      ...blog,
      lastPostDate: blogPosts[0]?.date || null,
      postCount: blogPosts.length,
      status: statusMap.get(blog.url) || 'ok'
    };
  });

  const engineCounts = {};
  for (const b of enrichedBlogs) {
    engineCounts[b.engine] = (engineCounts[b.engine] || 0) + 1;
  }

  // 6. 기존 데이터와 변경 사항 비교 (달라진 게 없으면 파일 덮어쓰기 생략)
  const prevComparable = prevFeed
    ? JSON.stringify({ engines: prevFeed.engines, blogs: prevFeed.blogs, posts: prevFeed.posts })
    : '';
  const nextComparable = JSON.stringify({
    engines: engineCounts,
    blogs: enrichedBlogs,
    posts: limitedPosts
  });

  if (prevComparable === nextComparable) {
    console.log('No changes detected. Skipping file updates.');
    return;
  }

  const outputData = {
    updatedAt: new Date().toISOString(),
    engines: engineCounts,
    blogs: enrichedBlogs,
    posts: limitedPosts
  };

  await fs.mkdir('data', { recursive: true });
  await fs.writeFile('data/feed.json', JSON.stringify(outputData, null, 2), 'utf-8');

  // 7. 통합 RSS 2.0 (최신 50개)
  const rssItems = limitedPosts.slice(0, 50).map((p) => {
    const pubDate = p.date ? new Date(p.date).toUTCString() : new Date().toUTCString();
    const metaDesc = `${p.blogName}${p.author ? ` · ${p.author}` : ''} (${p.engine})`;
    return `    <item>
      <title>${escapeXml(p.title)}</title>
      <link>${escapeXml(p.link)}</link>
      <guid isPermaLink="true">${escapeXml(p.link)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${escapeXml(metaDesc)}</description>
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

  // 8. OPML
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

  console.log(`Done! Archived ${limitedPosts.length} posts from ${enrichedBlogs.length} blogs.`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
