# Releasing

A release publishes `@cavelon/cli` to npm through
`.github/workflows/release.yml`: a `v*` tag starts it, npm's trusted publishing
(OIDC, no stored token) lets it only *stage* the version, and a maintainer
approves the staged version with two-factor authentication. No token is created
or typed for it anywhere.

The same run then builds the standalone executables, attests them, and
creates the GitHub release that the one-line install downloads from: the five
executables, the two Framework PDFs, `checksums.txt`, `install.sh` and `install.ps1`. It adds the
[offline bundle](docs/offline-bundle.md) (`cavelon-bundle-X.Y.Z.tar.gz`, its
manifest, and their Sigstore signatures, signed keylessly as this workflow, so
no signing secret exists), publishes the PyPI package `cavelon` (one wheel per
executable), updates the Homebrew tap and writes the winget manifest when
those are set up
([One-time setup](#one-time-setup)). Unlike npm, PyPI has no staging: the
wheels are public as soon as the `pypi` job uploads them, so pushing the tag is
the approval there.

The same run renders the plugin packages for Cursor, VS Code with GitHub
Copilot, Kiro and Gemini CLI, and the marketplace for Claude Code and Codex
offline, from `plugin/` (`packaging/plugins.mjs`), and attaches them to the
release with `checksums-plugins.txt` and their provenance
([Install the kit in your coding agent](docs/install/README.md#the-packages)).

The CLI, the skills and the plugin share one version.

## Steps

1. **Open a release pull request** that:
   - sets the new version in `cli/package.json` (and runs
     `npm install --package-lock-only --ignore-scripts` for the lockfile), both
     plugin manifests, `.claude-plugin/marketplace.json` and
     `CAVELON_PLUGIN_VERSION` in `plugin/.mcp.json` (the plugin's version that
     `cavelon mcp` compares with the latest release), which the tests hold in
     step;
   - for a new minor version, updates the MCP entry's release-line pin
     in `plugin/.mcp.json` and `cli/src/mcp-command.ts`, and adds the line it
     leaves to `EARLIER_RELEASE_LINES` there, so `setup` and `init --update`
     move entries of that line and `setup --remove` takes them out; the tests
     check both;
   - turns `CHANGELOG.md`'s **Unreleased** section into the new version, with
     the release date.
2. **Complete live acceptance and get maintainer approval.** Follow the
   [contributor live-check guide](docs/contributing/live-checks.md)
   for the release's live acceptance checks. For the KB order changes, complete
   the [package format and reading pointer checklist](docs/contributing/live-checks.md#kb-order-writes-on-test)
   on Test once the platform candidate is deployed. Attach the target, candidate and
   deployment provenance, results and any blocked checks to the release issue.
   After approval, squash-merge the PR and note its commit on `main`:

   ```bash
   git fetch origin && git log -1 --format='%H %s' origin/main
   ```

3. **Wait for CI on the push to `main`, then tag that commit.** The stable
   check to require on `main` is **CI passed**. It checks every CI job on
   pull requests and pushes, so changing a matrix needs no ruleset update.
   Only repository admins may create `v*` tags:

   ```bash
   git tag vX.Y.Z <merge commit> && git push origin vX.Y.Z
   ```

   The tag must equal `v` + `cli/package.json`'s version; the workflow stops
   otherwise.
4. **Watch the Release workflow.** Before any publishing or signing,
   `require-ci` checks that the tagged commit is on `main` and that its exact
   `ci.yml` push run and every job succeeded. A pull request or manual WinGet
   run cannot qualify. It waits up to 40 minutes for pending CI and stops
   immediately for missing, failed, cancelled or skipped checks.

   If CI was still running, re-run Release once it passes. For a transient
   failure, re-run the original push CI first. Only the latest result counts.
   If the run is missing, check the push in Actions. If a fix or a new push
   is needed, merge it and tag a new version after CI passes.

   `verify` runs typecheck, lint, tests and the
   build on the tagged commit; `stage-npm` (environment `release`) runs
   `npm stage publish --access public`. Then `executables` builds each
   executable on its platform, signs it where signing is configured, and
   runs its smoke test; `attest` writes `checksums.txt` and the build
   provenance attestations; `github-release` creates the release (a re-run
   replaces its files); `offline-bundle`, `pypi`, `homebrew` and `winget`
   follow. Beside them, `plugin-packages` renders and attests the plugin
   packages (artifacts `plugin-package-agent-plugins`, `plugin-package-gemini`
   and `plugin-package-marketplace`), and `plugin-packages-release` attaches
   them to the release once it exists. `offline-bundle` waits for both
   `github-release` and `plugin-packages`, builds the bundle from the release's
   executables and the offline variant of the plugin packages, which it renders
   itself (`packaging/bundle/build-bundle.mjs`), signs the bundle and its
   manifest with `cosign sign-blob` (Sigstore keyless, bundle format), verifies
   both against this workflow's identity, attests them, and adds the four files
   to the release (a re-run replaces them). `pypi` builds
   the wheels from the release's executables
   (`packaging/pypi/build_wheels.py`) and uploads them through PyPI's trusted
   publishing, with attestations. A re-run cannot replace a file PyPI already
   holds.
5. **Approve the staged version** with an npm account that owns `@cavelon/cli`
   (two-factor authentication), on npmjs.com or with npm 11.16 or newer:

   ```bash
   npm login
   npm stage list @cavelon/cli          # the stage id of the new version
   npm stage view <stage-id>            # optional: what was staged
   npm stage download <stage-id>        # optional: the tarball, to inspect
   npm stage approve <stage-id>         # asks for the one-time code
   ```

   If the staged version is wrong, `npm stage reject <stage-id>` removes it;
   fix, merge, and tag the next patch version.
6. **Check the published package** shows the new version as `latest`, with
   provenance:

   ```bash
   npm view @cavelon/cli version dist-tags
   npm view @cavelon/cli@X.Y.Z dist.attestations --json   # "provenance": { "predicateType": "https://slsa.dev/provenance/v1" }
   npx -y @cavelon/cli@X.Y.Z --version
   ```

7. **Check the GitHub release** has the five executables, `checksums.txt`,
   `install.sh` and `install.ps1`, both Framework PDF guides, the plugin packages
   (`cavelon-agent-plugin.tar.gz`, `cavelon-agent-plugin-windows.tar.gz`,
   `darwin.`, `linux.` and `win32.cavelon-gemini-extension.tar.gz`,
   `cavelon-marketplace.tar.gz`) with `checksums-plugins.txt`, and that an
   executable's provenance checks out:

   ```bash
   gh release view vX.Y.Z --json assets --jq '.assets[].name'
   gh release download vX.Y.Z -p cavelon-linux-x64 && gh attestation verify cavelon-linux-x64 --repo goodguys-gmbh/cavelon-dev-kit
   gh release download vX.Y.Z -p 'Cavelon-Framework-*-Guide.pdf' -p checksums.txt
   for guide in Cavelon-Framework-Developer-Guide.pdf Cavelon-Framework-Visual-Guide.pdf; do
     sha256sum "$guide" | grep -Fx -f - checksums.txt
     gh attestation verify "$guide" --repo goodguys-gmbh/cavelon-dev-kit
   done
   ```

   Gemini CLI installs its extension from the release by the asset's platform
   prefix; check it in a throwaway home:

   ```bash
   HOME="$(mktemp -d)" npx -y @google/gemini-cli extensions install https://github.com/goodguys-gmbh/cavelon-dev-kit --ref vX.Y.Z --consent
   ```

   It also has the offline bundle, its manifest and their `.sigstore.json`
   signatures, and the bundle verifies as [docs/offline-bundle.md](docs/offline-bundle.md)
   says, against this workflow's identity:

   ```bash
   gh release download vX.Y.Z -p 'cavelon-bundle-*'
   cosign verify-blob cavelon-bundle-X.Y.Z.tar.gz \
     --bundle cavelon-bundle-X.Y.Z.tar.gz.sigstore.json \
     --certificate-identity https://github.com/goodguys-gmbh/cavelon-dev-kit/.github/workflows/release.yml@refs/tags/vX.Y.Z \
     --certificate-oidc-issuer https://token.actions.githubusercontent.com
   tar -tzf cavelon-bundle-X.Y.Z.tar.gz | head    # cavelon-bundle-X.Y.Z/ and its files
   ```

8. **Check the PyPI release** has a wheel for each executable and runs:

   ```bash
   curl -s https://pypi.org/pypi/cavelon/X.Y.Z/json | jq -r '.urls[].filename'
   uvx cavelon@X.Y.Z --version                         # names "uvx" as the install method
   ```

   A wrong release cannot be replaced, only yanked (it stays installable by
   its exact version, but `pip`, `uv` and `pipx` no longer pick it): on
   pypi.org, Manage project → Releases → the version → Options → Yank. Then
   fix, merge, and tag the next patch version.
9. **Submit the winget manifest** once winget is set up: download the run's
   `winget-manifest` artifact and submit it ([winget](#winget)).
10. **Check it on a clean machine:** the one-line install (macOS, Linux and
    Windows), `npx -y @cavelon/cli whoami`, `uvx cavelon whoami` and the plugin
    installed from the marketplace answer against an instance, and the
    [getting-started tutorial](docs/getting-started.md) runs as written.

## One-time setup

Until these are set up, the release workflow skips the step and says so; the
executables are released unsigned, and the docs say what users see then.
Secrets and signing configuration go into the `release` environment (Settings → Environments →
`release`), which accepts only `v*` tags, so no branch's workflow can read them;
the names that are not secret go into its variables.

### macOS signing and notarisation

Needs an Apple Developer Program membership of the company and a
**Developer ID Application** certificate.

| Name | Kind | What |
|---|---|---|
| `MACOS_CERTIFICATE_P12` | secret | the certificate with its private key, exported as `.p12`, base64-encoded (`base64 -i cert.p12`) |
| `MACOS_CERTIFICATE_PASSWORD` | secret | the `.p12`'s password |
| `MACOS_SIGNING_IDENTITY` | variable | the certificate's name, such as `Developer ID Application: <company> (<team id>)` |
| `APPLE_API_KEY_P8` | secret | an App Store Connect API key (role Developer) for `notarytool`, the `.p8` file base64-encoded |
| `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID` | variables | that key's id and its issuer id |

The workflow signs with the hardened runtime and the entitlements in
`packaging/macos/entitlements.plist` (Bun's runtime compiles JavaScript at run
time and loads the credential store binding it carries), checks the
signature, and notarises. A bare executable cannot be stapled; Gatekeeper
looks the notarisation up online the first time.

### Windows signing

Set up for [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/)
(formerly Trusted Signing): an Azure subscription, a signing account, an
identity validation of the company and a public-trust certificate profile, and
an app registration that holds **Artifact Signing Certificate Profile Signer**
on that certificate profile. Keep the signing role scoped to the profile;
the release identity needs no subscription Contributor or Owner role.

Use Microsoft's recommended [OpenID Connect authentication](https://github.com/Azure/artifact-signing-action/blob/main/docs/OIDC.md):

1. Complete company identity validation and create a **Public Trust** certificate
   profile using that validated identity.
2. Create a single-tenant Entra app registration and a federated credential for
   GitHub Actions. Select repository `goodguys-gmbh/cavelon-dev-kit`, entity type
   **Environment**, and environment `release`. Before saving, get the exact
   subject from this repository's published OIDC prefix:

   ```bash
   gh api repos/goodguys-gmbh/cavelon-dev-kit/actions/oidc/customization/sub \
     --jq '(.sub_claim_prefix // error("Inspect the release login diagnostics for the subject")) + ":environment:release"'
   ```

   This repository uses [immutable subject claims](https://docs.github.com/en/actions/reference/security/oidc#immutable-subject-claims):
   `repo:OWNER@OWNER-ID/REPO@REPO-ID:environment:release`. Azure's GitHub form
   may generate the older name-only subject; replace it with the exact value
   above. For a repository using the older format, its prefix is
   `repo:OWNER/REPO`. If the API does not publish a prefix, inspect the Azure
   login step's **Federated token details → subject claim**, without printing
   the raw token. An `AADSTS700213` login failure means these exact values do
   not match; correct the existing federated credential rather than disabling
   immutable claims or using a wildcard.

   Keep issuer `https://token.actions.githubusercontent.com` and audience
   `api://AzureADTokenExchange`. No client secret or delegated API permission
   is needed for this exchange.
3. Assign the profile-scoped signer role to that app's service principal. This
   permits signing with that profile, not account or subscription administration.
4. Set the following variables in GitHub's `release` environment. Keep its
   existing `v*` tag-only policy and the admin-only release-tag ruleset.

| Name | Kind | What |
|---|---|---|
| `AZURE_SIGNING_AUTH` | variable | `oidc` for the federated release identity |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` | variables | the app registration's directory and client id |
| `AZURE_SIGNING_ENDPOINT` | variable | the signing account's endpoint, such as `https://weu.codesigning.azure.net/` |
| `AZURE_SIGNING_ACCOUNT`, `AZURE_CERTIFICATE_PROFILE` | variables | the signing account's and the certificate profile's names |

The Windows job obtains a short-lived token with the pinned Azure login action
and signs through its Azure CLI credential. Login allows no visible subscription
because the app has only the profile's data-plane role. Account metadata is
masked before login/signing, and login cleanup remains enabled. Setting `oidc`
with missing configuration fails the release rather than silently skipping
signing. An unset signing configuration continues to produce unsigned builds.

Existing installations using `AZURE_CLIENT_SECRET` in the `release` environment
keep working with `AZURE_SIGNING_AUTH` unset or set to `secret`. An explicit
`oidc` selection does not use that secret, even if one remains configured.

Verify an actual Windows build in the next authorized release: the workflow
requires a valid Authenticode signature and records its certificate details.
Record the verified publisher and the released artifact's hash; identity
validation and configuration tests alone do not prove a signed executable.
Previous unsigned downloads are not changed by enabling signing.

A certificate from another authority lives in a hardware token or a cloud HSM
since 2023; replace the signing step with that provider's tool then.

### Homebrew tap

1. Create the public repository `goodguys-gmbh/homebrew-cavelon` with a
   `README.md` and an empty `Formula/` folder. Users then install with
   `brew install goodguys-gmbh/cavelon/cavelon`.
2. Create a fine-grained personal access token (or a GitHub App token) with
   **Contents: read and write** on that repository only, and store it as the
   secret `HOMEBREW_TAP_TOKEN` of the `release` environment.
3. The next release writes `Formula/cavelon.rb` (`packaging/render.mjs
   homebrew`) and pushes it. To publish the current release right away, put
   its `checksums.txt` into `release/`, run that script from the repository's
   root at the release's tag, and commit `packaging-out/homebrew/Formula/cavelon.rb`
   to the tap by hand.
4. Announce it: the changelog, and in `docs/installation.md` drop the note that
   the tap is being prepared.

**Set up on 2026-10-04.** The tap exists and the token is in place: a
fine-grained token named `homebrew-cavelon release`, owned by `goodguys-gmbh`,
limited to that repository, which **expires on 2027-10-05** (the organisation
allows at most 366 days). After that date the `homebrew` job fails to push and
the formula stays on the last version, while the rest of the release still
succeeds. Before then, create a new token the same way and replace the secret
`HOMEBREW_TAP_TOKEN`; the reminder is the issue "Renew HOMEBREW_TAP_TOKEN before
2027-10-05". A failed `homebrew` job in a release run means the same.

### PyPI

**Set up on 2026-10-03.** The project `cavelon` is owned by the company's PyPI
account (two-factor authentication) and holds a placeholder `0.0.0`. Its
trusted publisher is this repository, workflow `release.yml`, environment
`release`, so the `pypi` job needs no token; none is stored anywhere. Adding a
second owner on pypi.org keeps the project from hanging on one person.

`packaging/pypi/build_wheels.py` writes one wheel per release executable, each
carrying it as the script `cavelon` (the way ruff and uv ship theirs) and
tagged for what it needs: `manylinux_2_17` for both Linux builds (they use
glibc symbols up to 2.17), `macosx_13_0` for both macOS builds (their
`LC_BUILD_VERSION` minimum) and `win_amd64`. Check those minimums again when
`cli/.bun-version` moves to a new Bun release, and run the script on a folder
of executables to try it:

```bash
python3 -I packaging/pypi/build_wheels.py release X.Y.Z dist   # release/: the executables
```

A pre-release version (`X.Y.Z-rc.N`) becomes PEP 440's `X.Y.ZrcN`. There is no
source distribution: a platform without a wheel gets "no matching
distribution" rather than a package that cannot run.

### winget

The release workflow writes the manifest for each version
(`manifests/g/goodguys/Cavelon/<version>/`, `packaging/render.mjs winget`) and
validates, installs and uninstalls it on native Windows before keeping it as
the run's `winget-manifest` artifact. The smoke test checks the installed
command's exact hash, version and recognized install method. CI runs this
against its candidate executable served over loopback; release checks use the
published HTTPS asset. A separate CI job also qualifies the latest published
release over HTTPS, retaining its exact manifests for upstream submission.
The package identifier is
`goodguys.Cavelon`; change `WINGET_ID` in `packaging/render.mjs` before the
first submission if you want another.

The generator uses schema 1.12.0, recommended by the community repository's
[PR template](https://github.com/microsoft/winget-pkgs/blob/master/.github/PULL_REQUEST_TEMPLATE.md).
Portable EXEs do not have the mandatory MSIX signing requirement; signing is
still useful, but does not have to block the first submission. Microsoft runs
its own security and installation checks and controls acceptance. Keep winget
marked pending in user documentation until the upstream manifest is accepted
and `winget install --id goodguys.Cavelon --exact` works from the public source.

After Microsoft's manifest PR is merged and published, run the public-source
consumer check from GitHub Actions with **CI → Run workflow**, leaving
`public_source` enabled, or with GitHub CLI:

```bash
gh workflow run ci.yml --repo goodguys-gmbh/cavelon-dev-kit --ref main -f public_source=true
```

Manual dispatch runs only the published WinGet check. It updates the community
source and installs by package ID and exact released version, without enabling
local manifests, then verifies the command's hash, version and install method
and uninstalls it. The `winget-published-qualification` artifact records the
actual install command and `public_source_qualified: true` only after every
check passes. Record this run and its installed version before closing the
distribution issue or advertising WinGet availability.

1. Check it on Windows: `winget validate --manifest <folder>`, and
   `winget install --manifest <folder>` after
   `winget settings --enable LocalManifestFiles`.
2. Submit it as a pull request to
   [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs), adding
   the folder under `manifests/`, or with
   [wingetcreate](https://github.com/microsoft/winget-create):
   `wingetcreate submit <folder>`. Microsoft's validation runs on the pull
   request; the first one is reviewed by a person.
3. For later versions, `wingetcreate update goodguys.Cavelon --version X.Y.Z
   --urls <the release's cavelon-windows-x64.exe URL> --submit` does the same.
   An unsigned executable may be held up by the validation's SmartScreen
   check; a passing local test does not guarantee repository acceptance.
