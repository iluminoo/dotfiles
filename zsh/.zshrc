# Custom Commands

fastfetch

# Enable Powerlevel10k instant prompt. Should stay close to the top of ~/.zshrc.
# Initialization code that may require console input (password prompts, [y/n]
# confirmations, etc.) must go above this block; everything else may go below.
if [[ -r "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh" ]]; then
  source "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh"
fi

source /usr/share/cachyos-zsh-config/cachyos-config.zsh

  # To customize prompt, run `p10k configure` or edit ~/.p10k.zsh.
[[ ! -f ~/.p10k.zsh ]] || source ~/.p10k.zsh


# Plugins
source /usr/share/zsh/plugins/zsh-autosuggestions/zsh-autosuggestions.plugin.zsh
source /usr/share/zsh/plugins/zsh-syntax-highlighting/zsh-syntax-highlighting.plugin.zsh

# Fzf
source <(fzf --zsh)

# Created by `pipx` on 2026-01-16 13:02:27
export PATH="$PATH:/home/ilumino/.local/bin"

export DISPLAY=:0

export PATH=$PATH:/home/ilumino/.spicetify

export EDITOR='nvim'
export VISUAL='nvim'
export SUDO_EDITOR='nvim'

alias v='nvim'
alias vi='nvim'
alias vim='nvim'

obsync() {
    local atualLoc=$(pwd)
    local MAUVE='\033[38;5;141m'
    local NC='\033[0m'

    cd "$HOME/Documentos/Obsidian" || { echo "Warning: Folder not found"; return 1; }

    printf "\n${MAUVE}--- Syncing Obsidian ---${NC}\n\n"
    
    git add .
    git commit -m "sync manual for arch linux / $(date '+%d/%m/%Y-%H:%M')"
    git push origin main

    cd "$atualLoc"
    printf "\n${MAUVE}Synced ✔${NC}\n"
}

#THIS MUST BE AT THE END OF THE FILE FOR SDKMAN TO WORK!!!
export SDKMAN_DIR="$HOME/.sdkman"
[[ -s "$HOME/.sdkman/bin/sdkman-init.sh" ]] && source "$HOME/.sdkman/bin/sdkman-init.sh"

# pnpm
export PNPM_HOME="/home/ilumino/.local/share/pnpm"
case ":$PATH:" in
  *":$PNPM_HOME:"*) ;;
  *) export PATH="$PNPM_HOME:$PATH" ;;
esac
# pnpm end
export PATH="$HOME/bin:$PATH"
export PATH="$HOME/bin:$PATH"

# kimi-code
export PATH="/home/ilumino/.kimi-code/bin:$PATH"

# Ghidra (REA)
export GHIDRA_INSTALL_DIR="/home/ilumino/.local/opt/ghidra-12.1"
export PATH="$GHIDRA_INSTALL_DIR:$PATH"
