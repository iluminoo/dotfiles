#!/bin/bash

# ================= CONFIGURAÇÕES =================
PLAYER="spotify"
NOTIFICATION_ID=9999
TEMP_DIR="/tmp/spotify_cover_cache"
COVER_IMG="$TEMP_DIR/cover.jpg"
mkdir -p "$TEMP_DIR"

LAST_TRACK_ID=""
# =================================================

# Monitora o Spotify em tempo real
playerctl --player=$PLAYER metadata --follow 2>/dev/null | while read -r LINE; do
  
  # Só executa se o player estiver tocando
  STATUS=$(playerctl --player=$PLAYER status 2>/dev/null)
  
  if [ "$STATUS" = "Playing" ]; then
    
    # Pega o ID da música atual
    CURRENT_TRACK_ID=$(playerctl --player=$PLAYER metadata mpris:trackid)

    # Só notifica se a música mudou (ignora volume/pause)
    if [ "$CURRENT_TRACK_ID" != "$LAST_TRACK_ID" ]; then
        
        LAST_TRACK_ID="$CURRENT_TRACK_ID"

        # Coleta informações
        ARTIST=$(playerctl --player=$PLAYER metadata artist)
        TITLE=$(playerctl --player=$PLAYER metadata title)
        ALBUM=$(playerctl --player=$PLAYER metadata album)
        ART_URL=$(playerctl --player=$PLAYER metadata mpris:artUrl)

        # Baixa a capa se for um link da web
        if [[ "$ART_URL" == http* ]]; then
            curl -s "$ART_URL" -o "$COVER_IMG"
            ICON="$COVER_IMG"
        else
            ICON="spotify"
        fi

        # Envia para o SwayNC (Popup)
        # -r: Substitui a notificação antiga
        # -h string:transient:1: Tenta não salvar no histórico (depende da config do SwayNC)
        notify-send \
            -r $NOTIFICATION_ID \
            -a "Spotify" \
            -i "$ICON" \
            -t 4000 \
            -h string:transient:1 \
            "$TITLE" \
            "<b>$ARTIST</b>\n<i>$ALBUM</i>"
    fi
  fi
done