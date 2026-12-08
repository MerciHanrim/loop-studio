# Storage sessions: the gate, the personal browser and the temporary session

Issue #297. "Saved locally" means the work is not uploaded. It does not mean the work is private: it stays in this browser profile and is restored the next time the app opens, author name and note and imported spreadsheet values included. On a shared computer that is an exposure, and closing the browser does not remove it. This document is the contract that stops the next person at the keyboard from seeing the previous person's work by opening the app, and the mechanics that hold it.

It prevents accidental exposure. It is not a lock: it authenticates nobody and does not stop a person who deliberately looks at the same browser profile. A password lock and encrypted storage are a separate feature (issue #300). The app identifies a browser profile, never a person.

## The gate

Before anything stored is read, the app asks: personal browser, or temporary session.

- The gate is drawn by the boot module (`src/main.tsx`) while the storage port is still shut, so nothing stored can appear on it: no title, no preview, no node count. It is in the browser's language, not a stored one, and in the system theme, not a stored one, for the same reason.
- Two equal choices, nothing pre-selected, focus on the heading. Under each choice an unticked box: "Trust this personal browser and restore automatically" (with "Choose this only in a browser that you alone use") and "Always start a temporary session". Pressing a button without its box remembers nothing: the gate returns at the next start.
- A ticked box writes the one non-sensitive mode key, `loop-studio:storage-mode`, with `personal` or `temporary`. That key and the session mark (`loop-studio:session`, see [Reset and Delete against other open tabs](#reset-and-delete-against-other-open-tabs-818-part-c)) are the only things read before the gate, and the mode key is the only thing a temporary session writes by the person's choice. The mark says which reset or deletion the stored data last went through; it names nobody and holds nothing of the work. The work record is never read before the gate.
- When the address carries a share link, the gate says so: a temporary session keeps the shared document out of this browser's storage.
- The portable file shows the gate every time, recommends the temporary session, has no boxes, and warns that in Chrome other local HTML files opened in the same profile may share its storage. A stored mode key is ignored there, and the boot script reads no theme for it.

## Two kinds of session

| | Personal browser | Temporary session |
| --- | --- | --- |
| Reads stored work | yes | no |
| Reads the stored author name and note | yes | no |
| Reads stored preferences | yes | no |
| Writes work to permanent storage | yes, autosave as before | no: an in-memory store that lives as long as the page |
| Restores the last work next time | yes | no |
| How the work is kept | autosave | the person exports a file |
| Language | the stored one, else the browser's | the browser's |
| Theme | the stored one, else the system's | the system's |

A temporary session never relies on clearing data when the browser closes. A crash or a forced close skips that step. It writes no work, no author information and no preference; the one thing it may store is the start-up choice, when the person ticked "Always start a temporary session". It warns before a reload or a close would lose the work where the browser fires `beforeunload` at all (iOS Safari does not), and it offers the export in three places: the `Temporary session` chip in the toolbar (and the Storage row of the More sheet on a phone), every confirmation step of the Storage and privacy area, and the update bar of the installed app, which asks before a temporary session with work is restarted.

## The port and its session

`src/storage/storagePort.ts` is the one door to browser storage, and behind it sits a session with four states:

| State | When | Reads | Writes |
| --- | --- | --- | --- |
| `gate` | from the first byte until the gate is answered | throw `StorageGateError` | throw |
| `browser` | a personal browser | `localStorage` | `localStorage` |
| `memory` | a temporary session | a `Map` | the `Map` (never fails: no quota) |
| `closed` | after "Reset all Loop Studio data" (also one that failed part way), and in a personal tab that another tab's reset or deletion reached, until the reload | nothing | dropped |

The `gate` state fails closed on purpose: a store that read storage before the gate would see an exception, not the previous person's data. The stores are not evaluated before the gate at all, because `src/main.tsx` imports nothing that reads the profile; the app and every store live behind `import('./startApp')`, which runs only once the session is open.

The boot script in `<head>` (`src/storage/themeBoot.js`, inlined by `vite.config.ts`) reads the mode key first and the theme only inside an `if` whose condition is that read being `personal`; the portable build (`<html data-build="portable">`) reads nothing. `scripts/check-storage-port.mjs` checks the nesting on the syntax tree, and the run-time trap in `e2e/storage-port-runtime.spec.ts` records every storage call of a page from before any product code runs.

Since #818 part C the boot module makes one more read before the gate, through the session (`storageSession.enterSession`, called when the tab has come in among the browser's tabs): the session mark's own key. So a start-up reads, in this order, the mode key (boot script), the session mark (port), the mode key (port). When the mark says that a reset began and did not finish, the tab does not go on: it asks for the storage to itself (the exclusive lock), makes the removal again there without reading any value, and only then reads the mode key. Where that removal cannot be made, the page stops on a screen of its own and the module never reads the mode key (below, *A reset that is cut short*). The boot script in `<head>` runs before any module and has looked at the mode key by then: see the limits.

The unit tests open the port before each test (`src/test/setup.ts`), because they exercise the stores behind the port, not the gate in front of it.

### When a personal browser cannot save (issue #795)

A personal browser's autosave is refused when the browser's storage is full (measured on 2026-12-05: Chromium, Chrome and Edge keep 5,242,880 UTF-16 units per origin, keys and values together; an import with one number column reaches that at about 7,800 rows) or blocked. The autosave notice says so at once and offers an Export. While the write is refused, the page also asks before a reload or a close, like a temporary session with work does: the record the browser holds is older than the diagram on screen. The pending write is tried first, so an Undo that makes the document fit again ends the question.

When the page is left (`pagehide`) or hidden while the write is refused, the tab leaves itself a note: `loop-studio:unsaved-at-unload`, the one key of `TAB_STORAGE_KEYS`, written to `sessionStorage` through `tabPort`, the port's door for this tab only. The next start-up of the same tab reads it once, removes it, and shows a dismissible notice that the last changes in this tab were not saved. `sessionStorage` has its own room: with `localStorage` full to the last unit, a new `localStorage` key is refused, while the note is written, survives a reload of the same tab, and is absent in another tab (measured in the three browsers). `tabPort` follows the session: it throws before the gate, reads and writes nothing in a temporary session (which may only take back a note left before it), and "Reset all Loop Studio data" removes the note.

The Export the notice offers opens again through Import, in the same tab and in another browser profile. A document larger than the browser's room (for example the 8,663-row import above, a 5.76 MB file) opens in full but cannot be saved by any of the three browsers, even with empty storage: the notice comes back, and the file is what keeps the work.

### Before and after a spreadsheet Import (issue #795, step 2)

On the way to the Import's review step, a personal browser asks whether it is certain that there is no room for the record the Import would make (`importStorageShort` in `src/store/graphStore.ts`):

- A dry run builds what the Import would add (`buildImportCommit`, the same commit) on the open document and writes it out as the autosave would (`autosaveText`, the one function `saveToStorage` also writes through). The ids the dry run makes are handed back (`withIdsUnconsumed`), so the commit numbers its ids the same way and the measured record and the written one have the same length.
- The growth is the new record's length minus the stored one's (the old record's room counts as free for its replacement; with no record yet, the key's own name counts too). A record that does not grow is not probed.
- The growth is then written under the probe key, `loop-studio:capacity-probe`, and removed in the same call, whatever happened (`storagePort.probeRoom`, the only door to that key). Nothing else is touched: the saved record and every other key stay byte for byte as they were. Another tab of the origin is sent a `storage` event for the write and one for the removal, of the probe key only; the app's own listener acts on the record's key alone. A removal that fails after a write that landed makes the answer `unknown`, never `room` (the key left behind holds the very room in question); such a key is cleared by the next probe, whose removal takes it away whether its write landed or was refused, and by Reset all.
- Only a refusal for lack of room is said, as a warning on the review step: this browser does not have room left to save the diagram with this import; it can still be imported, and a file exported afterwards keeps it. A probe that fits says nothing, and nothing ever says the import will be saved: another tab can take the room before Import is pressed. No size is shown, no limit is assumed (the browser's own refusal decides, whatever its limit), and `navigator.storage.estimate()` is not used: measured on 2026-12-05, it reported 0 bytes used with `localStorage` full in all three browsers.
- A temporary session, a held record (#420) and a closed port are never probed.

Right after the Import the record is written at once, not after the 400 ms debounce. If the browser refuses it for lack of room, the autosave notice says so in the Import's words, in the same banner as the general notice (never beside it): the imported data is in the current document, but it was not saved in this browser; export a file to keep it (the document, not the canvas: a lookup table makes no node to see). Later refusals for the same reason keep these words; a write that lands (an Undo of the Import, for example) ends the notice, and a refusal of another kind (storage blocked, a held record) has its own words.

### Before and after a refresh of imported data (issue #795, the refresh step)

A refresh asks the same question once, when Commit refresh is pressed, not on the way to its review (`refreshStorageShort` in `src/store/graphStore.ts`): what a refresh adds depends on the review's choices (each confirmed new row makes a Parameter, a deleted missing row takes one away) and on the canvas origin its new Parameters are placed from, and both are only final at the press. The dry run is `buildRefreshCommit` with those choices and that origin, its ids handed back, turned into the document `commitRefresh` would leave; the growth, the probe and what is touched are as for an Import (above), through the same check (`shortOfRoomFor`). A refresh whose record does not grow (rows deleted, values changed only) is not probed. An earlier answer is never reused: another tab can take or free the room between two presses, and each press probes again.

Only a refusal for lack of room stops the refresh, before anything is applied: the review gives way to a warning (`import.refresh.storageShort`, `.import__warning--storage`, `role="status"`) that this browser does not have room left to save the diagram with this refresh; it can still be refreshed, and a file exported afterwards keeps it. The focus moves to its Back, which returns to the review with every choice kept (and the focus to Commit refresh); "Refresh anyway" applies the refresh with the origin measured at the press, without probing again; Cancel closes the wizard and applies nothing. A probe that fits, or one whose answer cannot be told, goes straight on, and nothing says the refresh will be saved.

Right after the refresh the record is written at once, as after an Import. A refusal for lack of room is said in the refresh's words (`autosave.failed.refreshQuota`): the refreshed data is in the current document, but it was not saved in this browser; export a file to keep it. The banner's `data-after` names the change of imported data whose write was refused first (`import` or `refresh`); a later Import or refresh that is refused names itself, and the same rules end it.

A preference added later follows these rules by registering its key in the port's table, with nothing else to wire: the recently used flow colours (`loop-studio:recent-accents`, issue #325, `docs/flow-colour-and-compact-nodes.md` FC-2.7) are read and written only through the port, so a temporary session keeps them in its memory store and "Reset all Loop Studio data" removes them. Keys an earlier version wrote and nothing uses any more are listed apart, as `RETIRED_STORAGE_KEYS`: they cannot be stored, and "Reset all Loop Studio data" still removes them (the two What's new keys, since 2026-10).

## Settings: Storage and privacy

Desktop `Settings` and the phone's More sheet open the area (`src/components/StoragePrivacyDialog.tsx`). It shows the storage mode, a plain statement of what a personal browser keeps, the `Restore automatically` box (the gate's "trust this browser" choice, the same key; in a temporary session, the "always temporary" box), the way into the other kind of session, and the two deletions. Every action is a step with an explanation, an `Export the diagram first` button, Cancel and Confirm; nothing happens before Confirm. The keyboard focus follows the steps: into a step it goes to the export button (where opening the area on a step puts it), and back on the area to the button that opened the step, also after a deletion that went through (#613).

Switching never copies or deletes a document silently:

- Personal to temporary, `Start empty`: a fresh in-memory door, an empty diagram; the stored document is not deleted.
- Personal to temporary, `Take this diagram into a temporary session`: the diagram stays open and is saved to memory only; the stored copy remains until deleted.
- Temporary to personal, `Save in this browser`: the first write happens after the confirmation, and it replaces whatever document the browser held. Settings made during the session are written as they next change.

Two deletions, apart:

- `Delete work data`: the document record only (`loop-studio:graph:v1`): the diagram, group frames, imported spreadsheet data, project lineage and the Timeline series choice. The record is emptied, not removed: it is replaced in one write by an empty diagram (`emptyRecordText`), so it is never absent (#818 part C). In a personal browser the open diagram is emptied too; the autosave that follows finds its own record and writes nothing. In a temporary session the browser's stored record is emptied the same way and the session's own diagram is left alone. The author name and note, preferences and onboarding state stay.
- `Reset all Loop Studio data`: every registered key but the session mark, the mode key included, then the port closes so the flush on the way out stores nothing, and the page reloads into the gate. The mark stays, as a mark that a reset took place (`clean:` and ten random characters): it holds no name and nothing of the work, and the step's text says that it stays.

Both wait for the other open tabs first, and change nothing until those have stopped: see [Reset and Delete against other open tabs](#reset-and-delete-against-other-open-tabs-818-part-c).

## A saved diagram that cannot be read (#420)

Before any store exists, a personal session reads its saved diagram (`readStoredRecord` in `src/model/serialize.ts`, from the boot module). Readable or absent: the app starts as before. Otherwise the record is **held** and a recovery screen (`src/components/RecoveryScreen.tsx`) is drawn **instead of** the app, so nothing exists that could write: no autosave, no New / Template / import, and a share link stays in the address bar unopened.

- **The diagram cannot be read** (broken text, an empty value under the key, a format this build does not know — including one written by a newer version — or a node entry the reader refuses; only an absent key is "no record"): Download the saved diagram (the exact stored text; nothing is deleted), Try again (reads it again in place; readable ⇒ the app starts with it, still unreadable ⇒ the screen stays and says so), Continue in a temporary session (the app works in memory; the saved diagram is left as it is), and Discard the saved diagram (only after its own confirmation). A diagram a newer version wrote also gets "Reopen the app", since a reload may load that version.
- **Storage cannot be read at all**: whether a diagram is saved here cannot be told, so the app never starts a personal session silently — the screen offers Try again and a temporary session only; there is nothing to download or discard.
- **The hold** is at the storage port: while held, every write and removal of the browser's work record is refused (`StorageHeldError`) and the autosave reports it as a visible failure (`held`), never a silent skip. Only a successful re-read, the confirmed Discard, or the confirmed Delete work data ends it. A temporary session's in-memory writes go on.
- **Another tab while the screen is open**: Download and Discard read the record again first. If it is no longer the text the screen showed, nothing is downloaded or deleted; the screen shows what is there now and says it changed. A write from another tab also updates the screen at once (the browser's `storage` event). If the other tab leaves a readable diagram, or removes the record, the screen says so and drops Download and Discard; Try again then starts the app normally, with that diagram or as a first run.
- **Another tab while the app is running**: right before every save, a personal session reads the record again. If it is not what this page last read or wrote, and this build cannot read it — another tab, perhaps a newer version, saved since — the record is held and the save refused (`held`), so an older tab already open never overwrites a newer version's work. A record another tab wrote that this build can read is not overwritten either, since #818 (until then the last writer won): see [Another tab of the same browser](#another-tab-of-the-same-browser-818).
- **Back to personal**: switching a temporary session to personal reads the browser's record first; if it cannot be read, the switch is refused, nothing is written, and the temporary session keeps its work.
- **Share links in that temporary session** open into memory, as in any temporary session; they never touch the held record.
- **Space**: the original stays where it is — nothing is copied — so a record near the quota needs no extra space; Download needs none, and Discard frees it.

## Another tab of the same browser (#818)

Every tab of a personal browser reads and writes the one work record. Until #818 a tab that still showed an older diagram wrote it over what another tab had saved since: at its next edit, and also at a click that only selected a node or a line, because every selection ended in a save of the whole document. After `Delete work data` or `Reset all Loop Studio data` in one tab, the same click in another tab stored the deleted diagram again.

A tab remembers two texts (`src/model/serialize.ts`): the record as it last read or wrote it, and the text its own document had at that moment. They are the same text, except right after start-up over a record that this build reads but would write differently (an older build wrote it): `markAutosaveBaseline`, called once by `startApp`, notes the text the document just read is written as. Both belong to one opening of the storage port (`storageSession.opening`); after a session switch nothing is remembered until the next read or write.

Right before every save (`saveToStorage`) the tab reads the record again:

- **It is what the tab last read or wrote.** The text is written, unless the record already holds exactly that text: a selection, a measurement and the flush on the way out all end in a save call without a change of the document, and now write nothing.
- **It is something else, and this build cannot read it.** Held, as above (#420).
- **It is something else, or it is gone**: another tab saved, deleted or reset since. If the tab's text is still the text it remembers as its own, the tab has nothing of its own to save: nothing is written and nothing is said. Otherwise the save is refused, as `changed`, or as `removed` when the record is gone. The record stays byte for byte what the other tab left, and the tab keeps its document on screen.

The refusal is the autosave notice (`src/components/AutosaveNotice.tsx`), which stays until a save lands. The question before a reload or a close and the note for the tab's next start-up apply as for any refused save. For `changed` the notice offers three things:

- `Export Graph JSON`: this tab's document as a file.
- `Save this tab's diagram…`: a confirmation that the saved diagram will be replaced, with `Download the saved diagram` (the record's exact text as it was when the question opened). On Confirm the record is read once more, and replaced only if it is still that text (`replaceStoredRecord`). If it is not, nothing is written and no save is tried: the notice is told what that read found, another record (it then says that nothing was replaced), no record (`removed`), or one this build cannot read (`held`). The person can ask again with what is there now. A record this build cannot read is never offered for replacement: pressing the button then opens no question, and the notice turns to `held` (`storedRecordToReplace`).
- `Open the saved diagram…`: a confirmation that the page reloads and this tab's unsaved changes are lost, with the export offered first. That reload is not questioned and leaves no note (`openSavedDiagram`): the person has just answered.

For `removed` the notice offers the export only and says to reload. The other tab removed the record on purpose, and a button here that stored a diagram again would undo that. Since part C a tab of this build does not get this far after another tab's reset or deletion (it is reloaded, below); `removed` and `changed` remain for a record that changed without that, such as the site's data cleared in the browser's settings, or a tab of an older build.

A tab that was refused stays in conflict. From then on no save of its own changes is written, whatever the record holds, also when the record is back at exactly the text the tab last knew (the other tab saved, then saved the old text again): otherwise the next autosave would see "no change" and write over a record the person was never shown. The conflict ends with the confirmed replacement that finds the record as the person saw it, with the tab's own `Delete work data` or switch, or with a reload.

Undo back to the document the tab last saved ends the notice without a write (there is nothing of the tab's own to refuse), not the conflict: the next change of its own is refused again. After a replacement the other tab is the stale one, and the same rules apply to it. A tab's own confirmed `Delete work data`, and its own confirmed switch from a temporary session into this browser, are not another tab: they tell the save boundary what the record now is (`noteStoredWorkText`), and the save that follows goes through.

### Reset and Delete against other open tabs (#818, part C)

Parts A and B kept another tab from storing a deleted diagram again. The tab itself stayed open with its diagram, and went on storing preferences and the author record. Part C makes the tabs of one browser agree on a reset or a deletion before it is made (`src/storage/sessionLock.ts`, `src/storage/storagePort.ts`).

**The lock.** Every tab holds a shared Web Lock (`loop-studio:session`) for as long as it uses storage; the app starts when it has it. The tab that resets or deletes asks for the exclusive lock, tells the others to stop on a `BroadcastChannel` of the same name (and again every half second), lets go of its own shared lock, and changes nothing until the exclusive lock is granted. A tab that is told to stop holds its writes back, lets go of the shared lock and asks for it again. The shared lock is never queued: in Chromium a shared request that waits behind an exclusive request stays stuck after that request is aborted (measured 2026-12-07), so it is asked for with `ifAvailable`, again every 100 ms, and at once when the other tab says it is done.

**The mark.** `loop-studio:session` holds one of three values, each 16 characters long so that one replaces another in a storage with no room left: `id:` and 13 random characters (made when a personal session starts on no mark or on a reset's mark, and replaced by a new one at every `Delete work data`), `reset:` and 10 (a reset began), `clean:` and the same 10 (that reset is complete). The random part comes from `Math.random`: it is not a secret and identifies nobody. Every tab goes by the mark it found when it came in. A tab that gets the shared lock back compares: the same mark means nothing happened (the other tab cancelled, or went away) and the writes that waited are stored; a reset's mark or no mark means a reset; another id means a deletion. No second message is needed to tell them apart.

**What waits.** While a tab is stopped, a write of any key but the work record is kept and reads back as written (`heldWrites`); the autosave waits by itself (`writeAutosaveNow`); a write of the work record that gets to the port throws `StorageWaitError`; the room probe answers `unknown`; a start-up choice ticked meanwhile is kept apart (`heldRemember`). When nothing happened, all of it is stored. When a reset or a deletion did, all of it is dropped: a start-up choice that waited from before a reset does not come back after it, while one ticked afterwards in a temporary session is a new choice and is stored. The gate's own answer follows the same rule (`openSession` in `src/main.tsx`).

**What each tab does afterwards.**

| Tab | After another tab's reset | After another tab's deletion |
| --- | --- | --- |
| Personal session | the port closes, the page reloads into the gate | the port closes, the page reloads onto the emptied diagram (through the gate first, when no start-up choice is remembered) |
| Temporary session | keeps running with its diagram; takes up the new mark | the same |
| At the gate, or starting | waits, then goes on | the same |

The reload is not questioned and leaves no note, like `Open the saved diagram`: the person asked for it, in the other tab. A temporary session that kept running can still be saved with `Save in this browser`: that is a new save, under a new id.

**The wait on screen.** A tab that is told to stop takes no pointer or keyboard input from that moment (a layer over the page, `StorageWaitOverlay`), and after 300 ms shows "Waiting for another tab"; a tab that starts meanwhile shows the same card instead of a blank page (`StorageWaitScreen`). In the tab that resets or deletes, the confirmed step keeps its look for 300 ms (nearly every wait is over by then), then says that it is asking the other tabs to stop and that nothing has been deleted, with Cancel; after 4 more seconds it says what may hold it up and offers `Keep waiting` and Cancel. There is no "delete anyway": a tab that has not stopped can store the data again.

**A reset that is cut short.** The `reset:` mark is written before anything is removed, and a reset that cannot write it removes nothing: with no room for a mark, none there yet and no work record to put it in, the reset fails with the storage as it was, and the session goes on. The step then says that data may remain and names the browser's own deletion of the site's data, which is the way out. A removal the browser refuses, at the first key or a later one, leaves the mark in place, closes this page's port and is reported as failed; so does a tab that is closed in the middle.

The tab that finds the mark finishes the reset, but never under the shared lock, which other tabs hold too. Coming in only tells: `storageSession.enterSession` changes nothing. The tab then asks for the exclusive lock like the reset it belongs to, tells the other tabs to stop, lets go of its own shared lock, and makes the removal again from the start, reading no value, when the exclusive lock is granted (`recover` in `src/storage/sessionLock.ts`, `storageSession.finishUnfinishedReset`); the mark then turns to `clean:`. Until then the tab shows neither the gate nor the app, only the wait card after 300 ms. Two tabs that find the same mark are served one after the other, and the second finds the reset finished. Where the removal is refused again, or nothing can hold another tab back (no Web Locks), the page stops on `ResetUnfinishedScreen`: no gate, no app, and nothing stored is read. `Try again` loads the page again, and the text names the browser's own deletion of the site's data.

Three places finish an unfinished reset, all with the exclusive lock: a tab that starts; a personal session that is about to open (`sessionLock.personal`, which also finds a mark left in the work record's key); and a tab with no personal session at its own reset or deletion, before that is made (`sessionLock.exclusive`), so that a deletion's id never replaces an unfinished mark. A personal tab that another tab's unfinished reset reaches removes nothing itself: it closes its port and reloads, and finishes when it comes in again. A temporary session or a page at the gate that such a reset reaches goes by the mark as it is: it reads nothing stored, and a start-up choice ticked there is not stored until the reset is finished.

With no room for a mark and none there yet, the mark goes into the work record's own key (a shorter value in a key that is there is always taken, and the record is what a reset removes anyway) and from there under its own key. Where even that is refused, the removal takes the work record's key last: the other keys first, then the mark under its own key, then that key, so that a removal cut short at any point leaves a mark. A mark left only in the work record's key is found when a personal session opens, never before the gate.

**A deletion with no room for the mark.** `Delete work data` writes the new id first and then the emptied record. With no mark and no room for one, the write comes first (it frees room) and the id after it. If there is no room even then, the deletion is reported as partial (`storage.delete.workUnmarked`), not as done. Another personal tab then has no mark to tell by. It looks at the record instead (when it gets the lock back, when another tab changes the record, when the tab is shown again): a record that is exactly the emptied one, and that this tab did not store as such, is a deletion or another tab's New, which cannot be told apart. So the tab's diagram is not dropped: it stops saving, as `changed`, with the Export (`markStoredWorkEmptiedElsewhere`).

**Behind the lock.** Before every write through the port, a personal session compares the stored mark with its own (`stillMine`). A mark that is not its own means a reset or a deletion reached storage without this tab having been stopped: the write is dropped, the port closes, and the tab reloads as above.

**Where another tab cannot be held back.** With no Web Locks or no `BroadcastChannel`, or where the browser refuses the lock request, neither action is made: the step says that nothing was deleted, and to close every other Loop Studio tab and clear the site's data in the browser's own settings (`storage.delete.noLocks`). Such a page still starts and works.

## Share links

A share link always carries the whole document and always names the public address. The share dialog states that the link itself contains the whole diagram, that nothing is uploaded, that the link can remain in the browser history, in a messenger or on the clipboard, and that sensitive work should travel as a file. A temporary session guarantees one thing about a link: the document opened from it is not left in Loop Studio's own storage. It promises nothing about the browser's history and does not claim to delete it.

## What is verified where

| Claim | Where |
| --- | --- |
| Before the gate: exactly three storage calls, all reads: the mode key (boot script), the session mark (port), the mode key (port); no document, author, theme or language | `e2e/storage-port-runtime.spec.ts` |
| A temporary session with a previous person's theme, language, author and document: the gate and the app are in the browser's language and the system theme, the label appears nowhere, the only write that reaches `localStorage` is the mode key, and the storage is byte for byte what it was, through edits, an import, a share link and a reload | `e2e/storage-port-runtime.spec.ts` |
| The boot script reads the mode key once, the theme once, and the theme only under `personal` | `scripts/check-storage-port.mjs`, `e2e/storage-port-runtime.spec.ts` |
| The port's four states, the mode key, reset | `src/storage/storagePort.test.ts` |
| The tab's note: its own registry, `sessionStorage` only, shut before the gate, nothing in a temporary session, removed by reset | `src/storage/storagePort.test.ts`; every start-up's one read of it through the port, in `e2e/storage-port-runtime.spec.ts` |
| A personal browser whose storage is full: the notice and its Export, the question before a reload or a close (also for a document with no node, such as a lookup table on an empty canvas), the notice after the reload, Undo ending both, the Export opening again, another tab untouched; in Chromium, Chrome and Edge | `src/store/sessionActions.test.ts`, `e2e/autosave-full-storage.spec.ts` |
| The probe: room at exactly the free units, a refusal one unit over, the removal tried after a success, a refusal and any other error, a failed removal never answering `room` and the key it leaves cleared by the next probe, nothing in a temporary session or before the gate, removed by reset | `src/storage/storagePort.test.ts` |
| Before an Import: the review warns only when the probe of the growth is refused; with exactly the growth free it says nothing and the write lands at exactly that size, one unit less warns and the write is refused; the ids handed back; after the Import the refusal in the Import's words, kept, ended by a write that lands | `src/store/importCapacity.test.ts`; in Chromium, Chrome and Edge with the real wizard, also the issue's 8,663-row table, room taken by another tab between the review and the Import, another Loop Studio tab's events and state, and a temporary session: `e2e/import-capacity.spec.ts` |
| Two tabs (#818): a tab with nothing of its own writes nothing (a selection, the flush, a close); its own change is refused as `changed` or `removed` with the record byte for byte unchanged; the three choices, the second check at Confirm, the reload that is not questioned; after `Delete work data` and `Reset all Loop Studio data` nothing is stored again by a click, an edit or a pending save | `src/store/autosave.otherTab.test.ts`, `src/store/autosave.unreadableHold.test.ts`; with two real tabs in Chromium: `e2e/two-tabs-save.spec.ts`; the notice's three buttons on the desktop and the phone: `e2e/top-notices.spec.ts` |
| Switches, the two deletions, the loss warning | `src/store/sessionActions.test.ts`, `e2e/storage-sessions.spec.ts` |
| The area, the chip, the share dialog's facts, the phone's row | `e2e/storage-sessions.spec.ts` |
| The keyboard focus into each step and back to the button that opened it | `e2e/storage-sessions.spec.ts` |
| The portable file: gate every time, recommendation, no boxes, no theme before the gate, a temporary session leaves the storage byte for byte as it was | `e2e/portable-file.spec.ts` |
| Before the gate, the ONLY storage traffic is the mode key and the session mark: three reads (boot script, port, port), no other key read, nothing written | `e2e/storage-port-runtime.spec.ts` |
| Reset and Delete against other tabs (#818 part C), the port's side: the mark's three forms and what a start does with each; coming in on an unfinished reset removes nothing, and the finishing step by itself, also where the removal is refused again; a page that goes by an unfinished mark neither reads nor stores a start-up choice; a reset cut short just before and just after its mark turns to complete, with a removal refused at the first key and at a later one, with its mark in the work record's key (that key removed last), and with no room at all (the reset does not begin and removes nothing); the one-write deletion, with and without room for the id, and a refused write putting the mark back; writes, the start-up choice, Discard and the room probe while waiting and after another tab's mark | `src/storage/sessionMark.test.ts` |
| The same, the lock's side, with a lock manager and a channel of the tests' own (`src/test/fakeLocks.ts`): coming in, waiting for a tab that has the storage, the exclusive run, Cancel, two tabs asking at once, a tab told to stop and what it does after nothing, a reset and a deletion, a temporary session and a page at the gate, no locks, a refused request; a reset left unfinished: every removal made with the exclusive lock held, none while another tab is still in, the tab kept out where the removal is refused again or there are no locks, the same when a personal session opens, and before a temporary session's own deletion | `src/storage/sessionLock.test.ts`; the two actions, the no-mark deletion, a reset with no room for its mark and `Save in this browser` over an unfinished reset: `src/store/sessionActions.test.ts` |
| The same, with two and three real tabs in Chromium: nothing changed during the wait, Cancel, `Keep waiting`, the record replaced once and never absent, the other personal tab at the gate or on the emptied diagram, nothing of the deleted diagram at the gate, a pending save not stored, a temporary session kept and saved afterwards, a reset cut short (finished by the next start; nothing removed while another tab has not let go; another Loop Studio tab told to stop first, with a change of its own on its way that is not written back; the screen where it cannot be finished, and its `Try again`), a reset with no room for its mark, the Author dialog, a tab starting meanwhile, no locks | `e2e/reset-delete-other-tabs.spec.ts` |
| A deletion that fails is reported as failed, on its step, never as done | `src/store/sessionActions.test.ts`, `e2e/storage-sessions.spec.ts` |
| The installed app's update bar asks a temporary session with work | `src/components/PwaUpdateBar.tsx` (the confirm), `e2e/pwa.spec.ts` for the bar itself |

## Limits, stated

- A `beforeunload` warning is not fired by every browser; on iOS the close goes through without it. The export offers before that point are the real safety. Browsers also show it only on a page the person has interacted with.
- The note after a reload is for the same tab only: a new tab gets no note. Whether a closed tab that the browser reopens keeps it was not measured, nor were Firefox and Safari.
- The Import's review warning is a judgement for that moment: a probe that fits does not mean the record will be saved (another tab can take the room before Import is pressed; the notice after the Import says what really happened). Firefox and Safari were not measured; there the warning shows only when their own storage refuses the probe. The refresh wizard (`commitRefresh`) has no warning before it; its refusals get the general notice. A warning before a refresh is left out of this step and stays open in #795.
- Two tabs (#818): the check right before a save and the write are two storage calls, and no lock is taken: a write by another tab between the two is not seen. How often that happens was not measured.
- Two tabs (#818): a tab that shows an older diagram and has no changes of its own is not told so.
- Reset and Delete against other tabs (#818 part C) do not control every open tab, and must not be described as doing so:
  - A tab running a build from before part C takes no lock and checks no mark. It is not stopped, and the tab that resets or deletes does not wait for it. Such a tab is still kept from storing a deleted diagram again (parts A and B, if it has them), but its other writes are not stopped.
  - Chromium only: the lock behaviour, the full-storage replacement of a same-length value and the portable file opened from disk were measured there. Firefox and Safari were not measured.
  - A tab that is busy (inside a long task) answers late; the wait lasts until it does, and the person can cancel.
  - The deletion with no room for a mark (above) is covered by unit tests only, not in a real browser, and another tab then cannot tell a deletion from another tab's New.
  - The check behind the lock (`stillMine`) and the write that follows it are two storage calls.
  - A tab that finishes an unfinished reset waits for every other tab of this build to let go, with the wait card and no Cancel. A tab of an older build holds no lock and is not waited for.
  - The boot script in `<head>` reads the mode key, and the theme of a remembered personal browser, before any module has looked at the session mark. With a reset unfinished, that theme is on screen until the module sets the system theme (when the reset is finished, or on the screen that says it could not be).
  - Two tabs that find the same unfinished reset at the same moment: that the one served second removes nothing is covered at the port (`finishUnfinishedReset` answers `false`), not with two real tabs.
  - Where the reset's mark cannot be written and nothing is removed, the step shows the same text as a removal that failed part way (`storage.delete.allFailed`).
  - After a reset the session mark stays in the browser. Clearing the site's data in the browser's own settings removes it too.
- Two tabs (#818) were measured in Chromium only.
- The app cannot tell that a different person is now at the keyboard. The gate and the Storage area say so.
- Browsers other than Chrome were not measured for the portable file's shared storage; the warning names Chrome and promises nothing about others.
