return {

  {
    "lopi-py/luau-lsp.nvim",
    opts = {
      plugin = {
        enabled = true,
        port = 34872,
      },
      server = {
        settings = {
          ["luau-lsp"] = {
            completion = {
              imports = {
                enabled = true,
              },
            },
          },
        },
      },
    },
    dependencies = {
      "neovim/nvim-lspconfig",
    },
  },
}
