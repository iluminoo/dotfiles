#!/bin/bash
options="Shutdown\nReboot\nLogout\nSuspend\nHibernate\nLock\nExit"
chosen=$(echo -e "$options" | wofi --dmenu --prompt "Power Menu" --width 300 --height 234)

case $chosen in
  "Desligar") systemctl poweroff ;;
  "Reiniciar")   systemctl reboot ;;
  "Deslogar")   niri msg action quit --skip-confirmation ;;
  "Suspender")  systemctl suspend ;;
  "Hibernar") systemctl hibernate ;;
  "Trancar")     swaylock ;;
  "Sair")     exit 0 ;;
  *)          exit 1 ;;
esac