import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { checkLinksInHtml, createIgnoreMatcher, normalizeHtmlFilePath, loadExternalLinkCache, resolveOutputPath, saveExternalLinkCache } from '../check-links.js';

let fixtureRoot;
let distPath;
const logger = { info: () => {}, error: () => {} };

beforeAll(() => {
  fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'checker-unit-'));
  fs.mkdirSync(path.join(fixtureRoot, 'dist', 'about'), { recursive: true });
  distPath = fs.realpathSync.native(path.join(fixtureRoot, 'dist'));
  for (const file of ['index.html', 'about/index.html', 'exists.jpg']) {
    fs.writeFileSync(path.join(distPath, file), '');
  }
});

afterAll(() => {
  fs.rmSync(fixtureRoot, { recursive: true });
});

// Helper: run checkLinksInHtml and return broken link keys
async function getBrokenLinks(html, opts = {}) {
  const brokenLinksMap = opts.brokenLinksMap || new Map();
  const checkedLinks = opts.checkedLinks || new Map();
  await checkLinksInHtml(
    html,
    brokenLinksMap,
    opts.baseUrl || '/',
    opts.documentPath || '/fake/index.html',
    checkedLinks,
    opts.distPath ?? distPath,
    opts.redirects || {},
    opts.logger || logger,
    opts.checkExternalLinks ?? false,
    opts.trailingSlash || 'ignore',
    opts.externalLinkCache || null,
    opts.base || '',
    undefined,
    createIgnoreMatcher(opts.ignore),
  );
  return brokenLinksMap;
}

describe('trailingSlash enforcement', () => {
  it('always: flags links without trailing slash', async () => {
    const map = await getBrokenLinks(
      '<a href="/about">About</a>',
      { trailingSlash: 'always' }
    );
    expect(map.has('/about')).toBe(true);
  });

  it('always: allows links with trailing slash', async () => {
    const map = await getBrokenLinks(
      '<a href="/about/">About</a>',
      { trailingSlash: 'always' }
    );
    expect(map.has('/about/')).toBe(false);
  });

  it('always: allows links with file extensions', async () => {
    const map = await getBrokenLinks(
      '<a href="/exists.jpg">Image</a>',
      { trailingSlash: 'always' }
    );
    expect(map.has('/exists.jpg')).toBe(false);
  });

  it('ignore: allows both with and without trailing slash', async () => {
    const map = await getBrokenLinks(
      '<a href="/about">A</a><a href="/about/">B</a>',
      { trailingSlash: 'ignore' }
    );
    expect(map.has('/about')).toBe(false);
    expect(map.has('/about/')).toBe(false);
  });

  it('never: flags links with trailing slash (except root)', async () => {
    const map = await getBrokenLinks(
      '<a href="/about/">About</a><a href="/">Root</a>',
      { trailingSlash: 'never' }
    );
    expect(map.has('/about/')).toBe(true);
    expect(map.has('/')).toBe(false);
  });
});

describe('ignore patterns', () => {
  it('matches literal characters, one segment, multiple segments, and one character', () => {
    const matches = createIgnoreMatcher(['/literal+[1].html', '/one/*', '/deep/**', '/page-?']);
    expect(matches('/literal+[1].html')).toBe(true);
    expect(matches('/one/image')).toBe(true);
    expect(matches('/one/nested/image')).toBe(false);
    expect(matches('/deep/nested/image')).toBe(true);
    expect(matches('/page-1')).toBe(true);
    expect(matches('/page-12')).toBe(false);
  });

  it('handles repeated calls to global and sticky regexes without changing the supplied regex', () => {
    const global = /legacy/g;
    const sticky = /\/draft/y;
    sticky.lastIndex = 4;
    const matches = createIgnoreMatcher([global, sticky]);
    expect(matches('/legacy/a')).toBe(true);
    expect(matches('/legacy/b')).toBe(true);
    expect(matches('/draft/a')).toBe(true);
    expect(matches('/draft/b')).toBe(true);
    expect(matches('/x/draft/c')).toBe(false);
    expect(sticky.lastIndex).toBe(4);
    expect(global.lastIndex).toBe(0);
  });

  it('checks raw and resolved forms before fetching or enforcing trailing slashes', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      const html = '<a href="./missing">Page</a><img src="//example.invalid/x?draft=1"><a href="/other">Broken</a>';
      const map = await getBrokenLinks(html, {
        baseUrl: '/docs/about/',
        base: '/docs',
        trailingSlash: 'always',
        checkExternalLinks: true,
        ignore: ['/docs/about/missing', (link) => link.includes('?draft=')],
      });
      expect([...map.keys()]).toEqual(['/other']);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects invalid patterns at configuration time', () => {
    expect(() => createIgnoreMatcher([' '])).toThrow(TypeError);
    expect(() => createIgnoreMatcher([42])).toThrow(TypeError);
  });
});

