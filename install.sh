#!/usr/bin/env bash
# install.sh — разворачивает NixOS-конфиг и переключает систему.
# Запускать от обычного пользователя; права поднимает sudo/doas.
set -euo pipefail

[ -f /etc/NIXOS ] || { echo "❌ Это не NixOS"; exit 1; }

# Git-авторизация до первого клона/коммита.
# НЕ задаём url."git@github.com:".insteadOf вручную до первого switch:
# клон конфига идёт по HTTPS без SSH-ключа, HM задаст его сам после switch.
git config --global user.name "kasiro"
git config --global user.email "kon.konikov@mail.ru"
git config --global push.autoSetupRemote true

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

# --- 5. Клонирование проектов ---------------------------------------------
# После первого switch уже есть doas, security.doas.enable и пользователь
# whitepeach. Клонируем от обычного пользователя (НЕ под ROOT).
# Существующий каталог пропускаем; ошибка одного проекта не роняет install.sh.
echo "==> Клонирование проектов"

clone_project() {
  local path="$1" url="$2" as_user="${3:-}"
  local label
  label="$(basename "$path")"

  if [ -n "$as_user" ]; then
    # /home/whitepeach закрыт (0700): проверки и клон от имени владельца.
    if doas -n -u "$as_user" test -d "$path"; then
      echo "  ○ [$as_user] $label: уже существует"
      return 0
    fi
    if doas -n -u "$as_user" mkdir -p "$(dirname "$path")" \
      && doas -n -u "$as_user" git clone "$url" "$path"; then
      echo "  ✓ [$as_user] $label: клонировано"
    else
      echo "  ⚠ [$as_user] $label: не удалось клонировать, пропускаю"
    fi
    return 0
  fi

  if [ -d "$path" ]; then
    echo "  ○ $label: уже существует"
    return 0
  fi
  if mkdir -p "$(dirname "$path")" && git clone "$url" "$path"; then
    echo "  ✓ $label: клонировано"
  else
    echo "  ⚠ $label: не удалось клонировать, пропускаю"
  fi
  return 0
}

clone_project "$HOME/Documents/kasiro-proxy" "https://github.com/kasiro/proxy"
clone_project "$HOME/.config/opencode" "https://github.com/kasiro/opencode-config"
clone_project "$HOME/.agents/skills" "https://github.com/kasiro/agents_skills_backup"
clone_project "$HOME/.config/nvim" "https://github.com/kasiro/nvim_config"
clone_project "$HOME/Documents/dl" "https://github.com/kasiro/dl"
clone_project "/home/whitepeach/Documents/Marsel" \
  "https://github.com/korneevnaanastasia-beep/Mars" "whitepeach"
