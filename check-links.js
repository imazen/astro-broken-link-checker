import {parse} from 'node-html-parser';
import fs from 'fs';
import {URL} from 'url';
import path from 'path';
import pLimit from 'p-limit';

const SITE_ORIGIN = 'https://localhost';

/**
 * Load verified external links from a TSV cache file.
 * Format: URL\tok\tstatus_code\ttimestamp
 * @param {string} cachePath - Path to the cache file
 * @returns {Map<string, {status: string, statusCode: number, timestamp: string}>}
 */
export function loadExternalLinkCache(cachePath) {
  const cache = new Map();
  if (!fs.existsSync(cachePath)) {
    return cache;
  }

  const content = fs.readFileSync(cachePath, 'utf8');
  const lines = content.split('\n').filter(line => line.trim());

  for (const line of lines) {
    const [url, status, statusCode, timestamp] = line.split('\t');
    if (url && status === 'ok') {
      cache.set(url, {
        status,
        statusCode: parseInt(statusCode, 10),
        timestamp
      });
    }
  }

  return cache;
}

/**
 * Save verified external links to a TSV cache file.
 * Only saves links that were successfully verified (ok status).
 * @param {string} cachePath - Path to the cache file
 * @param {Map<string, {status: string, statusCode: number, timestamp: string}>} cache
 */
export function saveExternalLinkCache(cachePath, cache) {
  const lines = [];
  for (const [url, data] of cache.entries()) {
    if (data.status === 'ok') {
      lines.push(`${url}\t${data.status}\t${data.statusCode}\t${data.timestamp}`);
    }
  }

  // Ensure directory exists
  const dir = path.dirname(cachePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, {recursive: true});
  }

  fs.writeFileSync(cachePath, lines.join('\n'), 'utf8');
}

export function createIgnoreMatcher(ignore) {
  const patterns = Array.isArray(ignore) ? ignore : ignore == null ? [] : [ignore];
  const matchers = patterns.map((pattern) => {
    if (typeof pattern === 'function') {
      return pattern;
    }
    if (pattern instanceof RegExp) {
      const regex = new RegExp(pattern);
      return (link) => {
        regex.lastIndex = 0;
        return regex.test(link);
      };
    }
    if (typeof pattern === 'string' && pattern.trim()) {
      const source = pattern.split(/(\*\*|\*|\?)/).map((part) => {
        switch (part) {
          case '**': return '.*';
          case '*': return '[^/]*';
          case '?': return '[^/]';
          default: return part.replace(/[|\\{}()[\]^$+*?.]/g, '\\$&');
        }
      }).join('');
      const regex = new RegExp('^' + source + '$');
      return (link) => regex.test(link);
    }
    throw new TypeError('ignore patterns must be non-empty strings, regular expressions, or functions');
  });

  return (raw, resolved = raw) => matchers.some((matches) =>
    matches(raw) === true || (raw !== resolved && matches(resolved) === true)
  );
}

export async function checkLinksInHtml(
  htmlContent,
  brokenLinksMap,
  baseUrl,
  documentPath,
  checkedLinks = new Map(),
  distPath = '',
  astroConfigRedirects = {},
  logger,
  checkExternalLinks = true,
  trailingSlash = 'ignore',
  externalLinkCache = null,
  base = '',
  requestLimit = pLimit(10),
  isIgnored = () => false,
) {
  const documentUrl = SITE_ORIGIN + baseUrl;
  const root = parse(htmlContent);
  const links = [
    ...root.querySelectorAll('a[href]').map((el) => el.getAttribute('href')),
    ...root.querySelectorAll('img[src]').map((el) => el.getAttribute('src')),
  ];

  const pageLimit = pLimit(10);

  function resolveLink(href, from) {
    try {
      const url = new URL(href, from);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return null;
      }
      if (/^https?:\/\//i.test(href)) {
        return href;
      }
      if (/^[/\\]{2}/.test(href) || url.origin !== SITE_ORIGIN) {
        return url.href;
      }
      return distPath ? url.pathname : href;
    } catch (err) {
      logger.error('Invalid URL in ' + normalizePath(documentPath) + ' ' + href + ' ' + err);
      return null;
    }
  }

  const checkLinkPromises = links.map((link) =>
    pageLimit(async () => {
      const href = link.trim();
      if (!href || href.startsWith('#')) {
        return;
      }

      let fetchLink = resolveLink(href, documentUrl);
      if (fetchLink === null || isIgnored(link, fetchLink)) {
        return;
      }

      // Check redirects with and without base prefix
      const redirectKey = (base && fetchLink.startsWith(base + '/'))
        ? fetchLink.slice(base.length)
        : fetchLink;
      const redirect = astroConfigRedirects[fetchLink] || astroConfigRedirects[redirectKey];
      if (redirect) {
        const destination = typeof redirect === 'string' ? redirect : redirect.destination;
        const redirectUrl = fetchLink.startsWith('/') ? SITE_ORIGIN + fetchLink : fetchLink;
        fetchLink = resolveLink(destination.trim(), redirectUrl);
        if (fetchLink === null) {
          return;
        }
      }

      let check = checkedLinks.get(fetchLink);
      if (!check) {
        if (fetchLink.startsWith('/') && distPath) {
          check = Promise.resolve(checkInternalLink(fetchLink, distPath, trailingSlash, base));
        } else if (!checkExternalLinks || externalLinkCache?.has(fetchLink)) {
          check = Promise.resolve(true);
        } else {
          check = requestLimit(() => checkExternalLink(fetchLink, logger, externalLinkCache));
        }
        checkedLinks.set(fetchLink, check);
      }

      if (!await check) {
        addBrokenLink(brokenLinksMap, documentPath, link, distPath);
      }
    })
  );

  await Promise.all(checkLinkPromises);
}