describe('checkExternalLinks: false', () => {
  it('skips external URLs but catches internal broken links', async () => {
    const map = await getBrokenLinks(
      '<a href="http://example.invalid/page">Ext</a><a href="/non-existent">Int</a>',
      { checkExternalLinks: false }
    );
    expect(map.has('/non-existent')).toBe(true);
    expect(map.has('http://example.invalid/page')).toBe(false);
  });
});

describe('relative link resolution', () => {
  it('resolves ../ from /about/ to /', async () => {
    const map = await getBrokenLinks(
      '<a href="../">Up</a>',
      { baseUrl: '/about/' }
    );
    // ../ from /about/ resolves to /, which exists as dist/index.html
    expect(map.size).toBe(0);
  });

  it('resolves ./ from /about/ to /about/', async () => {
    const map = await getBrokenLinks(
      '<a href="./">Self</a>',
      { baseUrl: '/about/' }
    );
    // ./ from /about/ resolves to /about/, which exists as dist/about/index.html
    expect(map.size).toBe(0);
  });
});

describe('query strings and fragments on valid links', () => {
  it('valid internal link with query string is not broken', async () => {
    const map = await getBrokenLinks('<a href="/about?foo=bar">About</a>');
    expect(map.has('/about?foo=bar')).toBe(false);
  });

  it('valid internal link with fragment is not broken', async () => {
    const map = await getBrokenLinks('<a href="/about#section">About</a>');
    expect(map.has('/about#section')).toBe(false);
  });
});

describe('deduplication and grouping', () => {
  it('same broken link from two pages groups into one entry with two documents', async () => {
    const brokenLinksMap = new Map();
    const checkedLinks = new Map();

    // Use distPath='' so document paths are normalized from the raw path
    await checkLinksInHtml(
      '<a href="/non-existent">Link</a>',
      brokenLinksMap, '/page-one/', '/page-one/index.html',
      checkedLinks, distPath, {}, logger, false, 'ignore', null, '',
    );
    await checkLinksInHtml(
      '<a href="/non-existent">Link</a>',
      brokenLinksMap, '/page-two/', '/page-two/index.html',
      checkedLinks, distPath, {}, logger, false, 'ignore', null, '',
    );

    expect(brokenLinksMap.has('/non-existent')).toBe(true);
    const docs = Array.from(brokenLinksMap.get('/non-existent'));
    expect(docs).toHaveLength(2);
  });
});

describe('base path with redirects', () => {
  it('strips base prefix before redirect lookup', async () => {
    const map = await getBrokenLinks(
      '<a href="/docs/redirected">Link</a>',
      { base: '/docs', redirects: { '/redirected': '/about' } }
    );
    expect(map.has('/docs/redirected')).toBe(false);
  });

  it('resolves relative redirect destinations against the redirect source', async () => {
    const map = await getBrokenLinks(
      '<a href="/docs/archive/old">Old</a><a href="/docs/archive/missing">Missing</a>',
      {
        base: '/docs',
        baseUrl: '/docs/current/',
        redirects: {
          '/archive/old': { status: 302, destination: '../about/?source=archive#section' },
          '/archive/missing': '../not-produced?source=archive',
        },
      },
    );
    expect([...map.keys()]).toEqual(['/docs/archive/missing']);
  });

  it('resolves redirect paths inside the output directory', async () => {
    fs.writeFileSync(path.join(fixtureRoot, 'sibling.html'), '');
    const map = await getBrokenLinks('<a href="/redirected">Redirected</a>', {
      redirects: { '/redirected': '/../sibling' },
    });
    expect([...map.keys()]).toEqual(['/redirected']);
  });

  it('allows a redirect to the base root and skips destinations outside HTTP and HTTPS', async () => {
    const map = await getBrokenLinks('<a href="/docs/home">Home</a><a href="/docs/contact">Contact</a>', {
      base: '/docs',
      trailingSlash: 'never',
      redirects: { '/home': '/docs', '/contact': 'mailto:contact@example.com' },
    });
    expect(map.size).toBe(0);
  });
});

