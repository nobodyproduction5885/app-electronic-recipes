# Electronic Recipes

**Side project** · Source under review

Plan hobby electronics builds and record parts, alternatives and outcomes.

[Current scope](docs/STATUS.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Notices](THIRD-PARTY-NOTICES.md)

## Try a small example

Start with [`fixtures/demo-stock.json`](fixtures/demo-stock.json).

Compare a part identifier and unit against a draft recipe before recording a build. Review the [inventory exchange](docs/CONTRACTS.md) and keep unapproved imports as drafts.

## Scope and data

Treat imported AI recipes as drafts. Matching part labels cannot establish electrical compatibility. Live inventory exchange still needs qualification.

Use fictional inputs in a separate workspace. Keep credentials, personal data, exports and backups outside the checkout.

## Check the source

Use Node 24.18 or a compatible later 24.x release and npm. See [package scripts](package.json) for the available checks. Start in a clean checkout at the repository root.

```sh
npm ci --ignore-scripts
npm run build
```

These checks cover selected components. See [validation boundaries](docs/STATUS.md) before using the results to assess a release.

## License

[Source-available evaluation](LICENSE) applies to the original project material. Third-party components retain their own terms.
