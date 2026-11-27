const requirementCache = () => {
  const saved = new Map()
  return {
    select() { return this },
    async in(_column, versions) {
      return { data: versions.filter(version => saved.has(version)).map(source_version => ({
        source_version, requirements: saved.get(source_version),
      })) }
    },
    async upsert(items) {
      for (const item of items) saved.set(item.source_version, item.requirements)
      return { error: null }
    },
  }
}

const mockExtraction = requirements => async ({ prompt }) => {
  const sources = JSON.parse(prompt)
  return { finishReason: 'stop', text: JSON.stringify({ sources: sources.map(source => ({
    version: source.version,
    requirements: (requirements ?? []).filter(item => source.text.includes(item.quote)).map(({ quote }) => ({ quote })),
  })) }) }
}

module.exports = { requirementCache, mockExtraction }
