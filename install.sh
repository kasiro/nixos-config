#!/usr/bin/env bash
# install.sh — разворачивает NixOS-конфиг и переключает систему.
# Запускать от обычного пользователя; права поднимает sudo/doas.
set -euo pipefail

[ -f /etc/NIXOS ] || { echo "❌ Это не NixOS"; exit 1; }

REPO_URL="${REPO_URL:-https://github.com/kasiro/nixos-config}"
TARGET_DIR="${TARGET_DIR:-$HOME/nixos-config}"
FLAKE_ATTR="${FLAKE_ATTR:-nixos}"
HWD_PATH="$TARGET_DIR/modules/hardware/hardware-configuration.nix"

# Флейки нужны ДО первого switch — в конфиге они включатся только после.
FLAKES="experimental-features = nix-command flakes"

# Чем поднимать права: pkexec из nix-shell не setuid, на него не полагаемся.
if [ "$(id -u)" -eq 0 ]; then
  ROOT=(env)
elif command -v sudo >/dev/null 2>&1; then
  ROOT=(sudo env)
elif command -v doas >/dev/null 2>&1; then
  ROOT=(doas env)
else
  echo "❌ Нет ни sudo, ни doas — запусти от root"; exit 1
fi

# --- 1. Репозиторий -------------------------------------------------------
if [ -d "$TARGET_DIR/.git" ]; then
  echo "==> [$TARGET_DIR] уже репозиторий, пропускаю клон"
elif [ -e "$TARGET_DIR" ]; then
  echo "❌ $TARGET_DIR существует и не является git-репозиторием"; exit 1
else
  git clone "$REPO_URL" "$TARGET_DIR"
fi
cd "$TARGET_DIR"

# --- 2. hardware-configuration -------------------------------------------
# Отключено: сохраняем версионированный modules/hardware/hardware-configuration.nix,
# не перезаписываем его свежей генерацией.
# tmp="$(mktemp)"
# trap 'rm -f "$tmp"' EXIT
#
# "${ROOT[@]}" NIX_CONFIG="$FLAKES" \
#   nix --extra-experimental-features 'nix-command flakes' \
#   shell nixpkgs#nixos-install-tools \
#   -c nixos-generate-config --show-hardware-config > "$tmp"
#
# [ -s "$tmp" ] || { echo "❌ генератор вернул пустой hardware-config"; exit 1; }
# grep -q 'fileSystems' "$tmp" || { echo "❌ в hardware-config нет fileSystems"; exit 1; }
#
# mv "$tmp" "$HWD_PATH"
# trap - EXIT
# echo "==> $HWD_PATH обновлён"
echo "==> hardware-configuration.nix оставлен как в репозитории (перезапись отключена)"

# --- 2. Применение настроек Noctalia -----------------------------------
# Экспортированный settings.toml лежит в репозитории (его обновляет prehook
# в scripts/rebuild.py). Копируем в пользовательский слой Noctalia и, если
# шелл уже запущен, явно перезагружаем конфигурацию. При первой установке
# Noctalia ещё не установлена — файл просто останется для первого старта.
NOCTALIA_SRC="$TARGET_DIR/home/kasiro/desktop/hyprland/settings.toml"
NOCTALIA_DEST_DIR="$HOME/.config/noctalia"
NOCTALIA_DEST="$NOCTALIA_DEST_DIR/settings.toml"

if [ -f "$NOCTALIA_SRC" ]; then
  echo "==> Применение настроек Noctalia"
  mkdir -p "$NOCTALIA_DEST_DIR"
  cp "$NOCTALIA_SRC" "$NOCTALIA_DEST"
  echo "  ✓ Скопировано в $NOCTALIA_DEST"

  if command -v noctalia >/dev/null 2>&1 && pgrep -x noctalia >/dev/null 2>&1; then
    if noctalia msg config-reload; then
      echo "  ✓ Конфигурация Noctalia перезагружена"
    else
      echo "  ⚠ Не удалось перезагрузить конфигурацию Noctalia (проверь вручную)"
    fi
  else
    echo "  ○ Noctalia не запущена — настройки применятся при следующем старте"
  fi
else
  echo "⚠ Файл настроек Noctalia не найден: $NOCTALIA_SRC, пропускаю"
fi

# Флейки видят только отслеживаемые файлы.
git add .
git diff --cached --quiet || git commit -m 'start'

# --- 3. Проверка ДО переключения -----------------------------------------
# Полный eval: ловит несуществующие опции за минуты, а не на середине сборки.
echo "==> eval конфигурации"
nix --extra-experimental-features 'nix-command flakes' \
  eval ".#nixosConfigurations.$FLAKE_ATTR.config.system.build.toplevel.drvPath" \
  --raw >/dev/null

# --- 4. Переключение ------------------------------------------------------
"${ROOT[@]}" NIX_CONFIG="$FLAKES" nixos-rebuild switch --flake "$TARGET_DIR#$FLAKE_ATTR" --show-trace

# После первого переключения системная команда rebuild уже установлена.
# Запускаем её от обычного пользователя (без прав ROOT) для первичного цикла.
echo "==> Первичный запуск rebuild"
rebuild --force --no-push