describe('build output containment', () => {
  it('rejects an adjacent path before resolving it on disk', () => {
    const realpath = vi.spyOn(fs.realpathSync, 'native');
    try {
      expect(resolveOutputPath(distPath, path.join(fixtureRoot, 'dist-adjacent', 'asset.html'))).toBeNull();
      expect(realpath).not.toHaveBeenCalled();
    } finally {
      realpath.mockRestore();
    }
  });

  it('accepts links through an in-tree symlink and rejects targets outside the output directory', async () => {
    const siblingDir = path.join(fixtureRoot, 'dist-other');
    fs.mkdirSync(siblingDir);
    fs.writeFileSync(path.join(siblingDir, 'index.html'), '');
    fs.writeFileSync(path.join(siblingDir, 'outside.html'), '');
    fs.symlinkSync(siblingDir, path.join(distPath, 'outside'), 'junction');
    fs.symlinkSync(path.join(distPath, 'about'), path.join(distPath, 'inside'), 'junction');
    const map = await getBrokenLinks([
      '<a href="/inside/">Inside</a>',
      '<a href="/outside/">Outside directory</a>',
      '<a href="/outside/outside">Outside page</a>',
    ].join(''));
    expect([...map.keys()].sort()).toEqual(['/outside/', '/outside/outside']);
  });
});

describe('isValidUrl filtering', () => {
  it('skips mailto:, tel:, javascript:, #anchor, and empty links', async () => {
    const html = [
      '<a href="mailto:user@example.com">Email</a>',
      '<a href="tel:+1234567890">Call</a>',
      '<a href="javascript:void(0)">JS</a>',
      '<img src="data:image/gif;base64,AA==">',
      '<a href="#section">Anchor</a>',
      '<a href="">Empty</a>',
      '<a href="/non-existent">Broken</a>',
    ].join('');
    const map = await getBrokenLinks(html);
    // Only the actual broken internal link should be flagged
    expect(map.size).toBe(1);
    expect(map.has('/non-existent')).toBe(true);
  });
});

describe('external requests', () => {
  it('logs malformed URLs and keeps checking the other links', async () => {
    const error = vi.fn();
    const map = await getBrokenLinks('<a href="https://[">Invalid</a><a href="/missing">Missing</a>', {
      logger: { error },
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('Invalid URL'));
    expect([...map.keys()]).toEqual(['/missing']);
  });

  it('coalesces in-flight checks across pages and reports each source', async () => {
    const fetch = vi.fn(async () => new Response('missing', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    try {
      const opts = { checkedLinks: new Map(), brokenLinksMap: new Map(), checkExternalLinks: true };
      const url = 'https://example.invalid/missing';
      await Promise.all([
        getBrokenLinks(`<a href="${url}">Absolute</a>`, { ...opts, documentPath: path.join(distPath, 'a.html') }),
        getBrokenLinks('<img src="//example.invalid/missing">', { ...opts, documentPath: path.join(distPath, 'b.html') }),
      ]);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(opts.brokenLinksMap.get(url)).toEqual(new Set(['/a']));
      expect(opts.brokenLinksMap.get('//example.invalid/missing')).toEqual(new Set(['/b']));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('retries connection resets reported as fetch error causes', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    try {
      const map = await getBrokenLinks('<a href="https://example.invalid/ok">OK</a>', { checkExternalLinks: true });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(map.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reports a non-retryable network error without requesting the link again', async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } }));
    vi.stubGlobal('fetch', fetch);
    try {
      const url = 'https://example.invalid/unknown';
      const map = await getBrokenLinks(`<a href="${url}">Unknown host</a>`, { checkExternalLinks: true });
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(map.has(url)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('external link cache round-trip', () => {
  it('saves and loads cache correctly', () => {
    const tmpFile = path.join(os.tmpdir(), `test-cache-${Date.now()}.tsv`);
    const cache = new Map();
    cache.set('https://example.com', { status: 'ok', statusCode: 200, timestamp: '2026-01-01T00:00:00Z' });
    cache.set('https://broken.com', { status: 'error', statusCode: 404, timestamp: '2026-01-01T00:00:00Z' });

    saveExternalLinkCache(tmpFile, cache);
    const loaded = loadExternalLinkCache(tmpFile);

    // Only 'ok' entries are saved and loaded
    expect(loaded.size).toBe(1);
    expect(loaded.has('https://example.com')).toBe(true);
    expect(loaded.has('https://broken.com')).toBe(false);

    fs.unlinkSync(tmpFile);
  });

  it('returns empty Map for non-existent file', () => {
    const loaded = loadExternalLinkCache('/tmp/does-not-exist-' + Date.now() + '.tsv');
    expect(loaded.size).toBe(0);
  });
});

describe('normalizeHtmlFilePath', () => {
  it('strips distPath and normalizes', () => {
    expect(normalizeHtmlFilePath('/dist/about/index.html', '/dist')).toBe('/about/');
    expect(normalizeHtmlFilePath('/dist/page.html', '/dist')).toBe('/page');
    // Root index.html normalizes to /index (normalizePath only strips /index.html suffix)
    expect(normalizeHtmlFilePath('/dist/index.html', '/dist')).toBe('/index');
  });
});
