# npm publishing

The package uses npm Trusted Publishing. Configure a GitHub Actions trusted publisher for the npm package `astro-broken-links-checker` with organization `imazen`, repository `astro-broken-link-checker`, and workflow `ci.yml`. Leave the environment blank. The workflow uses OIDC and needs no npm token.

1. Update the package version and changelog, and verify the tests and `npm pack --dry-run`.
2. After the release commit lands, create and push an annotated tag matching the package version, such as `v1.1.1`.
   If a draft already has a public tag and needs a newer commit, tag the new commit with the same version and `+release` suffix, then update the draft to use that tag. npm uses the version in `package.json`.
3. Wait for the tag's CI checks to pass. After release approval, publish a GitHub Release for the tag with its changelog entry.
4. The release event runs the tests and publishes to npm after they pass. Verify with `npm view astro-broken-links-checker@<version> version`.

Branch and tag pushes run tests. Publishing a non-prerelease GitHub Release triggers npm publication.
