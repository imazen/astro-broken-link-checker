# Astro Broken Links Checker

An Astro integration that checks for broken links in your website during static builds. It validates internal links (and optionally external ones), logging any broken links to both the console and a file.

## Installation

```bash
npm install astro-broken-links-checker
```

Then add it to your `astro.config.mjs`:

```js
import { defineConfig } from 'astro/config';
import astroBrokenLinksChecker from 'astro-broken-links-checker';

export default defineConfig({
  integrations: [
    astroBrokenLinksChecker({
          checkExternalLinks: true, // default: true; set false for offline checks
      throwError: true,         // default: false
    }),
  ],
});
```

## Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `checkExternalLinks` | `boolean` | `true` | Check external (HTTP/HTTPS) links. Set to `false` to check only files in the build output. |
| `cacheExternalLinks` | `boolean` | `true` | Cache verified external links to disk to speed up subsequent builds. |
| `throwError` | `boolean` | `false` | Fail the build if any broken links are found. |
| `linkCheckerDir` | `string` | `'.link-checker'` | Directory for cache and log files. |

## Features

- **Checks `<a href>` and `<img src>`** references in all built HTML pages.
- **Deduplication**: Each unique link is checked only once across all pages.
- **Parallel processing**: Each build checks up to 50 pages and makes up to 10 HTTP requests concurrently.
- **Base path support**: Respects Astro's `base` config, stripping the prefix before checking file existence.
- **Redirect awareness**: Follows redirects defined in `astro.config.mjs`.
- **Trailing slash enforcement**: Respects Astro's `trailingSlash` setting and flags links that violate it.
- **Timeouts and retries**: External requests have a 3-second timeout per attempt. Connection resets and timeouts get up to three total attempts with exponential backoff.
- **Disk caching**: Verified external links are cached to `.link-checker/verified-external-links.tsv`. Commit this file to skip re-checking on CI.

## Output

The integration creates a `.link-checker` directory containing:

- **`verified-external-links.tsv`** — Cache of verified external links (TSV: URL, status, statusCode, timestamp). **Commit this to git** to avoid re-checking on CI.
- **`broken-links.log`** — Broken links found during the build (gitignored automatically).

## Compatibility

- **Node.js**: 18+
- **Astro**: 4.x, 5.x, and 6.x. Use the Node.js version required by your Astro release.

## License

[Apache-2.0](LICENSE)
