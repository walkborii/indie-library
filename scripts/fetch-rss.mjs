import fs from 'node:fs/promises';
import Parser from 'rss-parser';

const SITE_TITLE = '독립서재';
const SITE_URL = process.env.SITE_URL || 'https://walkborii.github.io/indie-library';
const MAX_POSTS_PER_BLOG = 20;   // 1회 수집 시 블로그당 최대 확인 개수
const MAX_TOTAL_POSTS = 2000;    // 전체 누적 보관 최대 개수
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

async function loadExistingPosts() {
  try {
    const raw = await fs.readFile('data/feed.json', 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.posts) ? parsed.posts : [];
  } catch {
    return [];
  }
}

async function main() {
  const blogsRaw = await fs.readFile('blogs.json', 'utf-8');
  const blogs = JSON.parse(blogsRaw);

  // 현재 blogs.json에 등록된 블로그 맵 (삭제된 블로그 글 자동 정리 및 이름/엔진 최신화용)
  const blogMap = new Map();
  for (const b of blogs) {
    const url = cleanText(b.url);
    blogMap.set(url, {
      name: cleanText(b.name),
      url,
      rss: cleanText(b.rss),
      engine: cleanText(b.engine || 'Custom'),
      description: cleanText(b.description || ''),
      lang: b.lang || 'ko'
    });
  }

  // 1. 기존 누적 글 불러오기 (중복 방지를 위해 글 링크를 키로 사용)
  const postMap = new Map();
  const existingPosts = await loadExistingPosts();
  for (const p of existingPosts) {
    const activeBlog = blogMap.get(cleanText(p.blogUrl));
    if (!activeBlog || !p.link) continue;
    postMap.set(cleanText(p.link), {
      title: cleanText(p.title),
      link: cleanText(p.link),
      date: p.date || null,
      blogName: activeBlog.name,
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
      const items = (feed.items || []).slice(0, MAX_POSTS_PER_BLOG);
      let fetched = 0;

      for (const item of items) {
        const title = cleanText(item.title);
        const link = cleanText(item.link);
        if (!title || !link) continue;

        const dateObj = parseDate(item);
        const prev = postMap.get(link);

        postMap.set(link, {
          title,
          link,
          date: dateObj ? dateObj.toISOString() : (prev?.date || null),
          blogName: blog.name,
          blogUrl: blog.url,
          engine: blog.engine,
          lang: blog.lang
        });
        fetched++;
      }
      statusMap.set(blog.url, 'ok');
      console.log(`[OK] ${blog.name} (${blog.engine}): ${fetched} posts fetched`);
    } catch (err) {
      statusMap.set(blog.url, 'error');
      console.warn(`[WARN] Failed to fetch ${blog.name} (${blog.rss}): ${err.message}`);
    }
  }

  // 3. 최신순 정렬 후 최대 누적 개수(2,000개)까지 보관
  const allPosts = Array.from(postMap.values()).sort((a, b) => {
    const ta = a.date ? new Date(a.date).getTime() : 0;
    const tb = b.date ? new Date(b.date).getTime() : 0;
    return tb - ta;
  });
  const limitedPosts = allPosts.slice(0, MAX_TOTAL_POSTS);

  // 4. 블로그별 최근 발행일·누적 글 수 계산
  const enrichedBlogs = Array.from(blogMap.values()).map((blog) => {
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

  const outputData = {
    updatedAt: new Date().toISOString(),
    engines: engineCounts,
    blogs: enrichedBlogs,
    posts: limitedPosts
  };

  await fs.mkdir('data', { recursive: true });
  await fs.writeFile('data/feed.json', JSON.stringify(outputData, null, 2), 'utf-8');

  // 5. 통합 RSS 2.0 (최신 50개)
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

  // 6. OPML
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
