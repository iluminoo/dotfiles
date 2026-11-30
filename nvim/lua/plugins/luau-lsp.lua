return {

  {
    "lopi-py/luau-lsp.nvim",
    opts = {
      platform = {
        type = "roblox",
      },
      sourcemap = {
        enabled = true,
        autogenerate = true,
        rojo_project_file = "default.project.json",
        sourcemap_file = "sourcemap.json",
      },
      plugin = {
        enabled = true,
        port = 3667, -- companion plugin; keep different from rojo serve (34872)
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