function isWithinOutput(distPath, candidate) {
  const relative = path.relative(distPath, candidate);
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

// distPath is the canonical build directory.
export function resolveOutputPath(distPath, candidate) {
  if (!isWithinOutput(distPath, candidate)) {
    return null;
  }
  try {
    const resolved = fs.realpathSync.native(candidate);
    return isWithinOutput(distPath, resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function checkInternalLink(link, distPath, trailingSlash, base) {
  let relativePath = link;
  if (base && relativePath.startsWith(base + '/')) {
    relativePath = relativePath.slice(base.length);
  } else if (base && relativePath === base) {
    relativePath = '/';
  }

  if (trailingSlash === 'always' && !/\/$|\.[a-z0-9]+$/i.test(link)) {
    return false;
  }
  if (trailingSlash === 'never' && link !== '/' && link.endsWith('/')) {
    return false;
  }

  const possiblePaths = [
    path.join(distPath, relativePath),
    path.join(distPath, relativePath, 'index.html'),
    path.join(distPath, `${relativePath}.html`),
  ];
  return possiblePaths.some((candidate) => resolveOutputPath(distPath, candidate) !== null);
}

async function checkExternalLink(link, logger, cache) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(link, {
        method: 'GET',
        signal: AbortSignal.timeout(3000),
      });
      // Only the HTTP status is needed. Release the body without buffering it.
      await response.body?.cancel().catch(() => {});
      if (!response.ok) {
        logger.error(`${response.status} Error fetching ${link}`);
        return false;
      }
      cache?.set(link, {
        status: 'ok',
        statusCode: response.status,
        timestamp: new Date().toISOString(),
      });
      return true;
    } catch (error) {
      const code = error.cause?.code ?? error.errno ?? error.code;
      logger.error(`${code ?? error.name} error fetching ${link}`);
      if (attempt === 2 || (code !== 'ECONNRESET' && error.name !== 'TimeoutError')) {
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

function normalizePath(p) {
  p = p.toString();
  // Remove query parameters and fragments
  p = p.split('?')[0].split('#')[0];

  // Remove '/index.html' or '.html' suffixes
  if (p.endsWith('/index.html')) {
    p = p.slice(0, -'index.html'.length);
  } else if (p.endsWith('.html')) {
    p = p.slice(0, -'.html'.length);
  }

  // Ensure leading '/'
  if (!p.startsWith('/')) {
    p = '/' + p;
  }

  return p;
}

export function normalizeHtmlFilePath(filePath, distPath = '') {
  const relativePath = distPath ? path.relative(distPath, filePath) : filePath;
  return normalizePath(relativePath.split(path.sep).join('/'));
}

function addBrokenLink(brokenLinksMap, documentPath, brokenLink, distPath) {
  documentPath = normalizeHtmlFilePath(documentPath, distPath);
  if (!brokenLinksMap.has(brokenLink)) {
    brokenLinksMap.set(brokenLink, new Set());
  }
  brokenLinksMap.get(brokenLink).add(documentPath);
}
