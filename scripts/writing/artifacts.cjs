const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { hash } = require('./calibration.cjs')

const root = path.resolve(__dirname, '../..')
const applicationRoot = process.env.WRITING_APPLICATION_DIR ? path.resolve(process.env.WRITING_APPLICATION_DIR) : root
const revision = (ref, cwd = root) => execFileSync('git', ['rev-parse', ref], { cwd, encoding: 'utf8' }).trim()
const applicationCommit = () => revision('HEAD', applicationRoot)
const baseline = 'f6452a04e17b91ad01cbf3a0503c41905f0cb0c8'
const sourceHash = (includeMessages = false) => {
  const files = execFileSync('git', ['ls-files', '-z', 'src', ...(includeMessages ? ['messages'] : []), 'package-lock.json'], { cwd: applicationRoot, encoding: 'utf8' })
    .split('\0').filter(Boolean)
  return hash(JSON.stringify(files.map(file => [file, hash(fs.readFileSync(path.join(applicationRoot, file)))])))
}

function artifactDir(folder) {
  const output = path.resolve(root, '.test-artifacts', 'writing', folder)
  fs.mkdirSync(output, { recursive: true, mode: 0o700 })
  return output
}

function writeJson(file, value) {
  const pending = `${file}.${process.pid}.tmp`
  fs.writeFileSync(pending, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(pending, file)
}

function cleanApplication() {
  return !execFileSync('git', ['status', '--porcelain', '--', 'src', 'messages', 'package-lock.json'], {
    cwd: applicationRoot, encoding: 'utf8',
  }).trim()
}

module.exports = { applicationCommit, applicationRoot, cleanApplication, artifactDir, baseline, revision, sourceHash, writeJson }
