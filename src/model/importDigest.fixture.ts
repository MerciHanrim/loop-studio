// Test helper (#642): check a revision side's content against a stored digest the
// way an import does. `readRevisionSide` no longer takes a digest; a file's
// `project.contentDigest` is verified by `readProject` on the side's content
// (`readRevisionSideAndProject`), so tests that pin a digest go through the same
// call. The header is the revision fixture's own (`examples/revision/`), with the
// digest under test.
import BASE from '../../examples/revision/base.revision.json'
import { type CanonicalContent, readProject } from './revision'

/** `'verified'`, or the reason `readProject` drops the header
 *  (`digest-mismatch`, `malformed-digest`, …) */
export function importDigestVerdict(content: CanonicalContent, contentDigest: string): string {
  const r = readProject({ ...BASE.project, contentDigest }, content)
  return r.ok ? 'verified' : r.reason
}
