# PdfWorkbench: Nitro look (BLK-079, BLK-080; Project Hub PH-235, PH-236)

Status: approved 2026-11-30 ("go all, ship it"). Open-question defaults taken: build the right Properties panel
(open by default on wide screens), keep the tab names, add Single page view.

Reference: Nitro PDF Pro's public docs (quick-access toolbar; Office-style minimisable ribbon; a Format tab after a
text tool; Mac editing bar with stroke/fill/width/font; status bar with first/prev/next/last and a zoom slider).
Colours, canvas and exact groups are not public, so Office conventions fill the gaps. Nitro on Windows has no right
properties panel; it is built because it was asked for.

## Story 1: Nitro ribbon, canvas and status bar (BLK-079 / PH-235)
As the owner, I want the PDF page's toolbar, page area and bottom bar to look and feel like Nitro, so it reads as a
real desktop PDF editor.

1. Slim title bar: quick-access Open, Print, Undo, Redo icons left of the file name; Add PDF and Download on the right.
2. Ribbon groups: up to three tools all large (icon over label); bigger groups two large, the rest small (icon beside
   label) stacked three high; group names under, dividers. Tabs unchanged.
3. Minimise: a fold button or double-clicking a tab collapses the ribbon to its tabs; a tab then opens as a pop-over
   that closes after a tool is used, on Esc or a click elsewhere. Remembered on the device.
4. Canvas: deeper neutral work area, two-layer page shadow, even gaps, current page edged in the accent colour;
   ⌘/Ctrl+scroll and pinch zoom keep the point under the cursor (already there since PH-228).
5. Status bar: first / previous / page box of N / next / last; Single page / Continuous / Pages grid; zoom −, slider,
   zoom menu, +, Fit page, Fit width.
6. Phone: ribbon scrolls with large tools only; slider, first/last, layout switch and Fit page hidden; 44px targets.

## Story 2: Side panels, Format tab and Properties panel (BLK-080 / PH-236)
As the owner, I want the side panels and the picked item's style controls to work like Nitro, so I can style a mark
without hunting for options.

1. Left rail icons carry small labels; the side panel's edge drags (or arrows) to resize it, 160-480px, remembered per
   panel; Pages thumbnails follow the width.
2. Picking a mark, shape, text box or field adds an accent Format tab (last) and switches to it: stroke, fill, width,
   opacity, text colour and size, mark colour, and Delete. Clearing the pick removes it and returns to the tab before.
3. Properties panel on the right on 1100px+ screens with the same controls; "Nothing selected" when empty; hide/show
   remembered; never on phones.
4. The options strip keeps only the active tool's options; styling and deleting the picked item moved to Format and
   Properties.
5. Every Format / Properties change is one undo step.

## Not doing
Renaming tabs to Nitro's set, multiple files as tabs, a bottom comments pane, Nitro's colours, AutoDealer changes,
a typed % zoom box (the zoom menu shows and sets the percent).
