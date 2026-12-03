function generationRpc(name) {
  const replies = {
    reserve_cancellable_generation: 'claimed',
    read_generation_cancellation: null,
    confirm_generation_prose: { confirmed: true },
    settle_cancellable_generation: { ledgerStatus: 'succeeded', cancelRequestedAt: null },
  }
  const response = Promise.resolve({ data: Object.hasOwn(replies, name) ? replies[name] : true, error: null })
  return Object.assign(response, { abortSignal: () => response })
}
module.exports = { generationRpc }
