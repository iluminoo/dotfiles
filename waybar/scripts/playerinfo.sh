#!/bin/bash

# 1. Tenta pegar info do MPD primeiro (especificamente)
# Se o rmpc estiver tocando, ele terá prioridade
text=$(playerctl metadata --player=mpd --format '{{artist}} - {{title}}' 2>/dev/null)

# 2. Se o MPD estiver vazio, tenta qualquer outro (YouTube, etc)
if [ -z "$text" ] || [ "$text" = " - " ]; then
  text=$(playerctl metadata --format '{{artist}} - {{title}}' 2>/dev/null | head -n 1)
fi

# 3. Se não houver nada, sai vazio para o Waybar esconder o ícone
if [ -z "$text" ] || [ "$text" = " - " ]; then
  exit 0
fi

# 4. Trata o texto (limita tamanho e remove aspas que quebram o JSON)
maxlength=35
clean_text=$(echo "$text" | sed 's/"/\\"/g' | xargs) # xargs limpa espaços extras

if [ ${#clean_text} -gt $maxlength ]; then
  clean_text="${clean_text:0:$maxlength}..."
fi

# 5. Saída em JSON puro e simples
printf '{"text": "%s", "tooltip": "%s"}\n' "$clean_text" "$text"

