#!/usr/bin/env bash

set -euo pipefail

# Каталог для хранения состояния (очищается при перезагрузке)
STATE_DIR="${XDG_RUNTIME_DIR:-/tmp}/niri-magic-state"
mkdir -p "$STATE_DIR"

# Получаем информацию об активном окне
WIN_INFO=$(niri msg -j focused-window)
WIN_ID=$(echo "$WIN_INFO" | jq -r '.id')
WS_NAME=$(echo "$WIN_INFO" | jq -r '.workspace_name')
WS_ID=$(echo "$WIN_INFO" | jq -r '.workspace_id')

STATE_FILE="$STATE_DIR/$WIN_ID"

if [ "$WS_NAME" = "magic" ]; then
    # Окно сейчас в magic → возвращаем на сохранённый воркспейс
    if [ -f "$STATE_FILE" ]; then
        TARGET_WS_ID=$(cat "$STATE_FILE")
        niri msg action move-window-to-workspace --window-id "$WIN_ID" "$TARGET_WS_ID"
        rm -f "$STATE_FILE"
    else
        # Запасной вариант: если состояние не сохранено, возвращаем на первый воркспейс
        niri msg action move-window-to-workspace --window-id "$WIN_ID" 1
    fi
else
    # Окно не в magic → сохраняем текущий воркспейс и отправляем в magic
    echo "$WS_ID" > "$STATE_FILE"
    niri msg action move-window-to-workspace --window-id "$WIN_ID" "magic"
fi
