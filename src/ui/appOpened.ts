// #898 (Lumi, 2026-12-14: D3) — when the app counts as opened, for the root error boundary: an error before this
// point means the saved diagram did not open, and the next start of the tab goes to the recovery screen for it
// (`noteDidNotOpen`); an error after it is one in a diagram that opened.
//
// The point is the canvas's: it has drawn every node of the document and React Flow has measured them all
// (`useNodesInitialized`), or the document has no node to draw. The first commit of the app is not enough: React Flow
// draws its nodes in a later commit, so a value only a node draws (an object as a node's name, on a phone, where the
// left panel is not shown) threw after that commit and was counted as an error in an opened diagram.
//
// What this does not cover: a part drawn only later (a dialog, the Inspector of a selection, a run's chart) is drawn
// after this point, so an error there is one in an opened diagram, and the next start opens it again.

let opened = false

/** the canvas has drawn and measured every node of the document, or it has none */
export function noteAppOpened(): void {
  opened = true
}

export function appOpened(): boolean {
  return opened
}
