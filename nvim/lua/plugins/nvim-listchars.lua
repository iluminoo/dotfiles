return {
  {
    "0xfraso/nvim-listchars",
    event = "BufEnter",
    config = function()
      require("nvim-listchars").setup({
        save_state = false,
        listchars = {
          tab = "->",
          space = " ",
        },
        notifications = true,
        exclude_filetypes = {
          "markdown",
        },
        lighten_step = 10,
      })
    end,
  },
}
