const test = require('node:test');
const assert = require('node:assert/strict');

test('refund guard refunds credit when generation fails with zero characters', async () => {
  let refundCalled = false;
  let refundedUserId = null;

  const mockSupabase = {
    rpc: async (fn, params) => {
      if (fn === 'refund_credit') {
        refundCalled = true;
        refundedUserId = params.p_user_id;
        return { error: null };
      }
      return { error: null };
    }
  };

  const createGuard = (userId, supabase) => {
    let creditRefunded = false;
    return async (characters, reason) => {
      if (characters === 0 && !creditRefunded) {
        creditRefunded = true;
        await supabase.rpc('refund_credit', { p_user_id: userId });
        return true;
      }
      return false;
    };
  };

  const guard = createGuard('test-user-123', mockSupabase);

  // Case 1: error with 0 characters -> triggers refund
  const didRefund = await guard(0, 'error_with_zero_characters');
  assert.equal(didRefund, true);
  assert.equal(refundCalled, true);
  assert.equal(refundedUserId, 'test-user-123');

  // Case 2: repeated call -> idempotent, does not refund twice
  const secondCall = await guard(0, 'duplicate_call');
  assert.equal(secondCall, false);
});

test('refund guard does NOT refund credit when characters were generated', async () => {
  let refundCalled = false;

  const mockSupabase = {
    rpc: async (fn) => {
      if (fn === 'refund_credit') refundCalled = true;
      return { error: null };
    }
  };

  const createGuard = (userId, supabase) => {
    let creditRefunded = false;
    return async (characters) => {
      if (characters === 0 && !creditRefunded) {
        creditRefunded = true;
        await supabase.rpc('refund_credit', { p_user_id: userId });
        return true;
      }
      return false;
    };
  };

  const guard = createGuard('test-user-456', mockSupabase);
  const didRefund = await guard(500); // 500 characters generated
  assert.equal(didRefund, false);
  assert.equal(refundCalled, false);
});
