# GTA Creator Desk

A fan-made Semantic Studio experiment for fictional GTA VI gameplay. [Open the hosted Creator Desk](https://gta-creator-desk.chinmayarora2001.chatgpt.site). The desk offers two modes.

- **Breaking News** turns a short gameplay recap and district into a Vice City News Network card. Download the 1080 × 1350 PNG or share a remix link. The recipient can edit the recap and export their own version.
- **Criminal Records** accumulates incidents under a fictional alias. Four incident categories assign absurd charges, fictional bounties and heat. The same dossier can produce a wanted poster, an arrest record card or a mugshot. The full history and ranking are in the desk, and record archives can be exported as JSON and imported on another device.

The ranked list reflects profiles saved in this browser on this site. In the standalone build, profiles persist on the same browser and origin. An embedded host can restrict browser storage, so use the archive export when prompted. Fictional bounty and rank are derived from the validated incident history. Gameplay images stay in the browser and are included only in the current image export. Remix links carry bulletin text and settings in the URL fragment. They exclude images and criminal histories.

## Studio integration

Open **GTA Creator Desk** under **Starting points**, or visit `/creator/` in the Studio dev or preview server. The included semantic trace displays accepted domain transitions. Breaking News uses the original `creator.news-card` behavior and records the transition from render requested to ready. Criminal Records validates and replays `creator.criminal-record` events to compute each dossier. The build precompiles JSON Schema validators so the same decisions run in a browser without dynamic code generation.

`npm run build` emits `dist/creator/index.html`. To publish or copy only this app, `npm run micro:build:gta` writes `work/gta-creator.html`. The output is a self-contained static HTML file. It also fits the [micro-app host](../../micro-host/README.md), where it can be assigned a temporary link. Host a standalone copy at an HTTPS origin for browser clipboard access and remix links.

## Artwork

Original raster images were generated with the built-in ImageGen tool, then resized and converted to JPEG for the self-contained browser build.

- [Street illustration](assets/oceanfront.jpg). Prompt requested a wide fictional Florida coastal intersection at night, a stalled turquoise sedan, palm trees and wet asphalt with warm orange and mint illumination. It excluded logos, text, people, violence, real landmarks and game-specific assets.
- [Fictional booking portrait](assets/portrait.jpg). Prompt requested a centered fictional adult in a dark rust work jacket against a faded olive studio backdrop with soft height lines. It excluded words, logos, injuries and likenesses of real people or proprietary characters.
