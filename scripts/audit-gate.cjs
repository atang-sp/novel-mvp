// CI audit gate for the production dependency tree.
//
// Fails when a high/critical advisory has a patched release the lockfile can
// upgrade to. Advisories whose upstream has published no fix cannot be resolved
// by any code change, so they are reported loudly but must not block releases;
// npm's own "fixAvailable" hint is unreliable for them (it may only offer a
// breaking downgrade of unrelated packages).
//
// When an allowlisted advisory finally gets a patch, remove its id below so the
// gate fails again until the lockfile is upgraded.
const UNPATCHED_ALLOWLIST = new Set([
  // picomatch ReDoS via repeated extglobs; vulnerable range "<=4.0.7" covers
  // every released version, first_patched_version is null.
  'GHSA-fc5q-39xc-vjpf',
])

const reportPath = process.argv[2]
if (!reportPath) {
  console.error('[audit-gate] usage: node scripts/audit-gate.cjs <npm-audit-json-report>')
  process.exit(1)
}
let report
try {
  report = require(require('node:path').resolve(reportPath))
} catch (error) {
  console.error('[audit-gate] could not read the audit report:', error.message)
  process.exit(1)
}

const blocking = []
const unpatched = []
for (const vuln of Object.values(report.vulnerabilities || {})) {
  // Plain-string via entries just point at the dependency that carries the
  // advisory; that entry is evaluated on its own with the real advisory object.
  const advisories = (vuln.via || []).filter(item => typeof item === 'object')
  for (const item of advisories) {
    if (!['high', 'critical'].includes(item.severity)) continue
    const id = (item.url || '').split('/').pop()
    if (id && UNPATCHED_ALLOWLIST.has(id)) {
      unpatched.push(`${vuln.name} (${id})`)
      continue
    }
    blocking.push(`${vuln.name} ${id || ''} ${item.title || ''}`.trim())
  }
}

if (unpatched.length) {
  console.warn(`[audit-gate] high/critical advisories without an upstream patch (not blocking): ${unpatched.join(', ')}`)
  console.warn('[audit-gate] track them and upgrade the lockfile once a patch is published.')
}
if (blocking.length) {
  console.error(`[audit-gate] fixable high/critical advisories found: ${blocking.join(', ')}`)
  console.error('[audit-gate] run `npm audit fix` (or upgrade the affected packages) and re-commit.')
  process.exit(1)
}
console.log('[audit-gate] ok')
