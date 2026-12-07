# Changelog

## [2.0.0]

- Support Astro 7, tested with Astro 7.4.14. Requires Node.js 22.23.4 or later. Astro 4, 5, and 6 remain in the compatibility matrix.
- External checking is opt-in. Set `checkExternalLinks: true` to retain the 1.x default.
- Add `ignore` for links that only exist after deployment. It accepts string patterns, regular expressions, predicates, or a list of patterns (#39, #54).
- Resolve relative redirects from the redirect source. Build-output containment is defense in depth for typical Astro builds and matters when redirect or symlink data comes from contributors who cannot run build code.

## [1.1.1]

- Fix pnpm installation by removing the dependency chain that pulled in `fastq` (#53). The checker runs on Node.js 18 again.
- Document the existing default of `checkExternalLinks: true` (#38) and use the disk cache when external checks are enabled by default.
- Share a single in-flight check for each external URL across pages (#36), cap concurrent requests across the whole build, and release response bodies once the status is known.
- Resolve relative links under Astro's configured base path, handle protocol-relative URLs, and skip non-HTTP schemes.
- Test Astro 4, 5, and 6. Publishing now starts from a GitHub Release for a verified tag.
