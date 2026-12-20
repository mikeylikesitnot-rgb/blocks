# BLK-115 Public site kit (`@mn/blocks/site`)

Status: shipped in v0.111.0.

## Story

As the owner, I want landing-page sections in Blocks styling, so public pages are put together from parts and not written from scratch.

## Decisions (asked up front)

- All 11 parts in one release.
- Shaped for generic app and product pages; business sites take them through props later.
- Separate `@mn/blocks/site.css`, loaded after tokens.css and kit.css, with `--mk-site-*` size tokens.
- Sticky header with a border once scrolled; every part is plain semantic HTML (server rendering), only the header menus need script.

## Acceptance criteria

1. SiteHeader: brand, links, grouped mega panels, up to two buttons; panels open on hover or click (click only on touch), arrow keys, Esc and focus return; under 900px a full-screen menu that drills into a group with Back; sticky with a border once scrolled; current page marked; links work without script.
2. Hero (centre or split, media), FeatureGrid (2–4 columns), CtaBand (brand colour or tint).
3. LogoStrip (greyed until hovered), Stats, Testimonials (stars read out), Faq on Accordion.
4. Pricing: Monthly/Yearly switch (Segmented) when prices differ, highlighted plan with badge, check and cross features, stacked on phones.
5. SiteFooter: columns, brand and blurb, social links, small print; columns fold on phones. Section wrapper.
6. Plain HTML, tokens only (premium.css applies), a demo page from these alone with nothing scrolling sideways at 390px; checked at 390px and 1280px in light and dark; tests, catalog, types, README.

## Answers to the open questions

- Panels open on hover after 120ms with a mouse and close 250ms after it leaves; taps never hover-open.
- Prices are text, so apps format their own currency.
- The demo is a made-up product ("Lotbook") with made-up dealer names as text marks.

## Built

- `src/site/` (Section and SiteLink, SiteHeader, SiteFooter, Hero, FeatureGrid, LogoStrip, Stats, Testimonials, Pricing, Faq, CtaBand) and `src/site/site.css`.
- Mega panels are Popovers (top layer, Esc and outside handled there); the phone menu is a portal with aria-modal, Tab kept inside, the page scroll locked, Esc backing out a level before closing.
- Footer columns use real `hidden` lists toggled by buttons on phones; without script, or wider than 640px, they are all open.
- On the brand colour, CtaBand turns primary buttons light and secondary ones into outlines.

## Not doing

Router, forms (newsletter, contact), scroll animations, bundled images, blog or article layouts. Without script the phone menu button does nothing; the footer carries the same links.

## Review fixes

- A press on a panel's padding (focus going nowhere) no longer closes it; the ↓ focus timer is cleared on unmount.
- Widening past 900px with the phone menu open puts focus on the brand link; a button in the phone menu closes it first, so a Modal or toast it opens isn't drawn under it.
- 900–1023px keeps only the last header action beside the links.
- Stars are whole (4.5 shows and reads as 5); a plan with no price shows no "/month"; plan buttons are described by their plan's name.
- Footer and bottom-row links are 32px tall; social links say they open a new tab; text social links use body size.
- The phone menu's list is a navigation landmark; a panel trigger holding the current page says "(current section)".
- Style guide: notes the public-page marketing scale (`--mk-site-*`).

Kept as is: the phone menu keeps its own focus trap and scroll lock (it closes before any Modal opens from it); footer columns render open on the server and fold after script runs on phones.
