return {
  {
    "saghen/blink.cmp",
    opts = function(_, opts)
      opts.keymap = {
        ["<Tab>"] = { "select_and_accept", "fallback" },
        ["<C-K>"] = { "select_prev", "fallback" },
        ["<C-J>"] = { "select_next", "fallback" },
      }
    end,
  },
}
