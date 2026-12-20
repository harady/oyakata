# Code signing policy

The Windows installer of Oyakata is not code-signed yet. When we start signing it, we will follow this policy. The macOS app is signed with a Developer ID certificate and notarized by Apple.

## What is signed

Only Oyakata's own Windows installer and app, built from the source in this repository. The [release workflow](../.github/workflows/release.yml) builds them on GitHub Actions from a commit on the main branch, and only that build is sent for signing. Programs Oyakata runs but does not build, such as the agent CLIs and git, are not signed by this project.

## Who does what

- **Committers and reviewers:** [the maintainers](https://github.com/harady). A change from anyone else comes as a pull request, and a maintainer reviews it before it is merged.
- **Approvers:** [the maintainers](https://github.com/harady). Every signing request is approved by hand: for each release, one for the app's own programs and one for the installer made from them.

Everyone in these roles uses multi-factor authentication for GitHub.

## Privacy

[Privacy](privacy.md) lists everything Oyakata sends over the network, and how to turn off what can be turned off.
