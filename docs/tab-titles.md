# Tab titles and tab icons

Chrome cuts tab titles from the right and shows 10–20 characters when many tabs are
open. A tab has to say which app it is in those first characters, and must not look
like another site's tab.

## The rules

1. **App first, short.** 6 characters or fewer: `Hub`, `Admin`, `Turo`. Set it once with
   `<PageTitleProvider app="Hub">`; pages don't repeat it.
2. **Then broad to specific.** Section, then page, then the open record last:
   `Hub · ImageViewer · IV-015 Fixed-ratio…`, `Admin · Vehicles · 2021 Toyota Camry SE`.
3. **Page names can't pass for another site.** `FB imports`, not `Facebook imports`; a
   reader scanning tabs must not mistake it for facebook.com.
4. **Short page names.** Use the sidebar label. Each part is cut at 40 characters anyway.
5. **Status marks only for something to act on.** ⚠ needs you / failed, ● new for you,
   ⏳ running, ✓ ready to try. Not for counts that are always non-zero.
6. **Every app has a tab icon.** Pass `icon` to `PageTitleProvider` (a same-origin PNG or
   SVG). The status of the page showing puts a dot on it (red, blue, amber, green), so a
   tab too narrow for text still shows it needs you.
7. **Customer-facing sites are different.** Public pages that search engines index keep
   `<page> | <Business name>`; this kit's order is for apps you work in.

## Standard names for common pages (`titleParts`)

Use these instead of inventing a shape per app. `section` is the sidebar label.

| Page | Call | Tab |
|---|---|---|
| List / board | `titleParts.list('Vehicles', 'Sold')` | Admin · Vehicles · Sold |
| One record | `titleParts.record('Vehicles', car.label)` | Admin · Vehicles · 2021 Toyota Camry SE |
| Editing it | `titleParts.edit('Vehicles', car.label)` | Admin · Vehicles · Edit 2021 Toyota Camry SE |
| New | `titleParts.create('Vehicles', 'vehicle')` | Admin · Vehicles · New vehicle |
| Search | `titleParts.search('Vehicles', q)` | Admin · Vehicles · “camry” |
| Settings | `titleParts.settings('Users')` | Admin · Settings · Users |
| Sign in | `titleParts.signIn()` | Admin · Sign in |
| Not found | `titleParts.notFound('Vehicle')` | Admin · Vehicle not found |
| Failed to load | `titleParts.error()` | Admin · Error |

A name still loading (`null`) is dropped, so the tab reads `Admin · Vehicles` until it arrives.

## Check it in a test

```js
import { readFileSync } from 'node:fs';
import { checkTabSetup } from '@mn/blocks/tab-check';

it('tab title and icon', () => {
  expect(checkTabSetup({ html: readFileSync('index.html', 'utf8'), app: 'Hub', publicDir: 'public' })).toEqual([]);
});
```

It fails when there's no `<link rel="icon">`, the icon file is missing, the static `<title>` isn't the
app name (`title: false` for a public site), or the app name is over 6 characters.

## Code

```jsx
import { PageTitleProvider, usePageTitle } from '@mn/blocks';

<PageTitleProvider app="Hub" icon="/icon-192.png"><App /></PageTitleProvider>

// in a screen: one call, at the deepest screen
usePageTitle(['FB imports'], { status: failed ? 'attention' : null }); // "⚠ Hub · FB imports"
```

Put the same short app name in `index.html`'s `<title>` so the tab is right before the
script loads.
