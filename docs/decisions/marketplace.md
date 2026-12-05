# Facebook Marketplace manager (BLK-087)

**One engine, promoted.** AutoDealer's `marketplace.js` / `marketplaceStats.js` and Project Hub's
`fbitems/logic.ts` / `stats.ts` were the same rules twice. They now live in
`server/marketplaceRules.js` (pure, no Node, so the page and tests import it too), the router and
engine in `server/marketplace.js`, and the page in `src/marketplace/`. Their tests were ported to
`test/marketplace-rules.test.js` and `test/server-marketplace.test.js`.

**What can be listed.** The router's own items (`marketplace_items`) are the built-in kind `item`.
An app adds its own kinds through `subjects` (AutoDealer: `vehicle`), each with `list`, `get`,
`listing(subject, {description})` (the form fields the extension types) and an optional `fit`
(how well a Facebook title names it; `carFit` for cars). A listing names its subject with one
column per kind (`item_id`, `vehicle_id`), which is how AutoDealer's rows already look, so it
switches without moving data. The stores turn that into `subject_type` / `subject_id`.

**Never claims more than Facebook showed.** Unchanged from both apps: a run that filled the form
is `filled`, not live; `posted_at` is set by a person or a sync that sees the post. A take-down is
recorded only when Facebook then shows it sold, or a person says so. "Take down", "Update FB
price", stale and renew-due are derived on read. The extension never clicks Publish or Delete.

**Profiles** (matches AutoDealer F-120, shipped the same day). One per Facebook account. A listing
and a stats snapshot carry `profile_id` (null = no profile: rows from before profiles, or an app
with none). AutoDealer keeps its `fb_profiles` table (`tables: {profiles: 'fb_profiles'}`; the SQL
only adds `fb_user_id` / `fb_name`). Names are unique; a profile with listings is hidden, not
removed. A thing can be live on several profiles at once: `currentListings` still says which one
row speaks for it (badges), `listingsByProfile` gives one current row per profile (`posts` on each
row), and another profile's post that needs a take-down or a price fix is flagged on its own.
"Acting as" (localStorage) names the account this Chrome is signed in to; with more than one
visible profile, no job runs until it is picked. A sync matches by Facebook item id on any profile
(an id belongs to one account) and never moves a listing to another profile; cards found on another
profile's listings are reported ("check Acting as"). By title it matches only the syncing profile's
listings or unowned ones, which it adopts; with no profile picked, a thing posted on several
profiles is left unmatched (AutoDealer's rule). When the extension reports the signed-in account
(`ping` → `data.account: {id, name}`), a profile linked to an account refuses another login; until
it does, the job runs with a reminder in its log. A take-down is refused when "Acting as" isn't the
listing's profile.

**Two ids on one card** (Project Hub PH-266): when the page also holds the id of the thing's kept
live listing, the card stays on that listing (only for one active card fitting the thing, and only
when the card's own id isn't another live listing). Ported with its replay test of the real read.

**Item prices.** `followItemPrice` (Project Hub) makes Facebook's price the item's on each sync.
Off by default (AutoDealer): a price cut here shows "Update FB price" instead of being undone.

**Known gap.** A sync isn't one database transaction (Project Hub's was, on SQLite). A sync that
fails halfway leaves what it wrote; the next sync reconciles the rows but may add a duplicate event
or snapshot.

**Relist** opens a new run with `relist_of` pointing at the old listing. Until the new post is
live the old one still speaks for the thing (a live post beats a newer run); after, an old post
still live is listed under "Still up on Facebook" as "Older post, after a relist".

**Bulk.** Take down on Facebook runs the extension one listing at a time (stops on a missing
extension or a wrong account; anything not confirmed is listed). FB price updated, Renewed and
Taken down by hand are one `POST /listings/bulk` with a result per listing.

**Photos.** Items keep uploaded photos in `photosDir` under uuid names, served only by that shape;
`allowImage` lets an app keep its own links (AutoDealer's `/uploads/…`). The page downloads them
with its cookie and sends them as data: URLs, so the extension never needs access to the site.
The server downloads photos only from Facebook's own hosts, over https.

**Not here.** FB imports (Facebook posts into staging) stay in each app, as do AutoDealer's car ad
rules. Stats dashboard, reminders, scheduled sync, price-drop helper, item ad templates and AI
ads from photos are MP-5 and MP-6.
