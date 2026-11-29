return {

  {
    "lopi-py/luau-lsp.nvim",
    opts = {
      plugin = {
        enabled = true,
        port = 34872,
      },
    },
    config = function(_, opts)
      require("luau-lsp").setup(opts)
      vim.lsp.config("luau-lsp", {
        settings = {
          ["luau-lsp"] = {
            completion = {
              imports = {
                enabled = true,
              },
            },
          },
        },
      })
    end,
    dependencies = {
      "neovim/nvim-lspconfig",
    },
  },
}
