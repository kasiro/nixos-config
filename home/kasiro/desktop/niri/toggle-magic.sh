#!/usr/bin/env bash

# Получаем ID активного окна и имя его рабочего пространства
WIN_INFO=$(niri msg -j focused-window)
WIN_ID=$(echo "$WIN_INFO" | jq -r '.id')
WS_NAME=$(echo "$WIN_INFO" | jq -r '.workspace_name')

if [ "$WS_NAME" = "magic" ]; then
    # Окно в magic → возвращаем на предыдущее (или любое другое) рабочее пространство.
    # В Niri нет прямого "предыдущего" воркспейса для окна, поэтому
    # перемещаем на первое доступное видимое пространство (например, с индексом 1).
    # При необходимости эту логику можно усложнить, сохраняя историю.
    niri msg action move-window-to-workspace --window-id "$WIN_ID" 1
else
    # Окно не в magic → отправляем туда (пространство станет видимым, если оно скрыто)
    niri msg action move-window-to-workspace --window-id "$WIN_ID" "magic"
fi
