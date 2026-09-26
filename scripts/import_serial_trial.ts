import { loadEnvConfig } from '@next/env'
loadEnvConfig(process.cwd())
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
import path from 'node:path'
import { auditSerialBook, SerialStateSchema } from '../src/lib/serial-continuity'

const args = process.argv.slice(2)
const value = (name: string) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
const ownerId = value('--owner-id')
if (!ownerId || !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(ownerId)) throw new Error('Pass --owner-id with the intended account UUID')
const root = process.cwd()
const outputPath = path.resolve(value('--file') || path.join(root, 'serial_quality_output.md'))
const statePath = path.resolve(value('--state') || path.join(root, 'serial_quality_state.json'))
const manifestPath = path.resolve(value('--manifest') || path.join(root, 'serial_quality_manifest.json'))
const snapshotsPath = path.resolve(value('--snapshots') || path.join(root, 'serial_quality_snapshots.json'))
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
if (manifest.status !== 'complete' || manifest.chapters?.length !== 5 || manifest.chapters.some((item: { chapter: number }, index: number) => item.chapter !== index + 1)) throw new Error('Trial has not passed the complete five-chapter review')
const editorialCorrections = Array.isArray(manifest.editorialCorrections) ? manifest.editorialCorrections.length : 0
const state = SerialStateSchema.parse(JSON.parse(fs.readFileSync(statePath, 'utf8')))
const snapshots = (JSON.parse(fs.readFileSync(snapshotsPath, 'utf8')) as unknown[]).map(item => SerialStateSchema.parse(item))
if (state.lastReviewedChapter !== 5 || !state.localArc.resolvedBy) throw new Error('Five-chapter local arc is unresolved')
if (snapshots.length !== 6 || JSON.stringify(snapshots[5]) !== JSON.stringify(state)) throw new Error('Five chapter memory snapshots are incomplete')
const output = fs.readFileSync(outputPath, 'utf8')
const heading = /^# (.+)$/m.exec(output)
const headings = [...output.matchAll(/^## 第 (\d+) 章[^\n]*$/gm)]
const chapters = headings.map((item, index) => output.slice(item.index! + item[0].length, headings[index + 1]?.index || output.length).trim())
if (!heading || chapters.length !== 5 || headings.some((item, index) => Number(item[1]) !== index + 1) || chapters.some(item => item.length < 100 || item.length > 50000)) throw new Error('Expected exactly five ordered chapters within import limits')
const title = heading[1].trim()
const issues = auditSerialBook(state, chapters)
if (issues.some(issue => issue.blocking)) throw new Error(`Full book failed continuity check: ${JSON.stringify(issues)}`)
for (let chapter = 0; chapter <= 5; chapter++) {
  const snapshotIssues = auditSerialBook(snapshots[chapter], chapters.slice(0, chapter))
  if (snapshotIssues.some(issue => issue.blocking)) throw new Error(`Chapter ${chapter} snapshot failed continuity check: ${JSON.stringify(snapshotIssues)}`)
}
if (args.includes('--dry-run')) {
  console.log(JSON.stringify({ valid: true, chapters: chapters.length, title, visibility: 'private', editorialCorrections }))
  process.exit(0)
}
const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
if (!url || !key) throw new Error('Supabase URL and service role key are required')
const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
async function runImport() {
  const { data, error } = await admin.rpc('import_private_serial_trial', {
    p_user_id: ownerId, p_title: title, p_premise: '经五章连载质量闭环审核的试跑作品。',
    p_state: state, p_chapters: chapters,
    p_snapshots: snapshots,
  })
  if (error || !data) throw new Error(`Private import failed: ${error?.message || 'no story id'}`)
  console.log(JSON.stringify({ storyId: data, privateReader: `/stories/${data}`, ownerShareControl: `/stories/${data}`, publicAfterOwnerEnables: `/share/${data}`, editorialCorrections }))
}
runImport().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1 })
