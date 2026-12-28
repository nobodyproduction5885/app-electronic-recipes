# Electronic Recipes · Current scope

Plan hobby electronics builds and record parts, alternatives and outcomes.

Treat imported AI recipes as drafts. Matching part labels cannot establish electrical compatibility. Live inventory exchange still needs qualification.

## Validation boundaries

Start with the [source instructions](../README.md) and the [example or implementation](../fixtures/demo-stock.json). Compare the observed result with the expected behavior before relying on it.

Run `python scripts/check-public-source.py` with Python 3.10 or later for an offline link and inventory check. It does not install dependencies, start a service or validate application behavior.

## Roadmap and limits

The status labels below come from source or project notes. A TODO records an idea without a delivery date or commitment.

- **Unverified** · A real exchange with an inventory producer has yet to be qualified. [Source](../src/interfaces/web/integrations.ts)

## Test references

- [`tests/application.test.mjs`](../tests/application.test.mjs)
- [`tests/domain.test.mjs`](../tests/domain.test.mjs)
- [`tests/interfaces.test.mjs`](../tests/interfaces.test.mjs)

## Reporting results

Record the commit, operating system, tool versions, exact command and observed output. Distinguish source checks from interactive use, installation and release qualification. Mark checks that require unavailable inputs as unverified.
