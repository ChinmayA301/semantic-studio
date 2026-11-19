# GTA Creator Desk surface brief

## Scope and direction

The `/creator/` route is an Operate surface for GTA players turning gameplay recaps into shareable parody cards. It extends the [Semantic Studio light workbench](../DESIGN.md) with a pale canvas, flat white panels, Avenir Next, graphite text, and indigo controls. The first desktop viewport pairs the composer with the actual export preview and opens with a labeled sample. The visual reveal comes from seeing a familiar gameplay moment rendered as a fictional front page or case file.

## Composition and behavior

- **Breaking News** takes a creator credit, district, category, short recap, and optional image. Generate bulletin renders a category-based headline with the supplied recap. Download PNG exports the preview. Remix link shares the bulletin text fields through the URL fragment. Uploaded images remain in the editing session.
- **Criminal Records** adds fictional incidents to a named profile and displays newest-first arrest history. Gameplay categories contribute heat and fictional bounty. Cumulative heat determines rank and wanted stars. Most wanted orders profiles on the current device by bounty, then alias. Wanted poster, Arrest record, and Mugshot render the same dossier in different formats. The record card summarizes the latest incident, and JSON import and export carry the full history for each profile.
- **Preview** uses the same 1080 × 1350 canvas as the download. Its visible caption and accessible image label transcribe the main content. Sample labels distinguish example output from user-created output, and the Semantic Studio trace exposes the behavior transitions in a disclosure beneath the export actions.
- **Layout** places the editor and slightly wider preview side by side on desktop. At 760px and below they stack editor-first, action rows wrap, and the canvas scales within its stage. White panels and fine rules group the controls. Pale indigo pressed states, an active underline on the mode switch, and a visible keyboard outline communicate selection and focus. The only raised element is the export preview on its neutral stage.

## Art direction

Cards use Georgia headlines, compact sans-serif labels, editorial rules, and a cropped image. Breaking News uses dark teal, cream type, warm orange accents, and an original nighttime oceanfront scene. Records use parchment, dark ink, rust accents, and an original fictional booking portrait. Mugshot enlarges the crop and adds a booking-photo strip. Keep these palettes, the serif masthead, and the imagery in the cards and their previews. Retain the workbench UI for editing, records management, and inspection. Every export carries a fictional gameplay and fan-parody footer.

## Evidence and limits

This brief was checked against [the page](../micro-apps/gta/index.html), [the stylesheet](../micro-apps/gta/app.css), [the interactions](../micro-apps/gta/app.ts), [the behavior rules](../micro-apps/gta/behavior.ts), and [the canvas renderer](../micro-apps/gta/card.ts). The finish captures show Breaking News at 1440px and Criminal Records at 390px. Profile persistence depends on browser storage in the current context. JSON export provides a portable copy when storage is restricted.

The scoped detector reported eight color and eleven type-size advisories in the surface stylesheet. The brief records the interface and card treatments as local design choices. Their literal values and export art stay outside the shared token system.
