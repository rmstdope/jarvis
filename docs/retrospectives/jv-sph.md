# jv-sph: the agreed experience described a popup sentence the popup did not have

## What happened
jv-sph's acceptance says the popup's message line shows "the same plain sentences Capture Now shows today", naming the J.A.R.V.I.S.-not-running sentence among them. The popup had no such sentence: with the service stopped it showed the browser's "Failed to fetch". jv-xdt had agreed the sentence for the web Capture page only, with the extension out of scope. The build had to choose between "as today" and the named sentence; it chose the sentence.

## Why
Not established. The states mockup (`docs/ui/jv-sph-states.html`) repeats the claim; it was likely carried over from jv-9eq's drawing, whose "not running" frame shows the web page.

## Cost
Reading two earlier beads to find out what "today" was, and a behaviour decision taken at build time.

## Prevent by
A step in `agree-experience`: before an acceptance says a surface keeps what it shows "today", check that surface's source for the named text.

## Seen before
No.
