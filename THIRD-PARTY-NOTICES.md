# Third-party notices

No third-party runtime JavaScript libraries, fonts or executables are bundled. The app uses the separately installed Node.js runtime and its built-in SQLite implementation. Those are not redistributed in this source ZIP.

Development-only lockfile entries: TypeScript 5.8.3 (Apache-2.0), @types/node 22.15.33 (MIT), and transitive undici-types 6.21.0 (MIT). These packages are not bundled; their notices accompany their registry distributions. Actual package metadata and integrity values are retained in package-lock.json.

The optional browser tests use separately provisioned Python Playwright and an installed browser; neither is bundled. The visual fixture uses only product-owned UI and synthetic data. Product SVG icons and circuit illustrations were authored for this application. No image-generation concept or screenshot is used as an interactive UI.
