# Changelog

## [1.1.1]

- Fix pnpm installation by removing the dependency chain that pulled in `fastq` (#53). The checker runs on Node.js 18 again.
- Document the existing default of `checkExternalLinks: true` (#38) and use the disk cache when external checks are enabled by default.
- Share a single in-flight check for each external URL across pages (#36), cap concurrent requests across the whole build, and release response bodies once the status is known.
- Resolve relative links under Astro's configured base path, handle protocol-relative URLs, and skip non-HTTP schemes.
- Test Astro 4, 5, and 6. Publishing now starts from a GitHub Release for a verified tag.
