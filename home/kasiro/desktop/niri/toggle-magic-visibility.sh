#!/usr/bin/env bash
# ~/nixos-config/home/kasiro/desktop/niri/toggle-magic-visibility.sh

set -euo pipefail

WORKSPACES_JSON=$(niri msg -j workspaces)

# Находим пространство с именем "magic" и смотрим его is_hidden
MAGIC_HIDDEN=$(echo "$WORKSPACES_JSON" | jq -r '.[] | select(.name == "magic") | .is_hidden')

if [ "$MAGIC_HIDDEN" = "true" ]; then
    # Пространство скрыто → показываем
    niri msg action unhide-workspace "magic"
else
    # Пространство видимо (или не найдено) → скрываем
    niri msg action hide-workspace "magic"
fi
