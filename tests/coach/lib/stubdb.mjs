export const calls = [];
export const state = { ticketOk: true, burstOk: true, budgetOk: true, user: { id: "u1" } };
export function createClient() {
  return {
    auth: { getUser: async (jwt) => ({ data: jwt === "good" ? { user: state.user } : null }) },
    rpc: async (name, args) => { calls.push([name, args]);
      if (name === "use_ticket") return { data: state.ticketOk };
      if (name === "chat_blocked_until") return { data: state.paused || null };
      if (name === "ai_take") return { data: String(args.items[0].k).startsWith("user:") ? state.burstOk : state.budgetOk };
      if (name === "ai_paid_bump") return { data: true };
      return { data: null }; },
    from: () => ({ select: () => ({ gt: async () => ({ data: [] }) }), upsert: async (row) => { calls.push(["rest", row]); return {}; } }),
  };
}
