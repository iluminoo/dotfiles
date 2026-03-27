#!/bin/bash

# --- 1. Essential Packages (Pacman) ---
echo "Installing official repository essential packages..."
sudo pacman -S --needed \
  kitty dunst fastfetch spotify-launcher qimgv \
  obsidian swww tmux zsh nvim waybar starship fzf

# --- 2. AUR Packages (Yay) ---
echo "Installing AUR essential packages..."
yay -S --needed \
  vesktop-bin zen-browser-bin spicetify-cli \
  vicinae-bin millennium-bin ttf-jetbrains-mono-nerd

# --- 3. External Installers (Decky Loader) ---
echo "Installing Decky Loader..."
curl -L https://github.com/SteamDeckHomebrew/decky-installer/releases/latest/download/install.sh | sh

# --- 5. Symbolic Linking ---
echo "SymbolicLinking configuration folders..."

ln -sfn ~/dotfiles/nvim ~/.config/nvim
ln -sfn ~/dotfiles/tmux ~/.config/tmux
ln -sfn ~/dotfiles/kitty ~/.config/kitty
ln -sfn ~/dotfiles/dunst ~/.config/dunst
ln -sfn ~/dotfiles/waybar ~/.config/waybar
ln -sfn ~/dotfiles/niri ~/.config/niri
ln -sfn ~/dotfiles/fastfetch ~/.config/fastfetch
ln -sfn ~/dotfiles/vesktop ~/.config/vesktop
ln -sfn ~/dotfiles/awww ~/.config/awww
ln -sfn ~/dotfiles/millennium ~/.config/millennium
ln -sfn ~/dotfiles/wallpapers/ ~/.wallpapers/
ln -sfn ~/dotfiles/fonts ~/.local/share/fonts

# Linking individual Home files
ln -sf ~/dotfiles/zsh/.zshrc ~/.zshrc
ln -sf ~/dotfiles/zsh/.p10k.zsh ~/.p10k.zsh

# --- 6. Post-Installation Setup ---
echo "✨ Updating font cache and Spicetify..."
fc-cache -fv

# Applying Spicetify permissions and theme
sudo chmod a+wr /opt/spotify
sudo chmod a+wr /opt/spotify/Apps -R
spicetify backup apply

echo "System is done. Please restart your session or computer."
